import { formatLocale, t } from '../shared/i18n';
import { formatShortcut } from '../shared/shortcut-display';
import { useToolState, useRestoreBarrier, useRestoreCompletion } from './tool-session';
import { MAX_ACTION_IDS } from '../shared/host-rpc';
import type { OcrIndexTask } from '../shared/clipboard-ocr';
import {
  CLIP_PAGE_SIZE,
  CLIP_SUMMARY_LIMIT,
  clipPreview,
  clipTextLength,
  type ClipIndex,
  type ClipSummary,
} from '../shared/clipboard';
import { VirtualList, type VirtualListHandle } from './VirtualList';
import { ClipboardPages } from './clipboard-pages';
import { PreviewText } from './PreviewText';
import { memo, useState, useEffect, useRef, useCallback, useMemo, useLayoutEffect } from 'react';
import {
  ClipboardCopy,
  Send,
  Pin,
  ExternalLink,
  Settings,
  Brush,
  Star,
  Trash2,
  Type,
  Image as ImageIcon,
  Files,
  ClipboardList,
  Download,
  Copy,
  Pause,
  Play,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import type { ClipItem } from '../shared/types';
import { api, useApp, errorText, IconButton, Empty, relativeTime } from './common';

const filters = () =>
  [
    ['all', t('全部'), ClipboardList],
    ['text', t('文本'), Type],
    ['image', t('图像'), ImageIcon],
    ['files', t('文件'), Files],
    ['favorite', t('收藏'), Star],
  ] as const;

import { ActionMenu, useActionShortcut } from './ActionMenu';

const emptyIndex: ClipIndex = { ids: [], revision: -1 };
const noSelection = new Set<string>();
const expandedTextLimit = 200_000;

export function ClipboardPanel({
  query,
  board,
  composing,
}: {
  query: string;
  board: boolean;
  composing: boolean;
}) {
  const { state, toast, dialog, navigate, detach, canDetach } = useApp();
  const [kind, setKind] = useToolState('kind', 'all'),
    [selected, setSelected] = useToolState<string[]>('selected', []),
    [cursor, setCursor] = useToolState('cursor', 0),
    [expanded, setExpanded] = useToolState<string | null>('expanded', null);
  const [ocrTasks, setOcrTasks] = useState<OcrIndexTask[]>([]),
    [ocrError, setOcrError] = useState('');
  useEffect(() => {
    let active = true;
    const load = () =>
      void api('clipOcr', { action: 'status' })
        .then((tasks) => {
          if (active) setOcrTasks(tasks);
        })
        .catch((error) => {
          if (active) setOcrError(errorText(error));
        });
    load();
    const off = window.nexlet.onChange((event) => {
      if (event === 'ocr-index') load();
    });
    return () => {
      active = false;
      off();
    };
  }, []);
  const ocr = async (action: 'run' | 'cancel' | 'clear' | 'import', ids: string[] = selected) => {
    setOcrError('');
    setContext(null);
    try {
      setOcrTasks(await api('clipOcr', action === 'import' ? { action } : { action, ids }));
    } catch (error) {
      setOcrError(errorText(error));
    }
  };
  const selectedIds = useMemo(() => new Set(selected), [selected]);
  const tasksById = useMemo(() => new Map(ocrTasks.map((task) => [task.id, task])), [ocrTasks]);
  const activeOcr = useMemo(
    () => ocrTasks.filter((task) => task.status === 'pending' || task.status === 'running'),
    [ocrTasks],
  );
  const [clock, setClock] = useState(Date.now());
  const timedPause = state.settings.clipboardPausedUntil > clock;
  useEffect(() => {
    const remaining = state.settings.clipboardPausedUntil - Date.now();
    if (remaining > 0) {
      const timer = setTimeout(() => setClock(Date.now()), remaining + 1);
      return () => clearTimeout(timer);
    }
    setClock(Date.now());
  }, [state.settings.clipboardPausedUntil]);
  const [savedCursorId, setSavedCursorId] = useToolState('cursorId', '');
  const [savedLatestTime, setSavedLatestTime] = useToolState('latestCreatedAt', 0);
  const restoredLatestTime = useRef(savedLatestTime);
  const [loaded, setLoaded] = useState<{ query: string; kind: string; index: ClipIndex } | null>(
      null,
    ),
    [loadError, setLoadError] = useState(''),
    [items, setItems] = useState(() => new Map<string, ClipSummary>()),
    [detail, setDetail] = useState<ClipItem | null>(null);
  const index =
    !composing && loaded?.query === query && loaded.kind === kind ? loaded.index : emptyIndex;
  const overLimit = selected.length > MAX_ACTION_IDS;
  const canAct = index.revision >= 0 && !overLimit && selected.some((id) => items.has(id));
  const missingSelection =
    !overLimit && selected.length && !items.has(selected[0]) ? selected[0] : undefined;
  const [loadedPages] = useState(() => new ClipboardPages());
  const retainedIds = overLimit ? noSelection : selectedIds;
  const selection = useRef({ items, retainedIds });
  selection.current = { items, retainedIds };
  const [context, setContext] = useState<{ x: number; y: number; ids: string[] } | null>(null);
  useActionShortcut(() => {
    const targets = canAct
      ? selected
      : !selected.length && items.has(index.ids[cursor])
        ? [index.ids[cursor]]
        : [];
    if (targets.length) setContext({ x: innerWidth - 240, y: 90, ids: targets });
  });
  const virtual = useRef<VirtualListHandle>(null),
    loadId = useRef(0),
    previousIds = useRef(new Set<string>()),
    failedPages = useRef(new Set<number>()),
    pendingPages = useRef(new Set<string>());
  const cursorId = useRef(savedCursorId);
  cursorId.current = index.ids[cursor] || savedCursorId;
  const cursorRef = useRef(cursor);
  cursorRef.current = cursor;
  const resetScroll = useRef(true),
    scrollTarget = useRef<number | null>(null);
  const restoration = useRestoreBarrier();
  const finishRestore = useRestoreCompletion(restoration);
  useEffect(() => {
    if (index.revision < 0) return;
    if (index.ids.length && !items.has(index.ids[cursor])) return;
    if (!selected.length || overLimit || canAct) finishRestore.current?.();
  }, [index, items, cursor, selected, overLimit, canAct]);
  const locale = formatLocale(),
    dateTime = useMemo(
      () =>
        new Intl.DateTimeFormat(locale, {
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hourCycle: 'h23',
        }),
      [locale],
    );
  const reload = useCallback(async () => {
    const id = ++loadId.current;
    try {
      const next = await api('clipIndex', { query, kind });
      if (id !== loadId.current) return;
      loadedPages.clear();
      failedPages.current.clear();
      pendingPages.current.clear();
      const nextCursor = next.ids.indexOf(cursorId.current),
        available = new Set(next.ids);
      const latestTime = next.latestCreatedAt ?? 0;
      const hasNewHistory = resetScroll.current
        ? restoredLatestTime.current > 0 && latestTime > restoredLatestTime.current
        : next.ids.some((id) => !previousIds.current.has(id));
      setSavedLatestTime(latestTime);
      previousIds.current = available;
      setLoadError('');
      setItems((old) => new Map([...old].filter(([id]) => available.has(id))));
      const position = hasNewHistory
        ? 0
        : nextCursor >= 0
          ? nextCursor
          : Math.max(0, Math.min(cursorRef.current, next.ids.length - 1));
      setSelected((old) => {
        const kept = hasNewHistory ? [] : old.filter((value) => available.has(value));
        return kept.length ? kept : next.ids.slice(position, position + 1);
      });
      if (hasNewHistory || resetScroll.current || nextCursor < 0) {
        scrollTarget.current = position;
        resetScroll.current = false;
      }
      setCursor(position);
      setLoaded({ index: next, query, kind });
    } catch (e) {
      if (id === loadId.current) {
        setLoadError(errorText(e));
        finishRestore.current?.();
      }
    }
  }, [query, kind, loadedPages]);
  useEffect(() => {
    if (composing) return;
    // Coalesce typing without delaying the initial empty-query page or mutation refreshes.
    const timer = setTimeout(() => void reload(), query ? 70 : 0);
    const off = window.nexlet.onChange((event) => {
      if (event === 'clips') {
        clearTimeout(timer);
        void reload();
      }
    });
    return () => {
      clearTimeout(timer);
      loadId.current++;
      off();
    };
  }, [reload, composing]);
  const lastFilter = useRef({ query, kind });
  useLayoutEffect(() => {
    if (lastFilter.current.query === query && lastFilter.current.kind === kind) return;
    lastFilter.current = { query, kind };
    resetScroll.current = true;
    restoredLatestTime.current = 0;
    setSavedLatestTime(0);
    cursorId.current = '';
    cursorRef.current = 0;
    setCursor(0);
    setSavedCursorId('');
    setSelected([]);
    setContext(null);
    setLoadError('');
    setLoaded(null);
    loadedPages.clear();
    setItems(new Map());
  }, [query, kind]);
  const loadRange = useCallback(
    (start: number, end: number) => {
      if (start === end) return;
      const target = scrollTarget.current;
      if (target !== null && (target < start || target >= end)) return;
      const generation = loadId.current;
      loadedPages.show(start, end);
      const pageStart = (row: number) => Math.floor(row / CLIP_PAGE_SIZE) * CLIP_PAGE_SIZE;
      const offsets = [];
      for (let offset = pageStart(start); offset < end; offset += CLIP_PAGE_SIZE)
        offsets.push(offset);
      if (missingSelection) {
        const position = index.ids.indexOf(missingSelection);
        if (position >= 0 && (position < start || position >= end))
          offsets.push(pageStart(position));
      }
      for (const offset of offsets) {
        const key = generation + ':' + offset;
        if (
          loadedPages.has(offset) ||
          failedPages.current.has(offset) ||
          pendingPages.current.has(key)
        )
          continue;
        pendingPages.current.add(key);
        void api('clipPage', {
          ids: index.ids.slice(offset, offset + CLIP_PAGE_SIZE),
          revision: index.revision,
        })
          .then((page) => {
            if (generation !== loadId.current) return;
            if (page.stale) {
              void reload();
              return;
            }
            const next = loadedPages.add(
              offset,
              page.items,
              selection.current.items,
              selection.current.retainedIds,
            );
            if (!next) return;
            selection.current.items = next;
            setItems(next);
          })
          .catch((e) => {
            if (generation === loadId.current) {
              failedPages.current.add(offset);
              setLoadError(errorText(e));
              finishRestore.current?.();
            }
          })
          .finally(() => pendingPages.current.delete(key));
      }
    },
    [index, reload, loadedPages, missingSelection],
  );
  useLayoutEffect(() => {
    if (scrollTarget.current !== null) {
      virtual.current?.scrollToIndex(scrollTarget.current);
      scrollTarget.current = null;
    }
  }, [index]);
  useLayoutEffect(() => {
    if (index.ids[cursor]) setSavedCursorId(index.ids[cursor]);
  }, [index, cursor]);
  const expandedAvailable = !!expanded && index.ids.includes(expanded);
  useEffect(() => {
    let valid = true;
    if (!expandedAvailable) setDetail(null);
    else
      void api('clipDetail', expanded)
        .then((value) => {
          if (valid) setDetail(value || null);
        })
        .catch((e) => {
          if (valid) toast(errorText(e), true);
        });
    return () => {
      valid = false;
    };
  }, [expanded, expandedAvailable, toast]);
  useEffect(() => {
    const hide = () => setContext(null);
    window.addEventListener('click', hide);
    return () => window.removeEventListener('click', hide);
  }, []);
  const action = useCallback(
    async (
      name:
        | 'copy'
        | 'paste'
        | 'copyPlain'
        | 'pastePlain'
        | 'continue'
        | 'delete'
        | 'station'
        | 'save'
        | 'clear'
        | 'favorite',
      ids = selected,
      extra: { value?: boolean; includeFavorites?: boolean } = {},
    ) => {
      try {
        const result = await api(
          'clipAction',
          name === 'favorite'
            ? { action: name, ids, value: extra.value === true }
            : name === 'clear'
              ? { action: name, includeFavorites: extra.includeFavorites }
              : { action: name, ids },
        );
        if (name === 'copy' || name === 'copyPlain') toast(t('已复制'));
        if (name === 'paste' || name === 'pastePlain') toast(t('已发送粘贴请求'));
        if (name === 'save' && result) toast(t('图片已保存'));
      } catch (e) {
        toast(errorText(e), true);
      }
      setContext(null);
    },
    [selected, toast],
  );
  const remove = async (ids = selected) => {
    if (
      await dialog({
        title: t('删除所选记录？'),
        message: t('只删除 Nexlet 中的历史记录，原文件不会被删除。'),
        confirm: t('删除'),
        danger: true,
      })
    )
      await action('delete', ids);
  };
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.keyCode === 229 ||
        (e.target instanceof Element && e.target.closest('.clip-load-error')) ||
        document.querySelector('.modal-backdrop,[role=menu]')
      )
        return;
      const input = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      const button = e.target instanceof HTMLElement && e.target.closest('button');
      if (button && (e.key === 'Enter' || e.key === ' ')) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!index.ids.length) return;
        if (button)
          document.querySelector<HTMLElement>('.clipboard-list')?.focus({ preventScroll: true });
        const next = Math.min(
          Math.max(0, cursor + (e.key === 'ArrowDown' ? 1 : -1)),
          index.ids.length - 1,
        );
        setCursor(next);
        if (index.ids[next]) {
          setSelected([index.ids[next]]);
          virtual.current?.scrollToIndex(next);
        }
      } else if (e.key === 'Enter' && canAct && !e.repeat) {
        e.preventDefault();
        void action(state.canPaste ? 'paste' : 'copy');
      } else if (canAct && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        const field = e.target as HTMLInputElement;
        if (input && field.selectionStart !== field.selectionEnd) return;
        if (window.getSelection()?.toString()) return;
        e.preventDefault();
        void action('copy');
      } else if (e.key === ' ' && !input) {
        e.preventDefault();
        const id = index.ids[cursor];
        if (id)
          setSelected((old) =>
            old.includes(id) ? old.filter((value) => value !== id) : [...old, id],
          );
      } else if (e.key === 'Delete' && !input && canAct) {
        e.preventDefault();
        void remove();
      } else if ((e.key === '/' || ((e.ctrlKey || e.metaKey) && e.key === 'f')) && !input) {
        e.preventDefault();
        document.querySelector<HTMLInputElement>('.clipboard-search')?.focus();
      }
    };
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, [cursor, index, canAct, selected, action, state.canPaste]);
  function select(item: ClipSummary, position: number, event: React.MouseEvent) {
    if (event.shiftKey) {
      const start = Math.min(cursor, position),
        end = Math.max(cursor, position);
      setSelected(index.ids.slice(start, end + 1));
    } else if (event.ctrlKey || event.metaKey)
      setSelected((old) =>
        old.includes(item.id) ? old.filter((id) => id !== item.id) : [...old, item.id],
      );
    else setSelected([item.id]);
    setCursor(position);
  }
  const toggleExpanded = useCallback(
    (id: string) => {
      setExpanded((previous) => (previous === id ? null : id));
    },
    [setExpanded],
  );
  return (
    <div className="clipboard-panel">
      <div className="clipboard-tabs">
        {filters().map(([id, label, Icon]) => (
          <button
            key={id}
            className={kind === id ? 'active' : ''}
            aria-pressed={kind === id}
            onClick={() => setKind(id)}
          >
            <Icon size={16} />
            {label}
            {id === 'favorite' && kind === 'favorite' && index.revision >= 0
              ? `（${index.ids.length}）`
              : ''}
          </button>
        ))}
        <span className="tabs-spacer" />
        <button title={t('添加图片并识别')} onClick={() => void ocr('import')}>
          <ImageIcon size={15} />
          {t('添加图片')}
        </button>
        <button
          className="pause-button"
          title={state.settings.clipboardEnabled && !timedPause ? t('暂停记录') : t('恢复记录')}
          aria-label={
            state.settings.clipboardEnabled && !timedPause ? t('暂停记录') : t('恢复记录')
          }
          onClick={() =>
            void api('settings', {
              clipboardEnabled: timedPause ? true : !state.settings.clipboardEnabled,
              clipboardPausedUntil: 0,
            }).catch((e) => toast(errorText(e), true))
          }
        >
          {state.settings.clipboardEnabled && !timedPause ? (
            <Pause size={15} />
          ) : (
            <Play size={15} />
          )}
        </button>
      </div>
      {ocrError && (
        <div className="settings-warning" role="alert">
          {ocrError}
        </div>
      )}
      {(!state.settings.clipboardEnabled || timedPause || activeOcr.length > 0) && (
        <div className="recording-paused" role="status">
          {(!state.settings.clipboardEnabled || timedPause) && (
            <span>
              {timedPause
                ? t('暂停至 {{v0}}', {
                    v0: new Date(state.settings.clipboardPausedUntil).toLocaleTimeString(locale),
                  })
                : t('已暂停记录新内容')}
            </span>
          )}
          {activeOcr.length > 0 && (
            <>
              <span>
                {t('OCR 队列：{{v0}} 张图片', { v0: activeOcr.length, count: activeOcr.length })}
              </span>
              <button
                className="button"
                onClick={() =>
                  void ocr(
                    'cancel',
                    activeOcr.map((task) => task.id),
                  )
                }
              >
                {t('取消识别')}
              </button>
            </>
          )}
        </div>
      )}
      {loadError && (
        <div className="clip-load-error" role="alert">
          <details>
            <summary>{t('无法加载剪贴板记录')}</summary>
            <p>{loadError}</p>
          </details>
          <button
            className="button"
            onClick={() => {
              document.querySelector<HTMLInputElement>('.clipboard-search')?.focus();
              setLoadError('');
              void reload();
            }}
          >
            {t('重试')}
          </button>
        </div>
      )}
      <div className="clipboard-layout">
        <VirtualList
          ref={virtual}
          ids={index.ids}
          onRange={loadRange}
          empty={
            index.revision >= 0 ? (
              <Empty icon={<ClipboardList size={34} />}>
                {query
                  ? t('没有找到匹配的记录')
                  : board
                    ? t('中转站没有可用记录')
                    : t('复制文本、图片或文件后，历史会显示在这里')}
              </Empty>
            ) : !loadError && !composing ? (
              <div className="clip-loading" role="status">
                {t('正在加载…')}
              </div>
            ) : null
          }
          render={(id, position) => {
            const item = items.get(id);
            if (!item)
              return (
                <div className="clip-placeholder" aria-busy={!loadError} style={{ height: 112 }} />
              );
            const isSelected = selectedIds.has(id);
            const task = tasksById.get(id);
            return (
              <div
                data-clip-id={item.id}
                className={`clip-item ${isSelected ? 'selected' : ''}`}
                role="option"
                aria-selected={isSelected}
                aria-setsize={index.ids.length}
                aria-posinset={position + 1}
                tabIndex={-1}
                onClick={(e) => select(item, position, e)}
                onDoubleClick={(event) => {
                  if (event.target instanceof Element && event.target.closest('button')) return;
                  void action(state.canPaste ? 'paste' : 'copy', [item.id]);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  if (isSelected && overLimit) return;
                  const targets = isSelected ? selected : [item.id];
                  setCursor(position);
                  setSelected(targets);
                  setContext({
                    x: Math.min(e.clientX, innerWidth - 185),
                    y: Math.min(e.clientY, innerHeight - 240),
                    ids: targets,
                  });
                }}
              >
                <ClipContent
                  item={item}
                  index={position}
                  expanded={expanded === id}
                  detail={detail?.id === id ? detail : undefined}
                  dateTime={dateTime}
                  task={task}
                  toggleExpanded={toggleExpanded}
                />
              </div>
            );
          }}
        />
        <aside className="clipboard-actions">
          <IconButton
            className="round primary"
            title={t('复制')}
            disabled={!canAct}
            onClick={() => void action('copy')}
          >
            <ClipboardCopy size={22} />
          </IconButton>
          <IconButton
            className="round primary"
            title={state.canPaste ? t('执行粘贴') : t('请从目标应用用快捷键唤起后粘贴')}
            disabled={!canAct || !state.canPaste}
            onClick={() => void action('paste')}
          >
            <Send size={21} />
          </IconButton>
          <IconButton
            className="round primary"
            title={t('悬浮中转')}
            disabled={!canAct}
            onClick={() => void action('station')}
          >
            <Pin size={21} />
          </IconButton>
          <div className="rail-spacer" />
          <IconButton
            title={t('打开独立剪贴板')}
            disabled={!canDetach}
            onClick={() => void detach()}
          >
            <ExternalLink size={20} />
          </IconButton>
          <IconButton title={t('剪贴板设置')} onClick={() => navigate('settings')}>
            <Settings size={20} />
          </IconButton>
          <IconButton
            title={t('清空历史记录')}
            onClick={async () => {
              if (
                await dialog({
                  title: t('清空剪贴板历史？'),
                  message: t('收藏内容会保留。不会清空系统剪贴板，也不会删除原文件。'),
                  confirm: t('清空历史'),
                  danger: true,
                })
              )
                await action('clear', [], { includeFavorites: false });
            }}
          >
            <Brush size={21} />
          </IconButton>
        </aside>
      </div>
      {selected.length > 1 && (
        <div className="selection-status" role="status" data-over-limit={overLimit}>
          {overLimit
            ? t('已选择 {{v0}} 项，请将选择减少到 {{v1}} 项以内', {
                v0: selected.length,
                v1: MAX_ACTION_IDS,
              })
            : t('已选择 {{v0}} 项 · {{v1}} 合并复制', {
                v0: selected.length,
                v1: formatShortcut('CommandOrControl+C', state.platform),
              })}
        </div>
      )}
      {context && (
        <ActionMenu x={context.x} y={context.y} onClose={() => setContext(null)}>
          <button onClick={() => void action('copy', context.ids)}>
            <Copy size={15} />
            {t('复制')}
          </button>
          <button disabled={!state.canPaste} onClick={() => void action('paste', context.ids)}>
            <Send size={15} />
            {t('执行粘贴')}
          </button>
          {context.ids.every((id) => items.get(id)?.kind === 'text') && (
            <>
              <button onClick={() => void action('copyPlain', context.ids)}>
                <Type size={15} />
                {t('复制纯文本')}
              </button>
              <button
                disabled={!state.canPaste}
                onClick={() => void action('pastePlain', context.ids)}
              >
                <Send size={15} />
                {t('粘贴纯文本')}
              </button>
            </>
          )}
          {context.ids.length === 1 && (
            <button onClick={() => void action('continue', context.ids)}>
              <ExternalLink size={15} />
              {t('继续处理')}
            </button>
          )}
          {context.ids.every((id) => items.get(id)?.kind === 'image') && (
            <>
              <button onClick={() => void ocr('run', context.ids)}>
                <Type size={15} />
                {t('识别图片文字')}
              </button>
              <button onClick={() => void ocr('cancel', context.ids)}>
                <Pause size={15} />
                {t('取消识别')}
              </button>
              <button onClick={() => void ocr('clear', context.ids)}>
                <Trash2 size={15} />
                {t('清除文字索引')}
              </button>
            </>
          )}
          <button onClick={() => void action('station', context.ids)}>
            <Pin size={15} />
            {t('悬浮中转')}
          </button>
          <hr />
          <button
            onClick={() =>
              void action('favorite', context.ids, { value: !items.get(context.ids[0])?.favorite })
            }
          >
            <Star size={15} />
            {items.get(context.ids[0])?.favorite ? t('取消收藏') : t('收藏')}
          </button>
          {context.ids.length === 1 && items.get(context.ids[0])?.kind === 'image' && (
            <button onClick={() => void action('save', context.ids)}>
              <Download size={15} />
              {t('保存图片')}
            </button>
          )}
          <button
            onClick={() => {
              void remove(context.ids);
              setContext(null);
            }}
          >
            <Trash2 size={15} />
            {t('删除记录')}
          </button>
        </ActionMenu>
      )}
    </div>
  );
}

