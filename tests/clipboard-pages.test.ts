import { afterEach, beforeEach, expect, it } from 'vite-plus/test';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Store } from '../src/main/store';
import type { ClipItem } from '../src/shared/types';
import { CLIP_SUMMARY_LIMIT } from '../src/shared/clipboard';

let store: Store, directory: string;
const clip = (id: string, text: string, extra: Partial<ClipItem> = {}): ClipItem => ({
  id,
  text,
  hash: id,
  kind: 'text',
  createdAt: Date.now(),
  favorite: false,
  ...extra,
});
beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'nexlet-pages-'));
  store = new Store(directory);
});
afterEach(() => {
  store.close();
  rmSync(directory, { recursive: true, force: true });
});

it('摘要分页保持索引顺序，长文本按需读取，搜索覆盖摘要以外的 Unicode 全文', () => {
  const full = '🙂'.repeat(700) + ' ÄBC 末尾查找';
  store.addClip(clip('long', full));
  store.addClip(clip('new', 'latest'));
  const index = store.clipIndex();
  expect(index.ids).toEqual(['new', 'long']);
  const page = store.clipPage(index.ids, index.revision);
  expect(page.items.map((item) => item.id)).toEqual(index.ids);
  expect(page.items[1].text.length).toBeLessThanOrEqual(600);
  expect(page.items[1].textLength).toBe(Array.from(full).length);
  expect(page.items[1]).not.toHaveProperty('hash');
  expect(store.clip('long')?.text).toBe(full);
  expect(store.clipIndex('äbc').ids).toEqual(['long']);
  expect(store.clipIndex('末尾查找').ids).toEqual(['long']);
  expect(store.clips()[1].text).toBe(full);
});

it('摘要与 OCR 文本在截断时保留完整的 Unicode 字符，不改动全文与字符数', () => {
  const prefix = 'a'.repeat(CLIP_SUMMARY_LIMIT - 1);
  const text = prefix + '🙂下半段';
  store.addClip(clip('emoji', text));
  store.addClip(clip('boundary', prefix.slice(1) + '🙂结束'));
  store.addClip(clip('ocr', '图', { kind: 'image', ocrText: prefix.slice(2) + '🙂识别' }));
  const index = store.clipIndex();
  const summaries = store.clipPage(index.ids, index.revision).items;
  expect(summaries[0].text).toBe('图\n' + prefix.slice(2));
  expect(summaries[1].text).toBe(prefix.slice(1) + '🙂');
  expect(summaries[2]).toMatchObject({ text: prefix, textLength: Array.from(text).length });
  expect(store.clip('emoji')?.text).toBe(text);
  expect(store.clipIndex('🙂下半段').ids).toEqual(['emoji']);
  expect(store.clipIndex('🙂识别').ids).toEqual(['ocr']);
});

it('收藏、类型及中转 ID 范围在整个索引上筛选', () => {
  store.addClip(
    clip('a', 'image', { kind: 'image', favorite: true, thumbnail: 'data:image/png;base64,a' }),
  );
  store.addClip(clip('b', 'plain'));
  store.addClip(clip('c', 'files', { kind: 'files', files: ['/sample'] }));
  expect(store.clipIndex('', 'favorite').ids).toEqual(['a']);
  expect(store.clipIndex('', 'image').ids).toEqual(['a']);
  expect(store.clipIndex('', 'all', ['a', 'c']).ids).toEqual(['c', 'a']);
  expect(store.clipIndex('', 'all', []).ids).toEqual([]);
});

it('索引只返回当前结果中最新的复制时间，收藏操作不改变时间', () => {
  expect(store.clipIndex().latestCreatedAt).toBeUndefined();
  store.addClip(clip('old', '匹配', { createdAt: 100 }));
  store.addClip(clip('new', '其他', { createdAt: 200 }));
  expect(store.clipIndex().latestCreatedAt).toBe(200);
  expect(store.clipIndex('匹配').latestCreatedAt).toBe(100);
  store.favorite('old', true);
  expect(store.clipIndex('', 'favorite').latestCreatedAt).toBe(100);
  store.addClip(clip('repeat', '匹配', { hash: 'old', createdAt: 300 }));
  expect(store.clipIndex('匹配')).toMatchObject({ ids: ['old'], latestCreatedAt: 300 });
});

