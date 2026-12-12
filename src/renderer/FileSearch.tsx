import { formatLocale, t } from '../shared/i18n';
import { useToolState, useRestoreBarrier, useRestoreCompletion } from './tool-session';
import {
  memo,
  useCallback,
  useDeferredValue,
  useMemo,
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
} from 'react';
import {
  Search,
  FolderOpen,
  Copy,
  ExternalLink,
  RefreshCw,
  Settings,
  LoaderCircle,
  ArrowLeft,
  ArrowUp,
  ChevronRight,
  X,
} from 'lucide-react';
import type {
  FileSearchResult,
  FileSearchIndexStatus,
  FileResult,
  FileInfo,
  DirectoryPage,
} from '../shared/everything';
import { SPOTLIGHT_IDLE } from '../shared/spotlight';
import { compareFileResults } from '../shared/file-order';
import { api, useApp, errorText, IconButton, Empty } from './common';
import { FileIcon, fileTarget } from './file-kind';
import { PreviewText } from './PreviewText';
import './filesearch.css';
import { ActionMenu, useActionShortcut } from './ActionMenu';
import type { FilePreview } from '../shared/file-preview';

interface FileMenu {
  x: number;
  y: number;
  item: FileResult;
}

const fileDateOptions = {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
} as const;

export function FileSearch() {
  const { state, toast, navigate } = useApp();
  const locale = formatLocale();
  const dates = useMemo(
    () => ({
      list: new Intl.DateTimeFormat(locale, fileDateOptions),
      detail: new Intl.DateTimeFormat(locale, { ...fileDateOptions, second: '2-digit' }),
    }),
    [locale],
  );
  const [query, setQuery] = useToolState('query', ''),
    [selected, setSelected] = useToolState('selected', '');
  const [trail, setTrail] = useToolState<string[]>('directoryTrail', []),
    [filter, setFilter] = useToolState('directoryFilter', ''),
    [browseSelected, setBrowseSelected] = useToolState('directorySelected', '');
  const [result, setResult] = useState<FileSearchResult | null>(null),
    [composing, setComposing] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [directory, setDirectory] = useState<DirectoryPage | null>(null),
    [directoryBusy, setDirectoryBusy] = useState(false),
    [directoryError, setDirectoryError] = useState(''),
    [refresh, setRefresh] = useState(0);
  const [context, setContext] = useState<FileMenu | null>(null);
  const [index, setIndex] = useState<FileSearchIndexStatus | null>(null),
    [preparationRequest, setPreparationRequest] = useState(0),
    [grantEpoch, setGrantEpoch] = useState(0);
  const sequence = useRef(0),
    directorySequence = useRef(0),
    input = useRef<HTMLInputElement>(null),
    results = useRef<HTMLDivElement>(null),
    breadcrumbs = useRef<HTMLDivElement>(null),
    scheduledSearch = useRef<(() => void) | null>(null),
    previousFilter = useRef(filter),
    arrowSelection = useRef(''),
    replayTrail = useRef(false),
    authorized = useRef(false),
    loadingMore = useRef(false);
  const mac = state.platform === 'darwin',
    linux = state.platform === 'linux',
    scopesKey = JSON.stringify(state.settings.fileSearchPaths),
    previousScopes = useRef(scopesKey);
  const browsing = trail.length > 0,
    canSearch = mac || linux || index?.status === 'ready';
  const preparing = !mac && !linux && (!index || index.status === 'preparing');
  const restoration = useRestoreBarrier();
  const finishRestore = useRestoreCompletion(browsing ? restoration : null);

  const search = async (value: string) => {
    const id = ++sequence.current;
    authorized.current = false;
    setBusy(Boolean(value.trim()));
    setError('');
    try {
      const next = await api('fileSearch', value);
      if (id !== sequence.current) return;
      authorized.current = next.status === 'ready';
      replayTrail.current = browsing && authorized.current;
      setGrantEpoch((old) => old + 1);
      setResult(next);
      setSelected((old) =>
        next.items.some((item) => item.path === old) ? old : next.items[0]?.path || '',
      );
      if (!mac && next.status === 'indexing') {
        setIndex((old) => ({
          status: 'preparing',
          message: next.message,
          startedAt: Date.now(),
          version: next.version,
          scopes: next.scopes || old?.scopes,
        }));
        setPreparationRequest((old) => old + 1);
      }
    } catch (e) {
      if (id === sequence.current) {
        setError(errorText(e));
        setResult(null);
        finishRestore.current?.();
      }
    } finally {
      if (id === sequence.current) setBusy(false);
    }
  };
  useEffect(() => {
    input.current?.focus();
    const node = results.current!;
    const observer = new ResizeObserver(() => {
      node.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (mac || linux) return;
    let disposed = false,
      timer: ReturnType<typeof setTimeout>;
    setIndex({
      status: 'preparing',
      message: t('正在准备文件索引…'),
      startedAt: Date.now(),
      scopes: state.settings.fileSearchPaths,
    });
    const check = async () => {
      try {
        const next = await api('fileSearchStatus');
        if (disposed) return;
        setIndex(next);
        if (next.status === 'preparing') timer = setTimeout(() => void check(), 2000);
      } catch (e) {
        if (!disposed)
          setIndex((old) => ({
            status: 'unavailable',
            message: errorText(e),
            startedAt: old?.startedAt || Date.now(),
            scopes: old?.scopes,
          }));
      }
    };
    void check();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [mac, scopesKey, preparationRequest]);
  useEffect(() => {
    if (previousScopes.current !== scopesKey) {
      authorized.current = false;
      previousScopes.current = scopesKey;
    }
    if (browsing && authorized.current) return;
    sequence.current++;
    setResult(null);
    setError('');
    setBusy(false);
    if (composing || (query.trim() && !canSearch)) return;
    let resolve!: () => void;
    const pending = new Promise<void>((done) => {
      resolve = done;
    });
    const run = () => {
      clearTimeout(timer);
      scheduledSearch.current = null;
      void search(query).finally(resolve);
    };
    const timer = setTimeout(run, query.trim() ? 180 : 0);
    scheduledSearch.current = run;
    if (restoration && 'query' in restoration.initial) restoration.restores.add(pending);
    return () => {
      clearTimeout(timer);
      scheduledSearch.current = null;
      resolve();
      restoration?.restores.delete(pending);
      sequence.current++;
    };
  }, [query, scopesKey, canSearch, browsing, composing]);
  useEffect(() => {
    if (busy || composing || !mac || !query.trim() || result?.status !== 'indexing') return;
    const timer = setTimeout(() => void search(query), 2000);
    return () => clearTimeout(timer);
  }, [mac, result, query, composing, busy]);
  const indexUnavailable = index?.status === 'unavailable' || index?.status === 'unsupported';
  const searchUnavailable = result?.status === 'unavailable' || result?.status === 'unsupported';
  const restoreFailed = browsing && result?.status === 'idle';
  useEffect(() => {
    if (indexUnavailable || searchUnavailable || restoreFailed) finishRestore.current?.();
  }, [indexUnavailable, searchUnavailable, restoreFailed]);

  useEffect(() => {
    const id = ++directorySequence.current;
    const filtering = previousFilter.current !== filter && filter.length > 0;
    previousFilter.current = filter;
    loadingMore.current = false;
    setDirectory(null);
    setDirectoryError('');
    if (!browsing || !authorized.current || composing) {
      setDirectoryBusy(false);
      if (!browsing) finishRestore.current?.();
      return;
    }
    setDirectoryBusy(true);
    const load = async () => {
      try {
        // Only a new search (including handoff) replaces the window's directory grants.
        const last = trail.length - 1;
        const fileName = browseSelected.slice(
          browseSelected.lastIndexOf(mac || linux ? '/' : '\\') + 1,
        );
        const selectedMatch = fileName.toLocaleLowerCase().includes(filter.toLocaleLowerCase())
          ? browseSelected
          : '';
        for (let i = replayTrail.current ? 0 : last; i <= last; i++) {
          const target = i === last ? selectedMatch : trail[i + 1];
          const request = { path: trail[i], filter: i === last ? filter : '' };
          const entries: FileResult[] = [];
          let page = await api('fileBrowse', request);
          if (id !== directorySequence.current) return;
          while (
            target &&
            page.cursor &&
            !page.ancestors.some((item) => item.path === target) &&
            !page.items.some((item) => item.path === target)
          ) {
            if (i === last) entries.push(...page.items);
            page = await api('fileBrowse', { ...request, cursor: page.cursor });
            if (id !== directorySequence.current) return;
          }
          if (i === last) {
            replayTrail.current = false;
            const items = entries.length
              ? entries.concat(page.items).sort(compareFileResults)
              : page.items;
            setDirectory({ ...page, items });
            setBrowseSelected((old) => (items.some((item) => item.path === old) ? old : ''));
          }
        }
      } catch (e) {
        if (id === directorySequence.current) setDirectoryError(errorText(e));
      } finally {
        if (id === directorySequence.current) {
          setDirectoryBusy(false);
          finishRestore.current?.();
        }
      }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (filtering) timer = setTimeout(() => void load(), 100);
    else void load();
    return () => {
      clearTimeout(timer);
      directorySequence.current++;
    };
  }, [trail, filter, grantEpoch, refresh, scopesKey, composing]);
  useLayoutEffect(() => {
    const node = breadcrumbs.current;
    if (node) node.scrollLeft = node.scrollWidth;
  }, [directory?.path, trail]);

  const items = browsing ? directory?.items || [] : result?.items || [],
    activeSelected = browsing ? browseSelected : selected;
  const activeIndex = items.findIndex((item) => item.path === activeSelected);
  const current = items[activeIndex];
  const target = current && fileTarget(current, mac);
  const menuTarget = context && fileTarget(context.item, mac);
  useLayoutEffect(() => {
    if (current)
      document.getElementById('file-result-' + activeIndex)?.scrollIntoView({ block: 'nearest' });
  }, [current, activeIndex]);
  useActionShortcut(() => {
    if (current) setContext({ x: innerWidth - 230, y: 90, item: current });
  });
  const choose = browsing ? setBrowseSelected : setSelected;
  const action = useCallback(
    async (action: 'open' | 'reveal' | 'copy' | 'download', path?: string) => {
      try {
        await api('fileAction', { action, path });
        if (action === 'copy') toast(t('已复制文件路径'));
      } catch (e) {
        toast(errorText(e), true);
      }
    },
    [toast],
  );
  const enter = useCallback(
    (file: string) => {
      setFilter('');
      setBrowseSelected('');
      setTrail((old) =>
        old.includes(file) ? old.slice(0, old.indexOf(file) + 1) : [...old, file],
      );
      input.current?.focus();
    },
    [setFilter, setBrowseSelected, setTrail],
  );
  const activate = useCallback(
    (item: FileResult) => {
      if (fileTarget(item, mac).browse) enter(item.path);
      else void action('open', item.path);
    },
    [enter, action, mac],
  );
  const back = () => {
    setTrail([]);
    setFilter('');
    setBrowseSelected('');
    input.current?.focus();
  };
  const searchNow = () => {
    if (scheduledSearch.current) scheduledSearch.current();
    else void search(query);
  };
  const retry = () => {
    if (browsing && authorized.current) setRefresh((old) => old + 1);
    else if (canSearch) searchNow();
    else setPreparationRequest((old) => old + 1);
  };
  const more = async () => {
    if (!directory?.cursor || loadingMore.current) return;
    loadingMore.current = true;
    setDirectoryBusy(true);
    const id = directorySequence.current;
    try {
      const page = await api('fileBrowse', {
        path: directory.path,
        filter,
        cursor: directory.cursor,
      });
      if (id !== directorySequence.current) return;
      setDirectory({
        ...page,
        items: [...directory.items, ...page.items].sort(compareFileResults),
      });
      setDirectoryError('');
    } catch (e) {
      if (id === directorySequence.current) setDirectoryError(errorText(e));
    } finally {
      if (id === directorySequence.current) {
        loadingMore.current = false;
        setDirectoryBusy(false);
      }
    }
  };
  const keyboard = (e: React.KeyboardEvent) => {
    if (composing || e.nativeEvent.isComposing || e.keyCode === 229 || context) return;
    if (e.key === 'Enter' && e.repeat) {
      e.preventDefault();
      return;
    }
    if (
      e.key === 'Enter' &&
      e.target === input.current &&
      !browsing &&
      query.trim() &&
      scheduledSearch.current
    ) {
      e.preventDefault();
      scheduledSearch.current();
      return;
    }
    if (e.altKey && e.key === 'ArrowUp' && directory?.parent) {
      e.preventDefault();
      enter(directory.parent);
      return;
    }
    if (e.key === 'Escape' && browsing) {
      e.preventDefault();
      e.stopPropagation();
      back();
      return;
    }
    if (!items.length || busy) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = Math.min(
        items.length - 1,
        Math.max(0, activeIndex + (e.key === 'ArrowDown' ? 1 : -1)),
      );
      const row = document.getElementById('file-result-' + next);
      arrowSelection.current = items[next].path;
      choose(items[next].path);
      if ((e.target as HTMLElement).closest('.file-result')) row?.focus({ preventScroll: true });
    }
    if (
      e.key === 'Enter' &&
      current &&
      (e.target === input.current || (e.target as HTMLElement).closest('.file-result'))
    ) {
      e.preventDefault();
      activate(current);
    }
  };
  const unavailable = indexUnavailable
    ? index.message
    : searchUnavailable
      ? result.message
      : restoreFailed
        ? t('无法恢复此文件夹，请重试或返回搜索')
        : '';
  const scopes = mac ? result?.scopes : index?.scopes || result?.scopes,
    version = index?.version || result?.version;
  const problem = browsing ? directoryError || error || unavailable : unavailable || error;
  const waiting = browsing
    ? !directory && (directoryBusy || busy || composing || !authorized.current)
    : busy || (canSearch && !result && !!query.trim());
  const searchText = browsing ? filter : query;
  const setSearchText = browsing ? setFilter : setQuery;
  return (
    <div className="file-search-panel" onKeyDown={keyboard}>
      <div className="file-search-bar">
        <Search size={17} />
        <input
          ref={input}
          aria-activedescendant={current && !waiting ? 'file-result-' + activeIndex : undefined}
          aria-controls={items.length && !waiting ? 'file-results' : undefined}
          aria-label={
            browsing
              ? t('筛选当前文件夹')
              : linux
                ? t('Linux 文件搜索')
                : mac
                  ? t('Spotlight 文件搜索')
                  : t('Everything 文件搜索')
          }
          placeholder={
            browsing
              ? t('按名称筛选当前文件夹')
              : mac || linux
                ? t('请输入文件名')
                : t('搜索文件名或路径，支持 Everything 语法')
          }
          maxLength={1024}
          value={searchText}
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={() => setComposing(false)}
          onChange={(e) => setSearchText(e.target.value)}
        />
        {searchText && (
          <IconButton
            className="clear-search"
            title={t('清除搜索')}
            onClick={() => {
              setSearchText('');
              input.current?.focus();
            }}
          >
            <X size={16} />
          </IconButton>
        )}
        <IconButton
          title={mac || linux ? t('搜索范围设置') : t('索引范围设置')}
          onClick={() => navigate('settings')}
        >
          <Settings size={16} />
        </IconButton>
        <IconButton
          title={browsing ? t('刷新文件夹') : t('重新搜索')}
          disabled={busy || directoryBusy || (!browsing && (!query.trim() || !canSearch))}
          onClick={retry}
        >
          <RefreshCw size={16} />
        </IconButton>
      </div>
      {browsing && (
        <nav className="file-breadcrumbs" aria-label={t('文件夹导航')}>
          <button onClick={back}>
            <ArrowLeft size={14} />
            {t('返回搜索')}
          </button>
          <IconButton
            title={t('上一级')}
            disabled={!directory?.parent}
            onClick={() => directory?.parent && enter(directory.parent)}
          >
            <ArrowUp size={16} />
          </IconButton>
          <div ref={breadcrumbs}>
            {directory?.ancestors.map((part, i) => (
              <span key={part.path}>
                {i > 0 && <ChevronRight size={12} />}
                <button
                  title={part.path}
                  aria-current={part.path === directory.path ? 'location' : undefined}
                  onClick={() => enter(part.path)}
                >
                  {part.name}
                </button>
              </span>
            )) || <span>{trail.at(-1)}</span>}
          </div>
        </nav>
      )}
      <div className="file-browser-body">
        <div className="file-results" ref={results}>
          {(!browsing || !authorized.current) && preparing ? (
            <IndexPreparation status={index} />
          ) : problem && !directory ? (
            <Empty icon={<Search size={30} />}>
              <span>{problem}</span>
              <button className="button" onClick={retry}>
                {t('重试')}
              </button>
            </Empty>
          ) : waiting ? (
            <Empty icon={<LoaderCircle className="file-search-spinner" size={30} />}>
              {browsing ? t('正在读取文件夹…') : mac ? t('正在搜索文件…') : t('正在查询索引…')}
            </Empty>
          ) : !items.length && !directory?.cursor ? (
            <Empty icon={<Search size={30} />}>
              {browsing
                ? filter
                  ? t('当前文件夹没有匹配项')
                  : t('此文件夹为空')
                : result?.message ||
                  (result && query.trim()
                    ? t('没有找到相关文件')
                    : mac
                      ? t(SPOTLIGHT_IDLE)
                      : t('输入文件名或路径开始搜索，例如 ext:pdf 项目'))}
            </Empty>
          ) : (
            <>
              <FileResults
                items={items}
                activeIndex={activeIndex}
                browsing={browsing}
                mac={mac}
                dateTime={dates.list}
                choose={choose}
                activate={activate}
                setContext={setContext}
              />
              {directory?.cursor && (
                <button
                  className="button file-load-more"
                  disabled={directoryBusy}
                  onClick={() => void more()}
                >
                  {directoryBusy ? t('正在加载…') : t('加载更多')}
                </button>
              )}
              {directory && directoryError && (
                <div className="file-directory-error" role="alert">
                  {directoryError}
                  <button className="button" onClick={retry}>
                    {t('刷新文件夹')}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
        {current && (
          <FileDetails
            key={grantEpoch + ':' + current.path}
            current={current}
            target={target}
            dateTime={dates.detail}
            managerLabel={
              mac
                ? target.browse
                  ? t('在 Finder 中打开')
                  : t('在 Finder 中显示')
                : t('在{{v0}}中打开', { v0: linux ? t('文件管理器') : t('资源管理器') })
            }
            deferInfo={arrowSelection.current === current.path}
            activate={activate}
            action={action}
          />
        )}
      </div>
      <footer className="file-search-footer">
        <span title={browsing ? directory?.path : scopes?.join('、')}>
          {browsing
            ? t('已显示 {{v0}} 项{{v1}}', {
                v0: items.length,
                v1: directory?.cursor ? t(' · 可继续加载') : '',
                count: items.length,
              })
            : result?.items.length
              ? result.limited && !linux
                ? t('显示前 {{v0}} 项', { v0: result.items.length, count: result.items.length })
                : t('{{v0}} 个结果{{v1}}', {
                    v0: result.items.length,
                    v1: result.limited ? t(' · 部分结果') : '',
                    count: result.items.length,
                  })
              : linux
                ? t('Linux · 指定目录搜索')
                : mac
                  ? t('Spotlight · 系统索引')
                  : version
                    ? `Everything ${version}`
                    : t('内置 Everything · 本地索引')}
          {!browsing && scopes?.length
            ? t(mac || linux ? ' · {{v0}} 个搜索目录' : ' · {{v0}} 个索引目录', {
                v0: scopes.length,
                count: scopes.length,
              })
            : ''}
          {!browsing && !mac && index?.status === 'ready' ? t(' · 索引已就绪') : ''}
        </span>
        <span className="flex-spacer" />
        {current && (
          <>
            <IconButton title={target.actionLabel} onClick={() => activate(current)}>
              <ExternalLink size={16} />
            </IconButton>
            <IconButton
              title={t('打开所在文件夹')}
              onClick={() => void action('reveal', current.path)}
            >
              <FolderOpen size={16} />
            </IconButton>
            <IconButton title={t('复制文件路径')} onClick={() => void action('copy', current.path)}>
              <Copy size={16} />
            </IconButton>
          </>
        )}
      </footer>
      {context && menuTarget && (
        <ActionMenu x={context.x} y={context.y} onClose={() => setContext(null)}>
          <button
            onClick={() => {
              activate(context.item);
              setContext(null);
            }}
          >
            {menuTarget.actionLabel}
          </button>
          {context.item.directory && !menuTarget.browse && (
            <button
              onClick={() => {
                enter(context.item.path);
                setContext(null);
              }}
            >
              {t('显示包内容')}
            </button>
          )}
          <button
            onClick={() => {
              void action('reveal', context.item.path);
              setContext(null);
            }}
          >
            {mac ? t('在 Finder 中显示') : t('在文件管理器中显示')}
          </button>
          <button
            onClick={() => {
              void action('copy', context.item.path);
              setContext(null);
            }}
          >
            {t('复制路径')}
          </button>
          <button
            onClick={() => {
              void api('continueResult', { type: 'files', paths: [context.item.path] }).catch(
                (error) => toast(errorText(error), true),
              );
              setContext(null);
            }}
          >
            {t('继续处理')}
          </button>
        </ActionMenu>
      )}
    </div>
  );
}

interface FileActions {
  browsing: boolean;
  mac: boolean;
  dateTime: Intl.DateTimeFormat;
  choose: (path: string) => void;
  activate: (item: FileResult) => void;
  setContext: (menu: FileMenu) => void;
}

const batchSize = 32;
interface FileResultsProps extends FileActions {
  items: FileResult[];
  activeIndex: number;
}

function FileResults({ items, activeIndex, ...actions }: FileResultsProps) {
  const complete = useDeferredValue(true, false);
  const length = complete
    ? items.length
    : Math.min(items.length, Math.max(batchSize, activeIndex + 1));
  return (
    <div
      id="file-results"
      role="listbox"
      aria-label={actions.browsing ? t('文件夹内容') : t('文件搜索结果')}
    >
      {Array.from({ length: Math.ceil(length / batchSize) }, (_, i) => {
        const start = i * batchSize;
        return (
          <FileBatch
            key={start}
            items={items}
            start={start}
            activeIndex={activeIndex >= start && activeIndex < start + batchSize ? activeIndex : -1}
            initial={!start && activeIndex < 0}
            {...actions}
          />
        );
      })}
    </div>
  );
}

const FileBatch = memo(function FileBatch({
  items,
  start,
  activeIndex,
  initial,
  ...actions
}: FileResultsProps & { start: number; initial: boolean }) {
  return items
    .slice(start, start + batchSize)
    .map((item, i) => (
      <FileRow
        key={item.path}
        item={item}
        index={start + i}
        selected={start + i === activeIndex}
        tabStop={start + i === activeIndex || (initial && i === 0)}
        {...actions}
      />
    ));
});

const FileRow = memo(function FileRow({
  item,
  index: i,
  selected,
  tabStop,
  browsing,
  mac,
  dateTime,
  choose,
  activate,
  setContext,
}: FileActions & {
  item: FileResult;
  index: number;
  selected: boolean;
  tabStop: boolean;
}) {
  const type = fileTarget(item, mac);
  return (
    <button
      id={'file-result-' + i}
      role="option"
      aria-selected={selected}
      className="file-result"
      tabIndex={tabStop ? 0 : -1}
      onFocus={() => choose(item.path)}
      onClick={() => choose(item.path)}
      onContextMenu={(event) => {
        event.preventDefault();
        choose(item.path);
        setContext({
          x: Math.min(event.clientX, innerWidth - 230),
          y: Math.min(event.clientY, innerHeight - 200),
          item,
        });
      }}
      onDoubleClick={() => activate(item)}
    >
      <FileIcon type={type} />
      <span className="file-result-name">
        <strong title={item.name}>{item.name}</strong>
        <small title={item.path}>{browsing ? type.label : item.parent}</small>
      </span>
      {(!browsing || item.size !== null || item.modified) && (
        <span className="file-meta">
          {item.directory ? type.label : fileSize(item.size)}
          {item.modified && <small>{fileDate(item.modified, dateTime)}</small>}
        </span>
      )}
    </button>
  );
});

function FileDetails({
  current,
  target,
  dateTime,
  managerLabel,
  deferInfo,
  activate,
  action,
}: {
  current: FileResult;
  target: ReturnType<typeof fileTarget>;
  dateTime: Intl.DateTimeFormat;
  managerLabel: string;
  deferInfo: boolean;
  activate: (item: FileResult) => void;
  action: (action: 'open' | 'reveal', path: string) => Promise<void>;
}) {
  const [info, setInfo] = useState<FileInfo | null>(null),
    [infoError, setInfoError] = useState('');
  const [preview, setPreview] = useState<FilePreview | null>(null),
    [previewError, setPreviewError] = useState('');
  useEffect(() => {
    let active = true;
    const readInfo = () =>
      void api('fileInfo', current.path).then(
        (value) => {
          if (active) setInfo(value);
        },
        (error) => {
          if (active) setInfoError(errorText(error));
        },
      );
    let infoTimer: ReturnType<typeof setTimeout> | undefined;
    if (deferInfo) infoTimer = setTimeout(readInfo, 60);
    else readInfo();
    let previewTimer: ReturnType<typeof setTimeout> | undefined;
    if (!current.directory)
      previewTimer = setTimeout(() => {
        void api('filePreview', current.path).then(
          (value) => {
            if (active) setPreview(value);
          },
          (error) => {
            if (active) setPreviewError(errorText(error));
          },
        );
      }, 90);
    return () => {
      active = false;
      clearTimeout(infoTimer);
      clearTimeout(previewTimer);
    };
  }, [current.path, current.directory, deferInfo]);
  return (
    <aside className="file-info" aria-label={t('文件信息')}>
      <div className="file-info-title">
        <FileIcon type={target} size={28} />
        <h3>{current.name}</h3>
      </div>
      {!info && !infoError ? (
        <p role="status">{t('正在读取信息…')}</p>
      ) : infoError ? (
        <p role="alert">{infoError}</p>
      ) : (
        info && (
          <dl>
            <dt>{t('类型')}</dt>
            <dd>{target.label}</dd>
            <dt>{t('完整路径')}</dt>
            <dd className="file-info-path">{info.path}</dd>
            {!info.directory && (
              <>
                <dt>{t('大小')}</dt>
                <dd>
                  {fileSize(info.size)}
                  {info.size !== null && info.size >= 1024
                    ? t('（{{v0}} 字节）', { v0: info.size.toLocaleString(formatLocale()) })
                    : ''}
                </dd>
              </>
            )}
            <dt>{t('创建时间')}</dt>
            <dd>{fileDate(info.created, dateTime)}</dd>
            <dt>{t('修改时间')}</dt>
            <dd>{fileDate(info.modified, dateTime)}</dd>
          </dl>
        )
      )}
      {!current.directory && (
        <div className="file-content-preview" aria-label={t('文件预览')}>
          {!preview && !previewError ? (
            <p role="status">{t('正在生成预览…')}</p>
          ) : previewError ? (
            <p role="alert">{previewError}</p>
          ) : preview?.kind === 'image' ? (
            <img src={preview.data} alt={current.name} />
          ) : preview?.kind === 'text' ? (
            <>
              <pre>
                <PreviewText text={preview.text} />
              </pre>
              {preview.truncated && <p>{t('仅预览前 256 KB')}</p>}
            </>
          ) : preview?.kind === 'unavailable' ? (
            <p>{preview.reason}</p>
          ) : null}
        </div>
      )}
      <div className="file-info-actions">
        <button className="button" onClick={() => activate(current)}>
          {target.actionLabel}
        </button>
        <button
          className="button"
          onClick={() => void action(target.browse ? 'open' : 'reveal', current.path)}
        >
          {managerLabel}
        </button>
      </div>
    </aside>
  );
}

function fileDate(value: string, formatter: Intl.DateTimeFormat) {
  if (!value) return '—';
  if (!/^\d{4}-\d{2}-\d{2}[T ]/.test(value)) return value;
  const date = Date.parse(value);
  return Number.isNaN(date) ? value : formatter.format(date);
}

function IndexPreparation({ status }: { status: FileSearchIndexStatus | null }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const elapsed = Math.max(0, Math.floor((now - (status?.startedAt || now)) / 1000));
  const duration =
    elapsed < 60
      ? t('{{v0}} 秒', { v0: elapsed })
      : t('{{v0}} 分 {{v1}} 秒', { v0: Math.floor(elapsed / 60), v1: elapsed % 60 });
  return (
    <div className="empty-state file-index-state" role="status" aria-label={t('文件索引准备中')}>
      <LoaderCircle className="file-search-spinner" size={30} aria-hidden="true" />
      <p>
        <span>{status?.message || t('正在准备文件索引…')}</span>
        <span className="file-index-detail">
          {t('已等待 {{v0}}', { v0: duration })}
          {status?.scopes?.length
            ? t(' · {{v0}} 个索引目录', { v0: status.scopes.length, count: status.scopes.length })
            : ''}
        </span>
      </p>
    </div>
  );
}
function fileSize(size: number | null) {
  if (size === null) return '—';
  if (size < 1024) return size + ' B';
  if (size < 1024 * 1024) return (size / 1024).toFixed(1) + ' KB';
  if (size < 1024 ** 3) return (size / 1024 ** 2).toFixed(1) + ' MB';
  return (size / 1024 ** 3).toFixed(1) + ' GB';
}
