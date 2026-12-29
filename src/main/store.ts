import { formatLocale, t } from '../shared/i18n';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { mkdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DEFAULT_SETTINGS, type Settings, type ClipItem, type Scratchpad } from '../shared/types';
import {
  CLIP_PAGE_SIZE,
  CLIP_SUMMARY_LIMIT,
  clipPreview,
  clipTextLength,
  type ClipIndex,
  type ClipPage,
  type ClipSummary,
} from '../shared/clipboard';

export class Store {
  readonly db: DatabaseSync;
  readonly images: string;
  private readonly readClip: StatementSync;
  private readonly readPlainClip: StatementSync;
  private readonly writeSummary: StatementSync;
  private backfillThrough: number | null = null;
  queryIsCurrent: (() => boolean) | undefined;
  constructor(readonly directory: string) {
    mkdirSync(directory, { recursive: true });
    this.images = path.join(directory, 'images');
    mkdirSync(this.images, { recursive: true });
    this.db = new DatabaseSync(path.join(directory, 'nexlet.sqlite'));
    this.db.exec(
      'PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS documents (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS clips (id TEXT PRIMARY KEY, hash TEXT UNIQUE NOT NULL, created INTEGER NOT NULL, favorite INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL); CREATE INDEX IF NOT EXISTS clips_created ON clips(created DESC);',
    );
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS clip_cache (id TEXT PRIMARY KEY, kind TEXT NOT NULL, summary TEXT NOT NULL, search TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS clip_revision (singleton INTEGER PRIMARY KEY CHECK(singleton=1), revision INTEGER NOT NULL);
      INSERT OR IGNORE INTO clip_revision VALUES(1,0);
      CREATE TRIGGER IF NOT EXISTS clips_cache_insert AFTER INSERT ON clips BEGIN
        DELETE FROM clip_cache WHERE id=NEW.id;
        UPDATE clip_revision SET revision=revision+1;
      END;
      CREATE TRIGGER IF NOT EXISTS clips_cache_update AFTER UPDATE ON clips BEGIN
        DELETE FROM clip_cache WHERE id=OLD.id OR id=NEW.id;
        UPDATE clip_revision SET revision=revision+1;
      END;
      CREATE TRIGGER IF NOT EXISTS clips_cache_delete AFTER DELETE ON clips BEGIN
        DELETE FROM clip_cache WHERE id=OLD.id;
        UPDATE clip_revision SET revision=revision+1;
      END;
    `);
    this.readClip = this.db.prepare('SELECT data FROM clips WHERE id=?');
    this.readPlainClip = this.db.prepare(
      `SELECT CASE WHEN d.kind='text' AND d.summary ->> '$.hasHtml' IS NULL THEN c.data
         ELSE json_remove(c.data,'$.html','$.ocrText','$.thumbnail') END AS data
       FROM clips c LEFT JOIN clip_cache d ON d.id=c.id WHERE c.id=?`,
    );
    this.writeSummary = this.db.prepare(
      'INSERT OR REPLACE INTO clip_cache(id,kind,search,summary) VALUES(?,?,?,?)',
    );
    // SQLite lower() is ASCII-only. Preserve the existing JS Unicode search semantics.
    this.db.function('nexlet_contains', { deterministic: true }, (value, query) =>
      Number(typeof value === 'string' && value.toLowerCase().includes(String(query))),
    );
    this.db.function('nexlet_query_active', () => {
      if (this.queryIsCurrent && !this.queryIsCurrent()) throw Error('Clipboard query superseded');
      return 1;
    });
  }
  private get clipRevision(): number {
    return (
      this.db.prepare('SELECT revision FROM clip_revision WHERE singleton=1').get() as {
        revision: number;
      }
    ).revision;
  }
  private withClipTransaction<T>(write: () => T): T {
    if (this.db.isTransaction) return write();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = write();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK');
      throw error;
    }
  }
  private cacheClip(item: ClipItem): ClipSummary {
    const { hash: _, text, html, ocrText, ...rest } = item;
    const searchable = text + '\n' + (ocrText || '');
    const summary = {
      ...rest,
      text: clipPreview(ocrText ? searchable : text, CLIP_SUMMARY_LIMIT),
      textLength: clipTextLength(text),
      ...(html ? { hasHtml: true } : {}),
      ...(ocrText ? { hasOcr: true } : {}),
    };
    this.writeSummary.run(item.id, item.kind, searchable.toLowerCase(), JSON.stringify(summary));
    return summary;
  }
  /** Small batches run in the clipboard Worker; page reads fill their own missing rows first. */
  backfillClips(limit = 8): number {
    const pending = this.db.prepare(
      `SELECT c.created,c.data FROM clips c LEFT JOIN clip_cache d ON d.id=c.id
       WHERE c.created<=COALESCE(?,(SELECT MAX(created) FROM clips)) AND d.id IS NULL
       ORDER BY c.created DESC LIMIT ?`,
    );
    const read = (through: number | null) =>
      pending.all(through, limit) as { created: number; data: string }[];
    const rows = this.withClipTransaction(() => {
      let batch = read(this.backfillThrough);
      // Recheck newer legacy writes after the descending scan. Tied timestamps stay eligible.
      if (!batch.length && this.backfillThrough !== null) batch = read(null);
      for (const row of batch) this.cacheClip(JSON.parse(row.data) as ClipItem);
      return batch;
    });
    this.backfillThrough = rows.length === limit ? (rows.at(-1)?.created ?? null) : null;
    return rows.length;
  }
  get<T>(key: string, fallback: T): T {
    const row = this.db.prepare('SELECT value FROM documents WHERE key=?').get(key) as
      | { value: string }
      | undefined;
    return row ? (JSON.parse(row.value) as T) : fallback;
  }
  set(key: string, value: unknown): void {
    this.db
      .prepare(
        'INSERT INTO documents(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
      )
      .run(key, JSON.stringify(value));
  }
  settings(): Settings {
    return { ...DEFAULT_SETTINGS, ...this.get<Partial<Settings>>('settings', {}) };
  }
  pads(): Scratchpad[] {
    const existing = this.get<Scratchpad[] | null>('pads', null);
    if (existing !== null) return existing;
    const first: Scratchpad = {
      id: randomUUID(),
      name: new Date().toLocaleString(formatLocale(), { hour12: false }),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      locked: false,
      color: '#e9e6df',
      lines: [{ id: randomUUID(), expression: '', note: '' }],
    };
    this.set('pads', [first]);
    return [first];
  }
  addClip(item: ClipItem): ClipItem {
    const old = this.db.prepare('SELECT data FROM clips WHERE hash=?').get(item.hash) as
      | { data: string }
      | undefined;
    if (old) {
      const previous = JSON.parse(old.data) as ClipItem;
      item = { ...previous, createdAt: item.createdAt };
    }
    item = { ...item, createdAt: this.nextClipTime(item.createdAt) };
    this.db
      .prepare(
        'INSERT INTO clips(id,hash,created,favorite,data) VALUES(?,?,?,?,?) ON CONFLICT(hash) DO UPDATE SET created=excluded.created,data=excluded.data',
      )
      .run(item.id, item.hash, item.createdAt, Number(item.favorite), JSON.stringify(item));
    this.cacheClip(item);
    return item;
  }
  clipIndex(query = '', kind = 'all', board?: string[]): ClipIndex {
    const where: string[] = [],
      values: string[] = [];
    if (kind === 'favorite') where.push('c.favorite=1');
    else if (kind !== 'all') {
      where.push(
        "COALESCE(d.kind,json_extract((SELECT data FROM clips WHERE id=c.id),'$.kind'))=?",
      );
      values.push(kind);
    }
    const q = query.trim().toLowerCase();
    if (q) {
      // Cached strings are already case-folded. Match UTF-8 bytes without transferring each full text to JS.
      where.push(
        `nexlet_query_active() AND CASE WHEN d.id IS NULL THEN
          nexlet_contains(json_extract((SELECT data FROM clips WHERE id=c.id),'$.text') || char(10) ||
            COALESCE(json_extract((SELECT data FROM clips WHERE id=c.id),'$.ocrText'),''),?)
        ELSE instr(CAST(d.search AS BLOB),CAST(? AS BLOB))>0 END`,
      );
      values.push(q, q);
    }
    if (board) {
      where.push(board.length ? `c.id IN (${board.map(() => '?').join(',')})` : '0');
      values.push(...board);
    }
    const sql = where.length
      ? `SELECT c.id,c.created FROM (SELECT id,favorite,created FROM clips ORDER BY created DESC LIMIT 10000) c
         LEFT JOIN clip_cache d ON d.id=c.id WHERE ${where.join(' AND ')} ORDER BY c.created DESC`
      : 'SELECT id,created FROM clips ORDER BY created DESC LIMIT 10000';
    const rows = this.db.prepare(sql).all(...values) as { id: string; created: number }[];
    return {
      ids: rows.map((row) => row.id),
      revision: this.clipRevision,
      latestCreatedAt: rows[0]?.created,
    };
  }
  clipPage(ids: string[], revision: number): ClipPage {
    const current = this.clipRevision;
    if (revision !== current) return { items: [], revision: current, stale: true };
    if (ids.length > CLIP_PAGE_SIZE) throw Error('Clipboard page exceeds limit');
    if (!ids.length) return { items: [], revision };
    const rows = this.db
      .prepare(
        `SELECT c.id,d.summary,CASE WHEN d.id IS NULL THEN c.data END AS data FROM clips c LEFT JOIN clip_cache d ON d.id=c.id WHERE c.id IN (${ids.map(() => '?').join(',')})`,
      )
      .all(...ids) as { id: string; data: string | null; summary: string | null }[];
    const items = new Map<string, ClipSummary>();
    for (const row of rows) {
      items.set(
        row.id,
        row.summary
          ? (JSON.parse(row.summary) as ClipSummary)
          : this.cacheClip(JSON.parse(row.data!) as ClipItem),
      );
    }
    return { items: ids.flatMap((id) => (items.has(id) ? [items.get(id)!] : [])), revision };
  }
  clips(query = '', kind = 'all'): ClipItem[] {
    const rows = this.db
      .prepare('SELECT data FROM clips ORDER BY created DESC LIMIT 10000')
      .all() as { data: string }[];
    const q = query.trim().toLowerCase();
    return rows
      .map((r) => JSON.parse(r.data) as ClipItem)
      .filter(
        (i) =>
          (kind === 'all' || (kind === 'favorite' ? i.favorite : i.kind === kind)) &&
          (!q || (i.text + '\n' + (i.ocrText || '')).toLowerCase().includes(q)),
      );
  }
  clip(id: string, format: 'full' | 'plain' = 'full'): ClipItem | undefined {
    const read = format === 'plain' ? this.readPlainClip : this.readClip;
    const row = read.get(id) as { data: string } | undefined;
    return row ? JSON.parse(row.data) : undefined;
  }
  private nextClipTime(time = Date.now()): number {
    const latest = this.db.prepare('SELECT MAX(created) AS created FROM clips').get() as {
      created: number | null;
    };
    return Math.max(time, (latest.created ?? 0) + 1);
  }
  touchClips(ids: string[]): void {
    if (!ids.length) return;
    this.withClipTransaction(() => {
      let time = this.nextClipTime();
      const update = this.db.prepare('UPDATE clips SET created=?,data=? WHERE id=?');
      // Reverse iteration keeps a merged selection in its original paste order.
      for (const id of [...new Set(ids)].reverse()) {
        const item = this.clip(id);
        if (!item) continue;
        item.createdAt = time++;
        update.run(item.createdAt, JSON.stringify(item), id);
        this.cacheClip(item);
      }
    });
  }
  hasClipHash(hash: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM clips WHERE hash=?').get(hash);
  }
  favorite(selection: string | string[], value: boolean): void {
    const ids = typeof selection === 'string' ? [selection] : selection;
    if (!ids.length) return;
    this.withClipTransaction(() => {
      const update = this.db.prepare('UPDATE clips SET favorite=?,data=? WHERE id=?');
      for (const id of ids) {
        const item = this.clip(id);
        if (!item) throw new Error(t('记录已不存在'));
        item.favorite = value;
        update.run(Number(value), JSON.stringify(item), id);
        this.cacheClip(item);
      }
    });
  }
  deleteClips(ids: string[]): void {
    if (!ids.length) return;
    const images = this.withClipTransaction(() => {
      const deleted = this.db
        .prepare(
          `DELETE FROM clips WHERE id IN (SELECT value FROM json_each(?))
         RETURNING data -> '$.imagePath' AS image`,
        )
        .all(JSON.stringify(ids)) as { image: string | null }[];
      const directory = path.resolve(this.images);
      const paths: string[] = [];
      for (const { image } of deleted) {
        if (!image) continue;
        const file: unknown = JSON.parse(image);
        if (typeof file !== 'string' || !file) continue;
        const resolved = path.resolve(file);
        if (path.dirname(resolved) === directory) paths.push(resolved);
      }
      return paths;
    });
    for (const image of images) {
      try {
        unlinkSync(image);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
          console.warn(t('图片清理失败'), (e as Error).message);
      }
    }
  }
  clearClips(includeFavorites = false): void {
    const rows = this.db
      .prepare(`SELECT id FROM clips ${includeFavorites ? '' : 'WHERE favorite=0'}`)
      .all() as { id: string }[];
    this.deleteClips(rows.map((row) => row.id));
  }
  clipRange(start: number, end: number, includeFavorites = false): ClipIndex {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start)
      throw Error(t('清理时间范围无效'));
    const rows = this.db
      .prepare(
        `SELECT id FROM clips WHERE created>=? AND created<? ${includeFavorites ? '' : 'AND favorite=0'} ORDER BY created DESC`,
      )
      .all(start, end) as { id: string }[];
    return { ids: rows.map((row) => row.id), revision: this.clipRevision };
  }
  clearClipRange(start: number, end: number, includeFavorites: boolean, revision: number): number {
    const preview = this.clipRange(start, end, includeFavorites);
    if (revision !== preview.revision) throw Error(t('记录已变化，请重新预览清理范围'));
    this.deleteClips(preview.ids);
    return preview.ids.length;
  }
  setClipOcr(id: string, hash: string, text: string): boolean {
    const item = this.clip(id);
    if (!item || item.hash !== hash || item.kind !== 'image') return false;
    if (text.length > 500000) throw Error(t('输入最多 50 万字符'));
    if (text) item.ocrText = text;
    else delete item.ocrText;
    this.db
      .prepare('UPDATE clips SET data=? WHERE id=? AND hash=?')
      .run(JSON.stringify(item), id, hash);
    this.cacheClip(item);
    return true;
  }
  prune(now = Date.now()): void {
    const settings = this.settings();
    const items = this.db
      .prepare(
        'SELECT id,created FROM (SELECT id,created,favorite FROM clips ORDER BY created DESC LIMIT 10000) WHERE favorite=0 ORDER BY created DESC',
      )
      .all() as { id: string; created: number }[];
    this.deleteClips(
      items
        .filter(
          (item, index) =>
            index >= settings.maxClipboardItems ||
            item.created < now - settings.retentionDays * 86400000,
        )
        .map((i) => i.id),
    );
  }
  close(): void {
    this.db.close();
  }
}