it('索引在筛选前限定最近一万条，空查询及收藏和中转区保留时间顺序', () => {
  store.db.exec(`
    WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<10001)
    INSERT INTO clips(id,hash,created,favorite,data)
    SELECT 'id-'||i, 'hash-'||i, i, i IN (1,2,10001), json_object('kind','text','text','test') FROM seq
  `);
  const index = store.clipIndex('  ');
  expect(index.ids).toHaveLength(10000);
  expect(index.ids[0]).toBe('id-10001');
  expect(index.ids.at(-1)).toBe('id-2');
  expect(store.clipIndex('', 'favorite').ids).toEqual(['id-10001', 'id-2']);
  const board = ['id-1', 'id-2', 'id-10001', 'id-2'];
  expect(store.clipIndex('', 'all', board).ids).toEqual(['id-10001', 'id-2']);
  expect(store.clipIndex('test', 'favorite', board).ids).toEqual(['id-10001', 'id-2']);
});

it('全文搜索与原文匹配一致，覆盖 OCR、Unicode、控制字符及未回填的数据', () => {
  store.addClip(clip('rich', 'İstanbul 👩🏽‍💻 Ab\0CD %_ \nΣ青'));
  store.addClip(clip('legacy', 'Été 👩🏽‍💻 进度', { favorite: true }));
  store.addClip(
    clip('ocr', '[图片]', {
      kind: 'image',
      ocrText: '清晰 OCR 进度\n👩🏽‍💻',
      favorite: true,
    }),
  );
  store.db.prepare('DELETE FROM clip_cache WHERE id=?').run('legacy');
  for (const query of [
    '  i\u0307S ',
    '👩🏽‍💻',
    '进度',
    'AB\0c',
    '\0cd',
    '%_',
    'σ青',
    'été',
    '图片]\n清晰',
    'ocr 进度',
    'x',
  ]) {
    for (const kind of ['all', 'text', 'favorite', 'image']) {
      const ids = store.clips(query, kind).map((item) => item.id);
      expect(store.clipIndex(query, kind).ids).toEqual(ids);
      expect(store.clipIndex(query, kind, ['ocr', 'rich']).ids).toEqual(
        ids.filter((id) => id !== 'legacy'),
      );
    }
  }
});

it('全文检索中途过期时停止读取，后续同一查询可以完整返回', () => {
  for (let i = 0; i < 20; i++) store.addClip(clip(String(i), 'query'));
  let checks = 0;
  store.queryIsCurrent = () => ++checks < 5;
  expect(() => store.clipIndex('query')).toThrow('superseded');
  expect(checks).toBe(5);
  store.queryIsCurrent = undefined;
  expect(store.clipIndex('query').ids).toEqual(store.clips().map((item) => item.id));
});

it('分页期间新增、排序、收藏或删除使旧版本失效，不会混合不同列表', () => {
  store.addClip(clip('a', 'a'));
  store.addClip(clip('b', 'b'));
  for (const mutate of [
    () => store.addClip(clip('c', 'c')),
    () => store.touchClips(['a']),
    () => store.favorite('b', true),
    () => store.deleteClips(['b']),
  ]) {
    const old = store.clipIndex();
    mutate();
    expect(store.clipPage(old.ids, old.revision)).toMatchObject({ stale: true, items: [] });
  }
  expect(store.clipIndex().ids).toEqual(['a', 'c']);
});

it('保留策略与旧数据兼容，分页不截断完整复制内容或丢失收藏', () => {
  store.addClip(clip('favorite', 'keep', { favorite: true }));
  store.addClip(clip('old', 'old'));
  store.addClip(clip('new', 'new'));
  store.set('settings', { ...store.settings(), maxClipboardItems: 1 });
  store.prune();
  expect(store.clipIndex().ids).toEqual(['new', 'favorite']);
  store.close();
  store = new Store(directory);
  const index = store.clipIndex();
  expect(store.clipPage(index.ids, index.revision).items.map((item) => item.id)).toEqual(index.ids);
});