const ClipContent = memo(function ClipContent({
  item,
  index,
  expanded,
  detail,
  dateTime,
  task,
  toggleExpanded,
}: {
  item: ClipSummary;
  index: number;
  expanded: boolean;
  detail: ClipItem | undefined;
  dateTime: Intl.DateTimeFormat;
  task: OcrIndexTask | undefined;
  toggleExpanded: (id: string) => void;
}) {
  const summary = clipPreview(item.text, CLIP_SUMMARY_LIMIT);
  return (
    <>
      {item.kind === 'image' ? (
        <div className="clip-picture">
          <img
            src={
              expanded
                ? `nexlet-image://local/${item.imagePath?.split(/[\\/]/).pop()}`
                : item.thumbnail
            }
            alt={t('剪贴板图片')}
            draggable={false}
            className={expanded ? 'expanded' : ''}
          />
          <button
            aria-expanded={expanded}
            onClick={(e) => {
              e.stopPropagation();
              toggleExpanded(item.id);
            }}
          >
            {expanded ? t('收起') : t('展开')}
          </button>
        </div>
      ) : item.kind === 'files' ? (
        <div className="clip-files">
          <Files size={25} />
          <div>
            {item.files?.map((file) => (
              <div key={file} title={file}>
                {file.split(/[\\/]/).pop()}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <ClipText
          summary={summary}
          truncated={item.textLength > clipTextLength(summary)}
          expanded={expanded}
          detail={detail?.text}
          onToggle={() => toggleExpanded(item.id)}
        />
      )}
      {item.hasOcr && (
        <pre className="clip-ocr">
          {expanded && detail ? (
            <PreviewText text={detail.ocrText || ''} />
          ) : (
            summary.split('\n').slice(1).join('\n')
          )}
        </pre>
      )}
      {task?.status === 'error' && (
        <p className="settings-warning" role="alert">
          {task.error}
        </p>
      )}
      <div className="clip-meta">
        <span>
          <time dateTime={new Date(item.createdAt).toISOString()} title={t('最近复制或使用时间')}>
            {dateTime.format(item.createdAt)}
          </time>{' '}
          · {relativeTime(item.createdAt)}
        </span>
        <span>
          {item.hasHtml && <span>{t('富文本')}</span>}
          {item.hasOcr && <span>OCR</span>}
          {item.favorite && <Star size={13} fill="currentColor" aria-label={t('收藏')} />}
          {item.kind === 'text'
            ? t('{{v0}} 字符', { v0: item.textLength, count: item.textLength })
            : item.kind === 'image'
              ? `${item.width} × ${item.height}`
              : t('{{v0}} 个文件', { v0: item.files?.length, count: item.files?.length })}
          <em>{index + 1}</em>
        </span>
      </div>
    </>
  );
});

function ClipText({
  summary,
  truncated,
  detail,
  expanded,
  onToggle,
}: {
  summary: string;
  truncated: boolean;
  detail?: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  const preview = useRef<HTMLDivElement>(null);
  const [clipped, setClipped] = useState(false);
  useLayoutEffect(() => {
    const node = preview.current;
    if (!node || expanded || truncated) return;
    const measure = () => setClipped(node.scrollHeight > node.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [summary, expanded, truncated]);
  return (
    <>
      {expanded && detail && detail.length > expandedTextLimit && (
        <p className="clip-preview-notice" role="status">
          {t('仅预览部分内容，复制记录时会使用全文')}
        </p>
      )}
      <div className="clip-preview">
        <div ref={preview} className={`clip-text ${expanded ? 'expanded' : ''}`}>
          {expanded && detail ? (
            <PreviewText text={clipPreview(detail, expandedTextLimit)} />
          ) : (
            summary
          )}
        </div>
        {(expanded || clipped || truncated) && (
          <button
            className="inline-expand"
            aria-expanded={expanded}
            onClick={(e) => {
              e.stopPropagation();
              onToggle();
            }}
          >
            {expanded ? t('收起') : t('展开')}
            {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        )}
      </div>
    </>
  );
}