it('后台回填旧记录，旧版直接写入会使派生数据和分页版本失效', () => {
  const original = clip('legacy', '🙂'.repeat(800) + ' ÄBC');
  const insert = store.db.prepare(
    'INSERT INTO clips(id,hash,created,favorite,data) VALUES(?,?,?,?,?)',
  );
  insert.run(original.id, original.hash, original.createdAt, 0, JSON.stringify(original));
  expect(store.clipIndex('äbc').ids).toEqual(['legacy']);
  expect(store.backfillClips(10)).toBe(1);
  expect(store.backfillClips(10)).toBe(0);
  const old = store.clipIndex();
  store.close();
  store = new Store(directory);
  const changed = { ...original, text: '中文更新', favorite: true };
  store.db
    .prepare('UPDATE clips SET data=?,favorite=1 WHERE id=?')
    .run(JSON.stringify(changed), original.id);
  expect(store.clipPage(old.ids, old.revision).stale).toBe(true);
  expect(store.clipIndex('äbc').ids).toEqual([]);
  expect(store.clipIndex('更新', 'favorite').ids).toEqual(['legacy']);
  const next = store.clipIndex();
  expect(store.clipPage(next.ids, next.revision).items[0]).toMatchObject({
    text: '中文更新',
    textLength: 4,
    favorite: true,
  });
  store.deleteClips(['legacy']);
  expect(store.db.prepare('SELECT COUNT(*) AS count FROM clip_cache').get()).toEqual({ count: 0 });
});

it('分批回填覆盖同一时间的旧记录，也补齐回填期间新写入的记录', () => {
  const insert = store.db.prepare(
    'INSERT INTO clips(id,hash,created,favorite,data) VALUES(?,?,?,0,?)',
  );
  const add = (id: string, createdAt: number) =>
    insert.run(id, id, createdAt, JSON.stringify(clip(id, id, { createdAt })));
  for (let i = 0; i < 24; i++) add('legacy-' + i, Math.floor(i / 4));
  expect(store.backfillClips(3)).toBe(3);
  add('newer', 100);
  for (let n = 0; n < 10; n++) {
    const count = store.backfillClips(3);
    expect(count).toBeLessThanOrEqual(3);
    if (!count) break;
  }
  expect(store.db.prepare('SELECT COUNT(*) AS count FROM clip_cache').get()).toEqual({ count: 25 });
  expect(store.backfillClips(3)).toBe(0);
  expect(store.clipIndex('newer').ids).toEqual(['newer']);
});

it('批量更新最近使用时间遇到错误时，记录、摘要和列表版本一起回滚', () => {
  for (const id of ['a', 'b', 'c']) store.addClip(clip(id, id));
  const index = store.clipIndex(),
    page = store.clipPage(index.ids, index.revision);
  store.db.exec(
    "CREATE TEMP TRIGGER block_reorder BEFORE UPDATE ON clips WHEN OLD.id='a' BEGIN SELECT RAISE(ABORT,'cannot reorder'); END",
  );
  expect(() => store.touchClips(['a', 'b'])).toThrow('cannot reorder');
  expect(store.db.isTransaction).toBe(false);
  expect(store.clipIndex()).toEqual(index);
  expect(store.clipPage(index.ids, index.revision)).toEqual(page);
  store.db.exec('DROP TRIGGER block_reorder');
  store.touchClips(['a', 'b', 'a', 'absent']);
  expect(store.clipIndex().ids).toEqual(['a', 'b', 'c']);
});

it('批量清理提交成功才移除图片，保留图片目录外的文件', () => {
  const picture = path.join(store.images, 'example.png'),
    outside = path.join(directory, 'outside.png');
  writeFileSync(picture, 'image');
  writeFileSync(outside, 'outside');
  store.addClip(clip('image', '图片', { kind: 'image', imagePath: picture }));
  store.addClip(clip('external', '外部图片', { kind: 'image', imagePath: outside }));
  const index = store.clipIndex();
  store.db.exec(
    "CREATE TEMP TRIGGER block_delete BEFORE DELETE ON clips WHEN OLD.id='external' BEGIN SELECT RAISE(ABORT,'cannot delete'); END",
  );
  expect(() => store.deleteClips(['image', 'external'])).toThrow('cannot delete');
  expect(existsSync(picture)).toBe(true);
  expect(store.clipIndex()).toEqual(index);
  store.db.exec('DROP TRIGGER block_delete');
  store.deleteClips(['image', 'external', 'image', 'absent']);
  expect(existsSync(picture)).toBe(false);
  expect(existsSync(outside)).toBe(true);
  expect(store.clipIndex().ids).toEqual([]);
});

it('清空历史按收藏状态保留图片和摘要，批量删除不把记录 ID 当成查询条件', () => {
  const imagePath = path.join(store.images, '剪贴板 🙂.png');
  writeFileSync(imagePath, 'image');
  const saved = store.addClip(clip('keep', '保留', { kind: 'image', imagePath, favorite: true }));
  const ids = ['"quoted"', 'a,b', '00', '普通', '🍎', 'a\0b', 'a'];
  for (const id of ids) store.addClip(clip(id, '记录 ' + id));
  store.deleteClips(ids.slice(0, -1));
  expect(store.clipIndex().ids).toEqual(['a', 'keep']);
  const previous = store.clipIndex();
  store.clearClips();
  expect(store.clipPage(previous.ids, previous.revision).stale).toBe(true);
  expect(store.clipIndex('保留', 'favorite').ids).toEqual(['keep']);
  expect(store.clip('keep')).toEqual(saved);
  expect(existsSync(imagePath)).toBe(true);
  store.clearClips(true);
  expect(store.clipIndex().ids).toEqual([]);
  expect(store.db.prepare('SELECT COUNT(*) AS count FROM clip_cache').get()).toEqual({ count: 0 });
  expect(existsSync(imagePath)).toBe(false);
});

it('批量收藏保留原始顺序、全文和摘要，选中项失效时整批回滚', () => {
  const text = '全文'.repeat(600) + '结尾';
  store.addClip(clip('first', text));
  store.addClip(clip('second', '第二条'));
  store.addClip(clip('third', '第三条'));
  const original = store.clipIndex();
  expect(() => store.favorite(['first', 'missing'], true)).toThrow();
  expect(store.clipIndex()).toEqual(original);
  expect(store.clipIndex('', 'favorite').ids).toEqual([]);
  store.favorite(['first', 'third'], true);
  expect(store.clipIndex().ids).toEqual(original.ids);
  expect(store.clipIndex('', 'favorite').ids).toEqual(['third', 'first']);
  const filtered = store.clipIndex('结尾', 'favorite');
  expect(store.clipPage(filtered.ids, filtered.revision).items[0]).toMatchObject({
    id: 'first',
    favorite: true,
    textLength: text.length,
  });
  expect(store.clip('first')?.text).toBe(text);
  store.favorite('third', false);
  expect(store.clipIndex('', 'favorite').ids).toEqual(['first']);
});

it('已缓存的列表只解析摘要，不解析完整 JSON，取消查询不返回部分索引', () => {
  store.addClip(clip('large', 'x'.repeat(100_000) + ' 末尾'));
  const index = store.clipIndex('末尾');
  // A cached page remains usable even if JSON parsing of the full row would fail.
  const original = JSON.parse;
  JSON.parse = ((text: string) => {
    if (text.length > 10_000) throw Error('Unexpected full text parsing');
    return original(text);
  }) as typeof JSON.parse;
  try {
    expect(store.clipPage(index.ids, index.revision).items[0].textLength).toBe(100_003);
  } finally {
    JSON.parse = original;
  }
  store.queryIsCurrent = () => false;
  expect(() => store.clipIndex('末尾')).toThrow('superseded');
});
