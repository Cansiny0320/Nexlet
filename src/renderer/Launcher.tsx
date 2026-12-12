import type { CommandConfigInput } from '../shared/host-rpc';
import { t } from '../shared/i18n';
import {
  lazy,
  memo,
  startTransition,
  useCallback,
  useState,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type RefObject,
} from 'react';
import {
  Pin,
  PinOff,
  List,
  Grid3X3,
  Settings2,
  ArrowUp,
  ArrowDown,
  EyeOff,
  Clock,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  ChevronUp,
  CornerDownLeft,
} from 'lucide-react';
import type { Command } from '../shared/types';
import { MATCH_TARGETS, type CommandConfig } from '../shared/command-config';
import { formatShortcut } from '../shared/shortcut-display';
import type { LaunchInput, InputSource, SearchResponse } from '../shared/launch';
import { api, useApp, ToolIcon, errorText } from './common';
import { ActionMenu, useActionShortcut } from './ActionMenu';
import { nextGridIndex, trackLauncherPointer } from './launcher-navigation';

const emptyCommands: Command[] = [];
const batchSize = 64;
const CommandEditor = lazy(() =>
  import('./CommandManager').then((module) => ({ default: module.CommandEditor })),
);
type SearchModule = typeof import('../shared/search');
interface HighlightQuery {
  terms: ReturnType<SearchModule['prepareHighlightQuery']>;
  ranges: SearchModule['highlightRanges'];
}
interface SearchRequest {
  query: string;
  inputId?: string;
  from: InputSource;
}
interface CommandMenu {
  command: Command;
  x: number;
  y: number;
}
type SearchState =
  | { key: SearchRequest; value: SearchResponse; error?: never }
  | { key: SearchRequest; value: SearchResponse | null; error: string };

export function Launcher({
  query,
  setQuery,
  input,
  launchInput,
  source,
  capturing,
  composing,
}: {
  query: string;
  setQuery: (q: string) => void;
  input: RefObject<HTMLInputElement | null>;
  launchInput: LaunchInput | null;
  source: InputSource;
  capturing: boolean;
  composing: boolean;
}) {
  const { state, toast, navigate, dialog } = useApp();
  const [response, setResponse] = useState<SearchState | null>(null),
    [retry, setRetry] = useState(0),
    [selection, setSelection] = useState<{ key: SearchRequest; id: string } | null>(null),
    [expanded, setExpanded] = useState(false),
    [all, setAll] = useState(false);
  const [menu, setMenu] = useState<CommandMenu | null>(null),
    [editing, setEditing] = useState<Command | null>(null);
  const [iconState, setIconState] = useState<{ revision: number; values: Record<string, string> }>({
    revision: state.catalogRevision,
    values: {},
  });
  const icons = iconState.revision === state.catalogRevision ? iconState.values : {};
  const pendingIcons = useMemo(() => new Set<string>(), [state.catalogRevision]);
  const container = useRef<HTMLDivElement>(null),
    content = useRef<HTMLDivElement>(null),
    launching = useRef(false);
  const requestKey = useMemo(
    () => ({ query, inputId: launchInput?.id, from: source }),
    [query, launchInput?.id, source, retry],
  );
  const [highlighter, setHighlighter] = useState<SearchModule>();
  const hasQuery = !!query.trim() && !composing;
  useEffect(() => {
    if (!hasQuery || highlighter) return;
    void import('../shared/search').then(setHighlighter).catch((e) => toast(errorText(e), true));
  }, [hasQuery, highlighter, toast]);
  const highlight = useMemo(
    () =>
      highlighter && hasQuery
        ? { terms: highlighter.prepareHighlightQuery(query), ranges: highlighter.highlightRanges }
        : undefined,
    [highlighter, query, hasQuery],
  );
  const searching = Boolean(query.trim() || launchInput);
  const [catalogLimit, setCatalogLimit] = useState(batchSize);
  const showingCatalog = all && !searching;
  useEffect(() => {
    if (!showingCatalog) {
      setCatalogLimit(batchSize);
      return;
    }
    if (catalogLimit >= state.commands.length) return;
    startTransition(() => setCatalogLimit(catalogLimit + 6 * batchSize));
  }, [showingCatalog, catalogLimit, state.commands.length]);
  const current = !capturing && response?.key === requestKey ? response : null;
  const results = launchInput ? emptyCommands : (current?.value?.results ?? emptyCommands),
    matching = current?.value?.matches ?? emptyCommands;
  const layout = state.commandConfig.layout;
  const selected = selection?.key === requestKey ? selection.id : '';
  const setSelected = useCallback(
    (id: string) => {
      setSelection((current) =>
        current?.key === requestKey && current.id === id ? current : { key: requestKey, id },
      );
    },
    [requestKey],
  );
  useLayoutEffect(() => {
    container.current?.scrollTo({ top: 0 });
  }, [requestKey]);
  useEffect(() => {
    const pointer = trackLauncherPointer(window);
    const move = (event: MouseEvent) => {
      if (!pointer.moved(event) || !(event.target instanceof Element)) return;
      const command = event.target.closest<HTMLElement>('[data-command-id]');
      if (
        !command ||
        command.hasAttribute('aria-current') ||
        !container.current?.contains(command) ||
        document.activeElement?.hasAttribute('data-command-id')
      )
        return;
      setSelected(command.dataset.commandId!);
    };
    window.addEventListener('resize', pointer.resize);
    window.addEventListener('mousemove', move);
    return () => {
      window.removeEventListener('resize', pointer.resize);
      window.removeEventListener('mousemove', move);
    };
  }, [setSelected]);
  useEffect(() => {
    let valid = true;
    setResponse(null);
    if (capturing || composing) return;
    if (!launchInput) void api('clearInput').catch(() => {});
    if (!searching) return;
    const requestId = crypto.randomUUID();
    const unsubscribe = window.nexlet.onSearchProgress((event) => {
      if (valid && event.requestId === requestId)
        setResponse({ key: requestKey, value: event.response });
    });
    const timer = setTimeout(() => {
      void api('search', { ...requestKey, requestId })
        .then((value) => {
          if (valid && !value.cancelled) setResponse({ key: requestKey, value });
        })
        .catch((e) => {
          if (valid)
            setResponse((previous) => ({
              key: requestKey,
              value: previous?.key === requestKey ? previous.value : null,
              error: errorText(e),
            }));
        });
    }, 60);
    return () => {
      valid = false;
      clearTimeout(timer);
      unsubscribe();
    };
  }, [
    requestKey,
    capturing,
    composing,
    state.commands,
    state.recent,
    state.catalogLoading,
    state.searchPreferenceRevision,
  ]);
  const { indexed, appCount } = useMemo(() => {
    const indexed = new Map<string, Command>();
    let appCount = 0;
    for (const command of state.commands) {
      indexed.set(command.id, command);
      if (command.kind === 'app' || command.kind === 'shortcut') appCount++;
    }
    return { indexed, appCount };
  }, [state.commands]);
  const { pinned, recent } = useMemo(() => {
    const lookup = (ids: string[]) =>
      ids.map((id) => indexed.get(id)).filter((c): c is Command => !!c);
    const pinnedIds = new Set(state.pinned);
    return {
      pinned: lookup(state.pinned),
      recent: lookup([...new Set(state.recent)].filter((id) => !pinnedIds.has(id))),
    };
  }, [indexed, state.pinned, state.recent]);
  const recentVisible = useMemo(() => recent.slice(0, expanded ? 60 : 9), [recent, expanded]);
  const visible = useMemo(
    () =>
      searching ? [...results, ...matching] : all ? state.commands : [...pinned, ...recentVisible],
    [searching, results, matching, all, state.commands, pinned, recentVisible],
  );
  const activeIndex = Math.max(
    0,
    visible.findIndex((c) => c.id === selected),
  );
  const active = visible[activeIndex];
  const activeId = active?.id || '';
  const detail =
    layout === 'grid' && searching && activeId !== 'input:url'
      ? activeId === 'match:timestamp'
        ? active.name
        : active?.subtitle
      : '';
  const hasMatch = matching.some((command) => command.id !== 'match:clipboard');
  useActionShortcut(() => {
    if (active) setMenu({ command: active, x: innerWidth - 240, y: 90 });
  });
  useEffect(() => {
    if (activeId && activeId !== selected) setSelected(activeId);
  }, [activeId, selected, setSelected]);
  useEffect(() => {
    let valid = true;
    const ids = [
      ...new Set(
        visible
          .filter(
            (c) =>
              !c.icon &&
              icons[c.id] === undefined &&
              !pendingIcons.has(c.id) &&
              (c.kind === 'app' || c.kind === 'shortcut' || c.kind === 'system'),
          )
          .map((c) => c.id),
      ),
    ];
    if (!ids.length) return;
    const revision = state.catalogRevision;
    void (async () => {
      for (let offset = 0; valid && offset < ids.length; offset += batchSize) {
        const batch = ids.slice(offset, offset + batchSize);
        for (const id of batch) pendingIcons.add(id);
        try {
          const loaded = await api('catalogIcons', batch);
          setIconState((current) =>
            current.revision > revision
              ? current
              : {
                  revision,
                  values: {
                    ...(current.revision === revision ? current.values : {}),
                    ...Object.fromEntries(
                      loaded
                        .filter((c) => c.revision === revision)
                        .map((c) => [c.id, c.icon || '']),
                    ),
                  },
                },
          );
        } finally {
          for (const id of batch) pendingIcons.delete(id);
        }
      }
    })().catch((e) => {
      if (valid) toast(errorText(e), true);
    });
    return () => {
      valid = false;
    };
  }, [visible, state.catalogLoading, state.catalogRevision, pendingIcons, toast]);
  const launch = useCallback(
    async (command: Command) => {
      if (launching.current) return;
      launching.current = true;
      try {
        let result = await api('launch', {
          id: command.id,
          inputId: command.inputId,
          payload: command.payload,
          ...(!command.inputId && command.payload === undefined ? { mode: 'open' } : {}),
        });
        if (result.needsQuery) {
          const value = await dialog({
            title: t('搜索 ') + result.needsQuery,
            input: '',
            placeholder: t('输入搜索内容'),
            confirm: t('搜索'),
          });
          if (typeof value !== 'string' || !value.trim()) return;
          result = await api('launch', { id: command.id, query: value });
        }
        if (result.view) navigate(result.view, result.payload);
        else if (result.opened !== false) setQuery('');
      } catch (e) {
        toast(errorText(e), true);
      } finally {
        launching.current = false;
      }
    },
    [dialog, navigate, setQuery, toast],
  );
  const action = async (payload: CommandConfigInput) => {
    try {
      await api('commandConfig', payload);
    } catch (e) {
      toast(errorText(e), true);
    }
    setMenu(null);
  };
  const switchLayout = (value: CommandConfig['layout']) => {
    input.current?.focus({ preventScroll: true });
    if (layout !== value) void action({ action: 'layout', value });
  };
  const movePinned = (id: string, offset: number) => {
    const ids = [...state.pinned],
      index = ids.indexOf(id),
      target = index + offset;
    if (index < 0 || target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    void action({ action: 'reorder', ids, revision: state.commandConfig.revision });
  };
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        composing ||
        e.isComposing ||
        e.keyCode === 229 ||
        (e.target instanceof Element && e.target.closest('dialog[open]')) ||
        menu
      )
        return;
      if (
        e.target instanceof HTMLElement &&
        e.target.closest('button') &&
        !e.target.closest('[data-command-id]')
      )
        return;
      if (!visible.length) return;
      if (['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'].includes(e.key)) {
        if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
        if (
          layout === 'list' &&
          e.target === input.current &&
          query &&
          (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
        )
          return;
        e.preventDefault();
        input.current?.focus({ preventScroll: true });
        const forward = e.key === 'ArrowDown' || e.key === 'ArrowRight';
        if (layout === 'grid' && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
          const grid = container.current?.querySelector('.tool-grid'),
            columns = grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 1;
          const split = searching ? results.length : all ? visible.length : pinned.length;
          const target = nextGridIndex({
            index: activeIndex,
            columns,
            split,
            length: visible.length,
            forward,
          });
          setSelected(visible[target].id);
        } else
          setSelected(
            visible[Math.max(0, Math.min(visible.length - 1, activeIndex + (forward ? 1 : -1)))].id,
          );
      } else if (e.key === 'Enter') {
        if (e.target instanceof HTMLElement && e.target.closest('button')) {
          if (e.repeat) e.preventDefault();
          return;
        }
        e.preventDefault();
        if (!e.repeat) void launch(visible[activeIndex]);
      }
    };
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, [
    visible,
    activeIndex,
    layout,
    menu,
    launch,
    query,
    input,
    composing,
    searching,
    results.length,
    all,
    pinned.length,
    setSelected,
  ]);
  useEffect(() => {
    container.current
      ?.querySelector(`[data-command-id="${CSS.escape(activeId)}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [activeId, activeIndex, layout, all]);
  const pending = searching && !current;
  useEffect(() => {
    const viewport = container.current,
      list = content.current;
    if (!viewport || !list || pending) return;
    if (editing) {
      void api('window', { action: 'height', height: 600 });
      return;
    }
    const observer = new ResizeObserver(() => {
      const height = Math.max(
        270,
        Math.min(720, innerHeight - viewport.clientHeight + list.offsetHeight),
      );
      if (height !== innerHeight) void api('window', { action: 'height', height });
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [editing, pending]);
  useEffect(() => {
    const hide = () => setMenu(null);
    window.addEventListener('click', hide);
    return () => window.removeEventListener('click', hide);
  }, []);
  const renderButton = useCallback(
    (command: Command, selected: boolean, icon: string | undefined) => (
      <CommandButton
        key={command.id}
        command={command}
        icon={icon}
        selected={selected}
        highlight={highlight}
        layout={layout}
        shortcut={state.shortcutStatuses[command.id]?.effective}
        platform={state.platform}
        onLaunch={launch}
        onSelect={setSelected}
        onMenu={setMenu}
      />
    ),
    [highlight, layout, state.shortcutStatuses, state.platform, launch, setSelected],
  );
  const renderCommands = (commands: Command[]) => {
    const selectedIndex = commands.indexOf(active);
    const length = showingCatalog
      ? Math.min(commands.length, Math.max(catalogLimit, selectedIndex + 1))
      : commands.length;
    return (
      <div className={layout === 'list' ? 'tool-list' : 'tool-grid'}>
        {Array.from({ length: Math.ceil(length / batchSize) }, (_, index) => {
          const start = index * batchSize;
          const selected = selectedIndex - start;
          const batch = commands.slice(start, start + batchSize);
          return (
            <CommandBatch
              key={start}
              commands={batch}
              icons={batch.map((c) => icons[c.id])}
              selected={selected >= 0 && selected < batchSize ? selected : -1}
              renderButton={renderButton}
            />
          );
        })}
      </div>
    );
  };
  const menuId = menu ? MATCH_TARGETS[menu.command.id] || menu.command.id : '',
    menuCommand = indexed.get(menuId);
  return (
    <div className="launcher-panel">
      <div className="launcher-body" ref={container}>
        <div className="launcher-content" ref={content} aria-busy={pending}>
          {current?.error && (
            <div className="search-error" role="alert">
              <span>{current.error}</span>
              <button
                className="button"
                onClick={() => {
                  setRetry((value) => value + 1);
                  input.current?.focus();
                }}
              >
                {t('重试')}
              </button>
            </div>
          )}
          {searching ? (
            <>
              {!launchInput && (results.length > 0 || (!current?.error && !hasMatch)) && (
                <section>
                  <div className="section-label">
                    {t('搜索结果')}
                    {state.catalogLoading ? (
                      <small>{t('正在索引应用…')}</small>
                    ) : (
                      activeIndex < results.length &&
                      detail && (
                        <span className="match-detail" title={detail}>
                          {detail}
                        </span>
                      )
                    )}
                  </div>
                  {results.length ? (
                    renderCommands(results)
                  ) : (
                    <div className="no-match" role="status">
                      {current ? t('未找到匹配的应用、快捷方式或插件') : t('正在匹配…')}
                    </div>
                  )}
                </section>
              )}
              {(matching.length > 0 || (launchInput && !current?.error)) && (
                <section>
                  <div className="section-label">
                    {launchInput ? t('可处理此内容的功能') : t('匹配结果')}
                    {activeIndex >= results.length && detail && (
                      <span className="match-detail" title={detail}>
                        {detail}
                      </span>
                    )}
                  </div>
                  {matching.length ? (
                    renderCommands(matching)
                  ) : (
                    <div className="no-match" role="status">
                      {current ? t('未找到可处理此内容的功能') : t('正在匹配…')}
                    </div>
                  )}
                </section>
              )}
              {current?.value?.warning && (
                <div className="match-warning" role="status">
                  {current.value.warning}
                </div>
              )}
            </>
          ) : (
            <>
              <section>
                <div className="section-label">
                  {all ? t('全部工具') : t('已固定')}
                  <button
                    aria-label={all ? t('返回固定') : t('全部 >')}
                    onClick={() => {
                      input.current?.focus({ preventScroll: true });
                      container.current?.scrollTo({ top: 0 });
                      setSelected('');
                      setAll(!all);
                    }}
                  >
                    {all ? (
                      <>
                        <ChevronLeft size={14} />
                        {t('返回固定')}
                      </>
                    ) : (
                      <>
                        {t('全部')}
                        <ChevronRight size={14} />
                      </>
                    )}
                  </button>
                </div>
                {renderCommands(all ? state.commands : pinned)}
              </section>
              {!all && (
                <section>
                  <div className="section-label">
                    {t('最近使用')}
                    {recent.length > 9 && (
                      <button
                        aria-expanded={expanded}
                        onClick={() => {
                          input.current?.focus({ preventScroll: true });
                          setExpanded(!expanded);
                        }}
                      >
                        {expanded ? t('收起') : t('展开 ({{v0}})', { v0: recent.length })}
                        {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                      </button>
                    )}
                  </div>
                  {recent.length ? (
                    renderCommands(recentVisible)
                  ) : (
                    <div className="recent-empty">
                      {t('使用过且未固定的应用和工具会显示在这里')}
                    </div>
                  )}
                </section>
              )}
            </>
          )}
          {state.shortcutError && (
            <button className="shortcut-warning" onClick={() => navigate('settings')}>
              {state.shortcutError}
            </button>
          )}
        </div>
      </div>
      <footer className="launcher-footer">
        <span>
          {state.catalogLoading
            ? t('正在扫描快捷方式…')
            : t('{{v0}} 个应用与快捷方式', { v0: appCount, count: appCount })}
        </span>
        <div className="launcher-keys">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd>
            {t('选择')}
          </span>
          <span>
            <kbd>
              <CornerDownLeft size={12} aria-label="Enter" />
            </kbd>
            {t('打开')}
          </span>
          <span title={t('方向键选择 · Enter 打开 · 右键管理')}>
            <kbd>{state.platform === 'darwin' ? '⌘' : 'Ctrl'}</kbd>
            <kbd>K</kbd>
            {t('动作')}
          </span>
        </div>
        <div className="layout-switch">
          <button
            aria-label={t('网格展示')}
            title={t('网格展示')}
            aria-pressed={layout === 'grid'}
            onClick={() => switchLayout('grid')}
          >
            <Grid3X3 size={17} />
          </button>
          <button
            aria-label={t('列表展示')}
            title={t('列表展示')}
            aria-pressed={layout === 'list'}
            onClick={() => switchLayout('list')}
          >
            <List size={17} />
          </button>
        </div>
      </footer>
      {menu && (
        <ActionMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          <button
            onClick={() => {
              setMenu(null);
              void launch(menu.command);
            }}
          >
            <CornerDownLeft size={15} />
            {t('打开')}
          </button>
          {menuCommand && (
            <>
              <button onClick={() => void action({ action: 'pin', id: menuId })}>
                {state.pinned.includes(menuId) ? <PinOff size={15} /> : <Pin size={15} />}{' '}
                {state.pinned.includes(menuId) ? t('取消固定') : t('固定到首页')}
              </button>
              {state.pinned.includes(menuId) && (
                <>
                  <button
                    disabled={state.pinned.indexOf(menuId) === 0}
                    onClick={() => movePinned(menuId, -1)}
                  >
                    <ArrowUp size={15} />
                    {t('固定项前移')}
                  </button>
                  <button
                    disabled={state.pinned.indexOf(menuId) === state.pinned.length - 1}
                    onClick={() => movePinned(menuId, 1)}
                  >
                    <ArrowDown size={15} />
                    {t('固定项后移')}
                  </button>
                </>
              )}
              {state.recent.includes(menuId) && (
                <button onClick={() => void action({ action: 'removeRecent', id: menuId })}>
                  <Clock size={15} />
                  {t('从最近使用移除')}
                </button>
              )}
              <button
                onClick={() => {
                  startTransition(() => setEditing(menuCommand));
                  setMenu(null);
                }}
              >
                <Settings2 size={15} />
                {t('别名与快捷键')}
              </button>
              <button
                onClick={() =>
                  void action({ action: 'patch', id: menuId, patch: { disabled: true } })
                }
              >
                <EyeOff size={15} />
                {t('禁用此功能')}
              </button>
            </>
          )}
        </ActionMenu>
      )}
      {editing && (
        <CommandEditor
          key={editing.id}
          command={editing}
          onClose={() => {
            setEditing(null);
            input.current?.focus();
          }}
        />
      )}
    </div>
  );
}

const CommandBatch = memo(
  function CommandBatch({
    commands,
    icons,
    selected,
    renderButton,
  }: {
    commands: Command[];
    icons: (string | undefined)[];
    selected: number;
    renderButton: (
      command: Command,
      selected: boolean,
      icon: string | undefined,
    ) => React.ReactNode;
  }) {
    return commands.map((command, index) =>
      renderButton(command, index === selected, icons[index]),
    );
  },
  (previous, next) =>
    previous.renderButton === next.renderButton &&
    previous.selected === next.selected &&
    previous.commands.length === next.commands.length &&
    previous.commands.every(
      (command, index) =>
        command === next.commands[index] && previous.icons[index] === next.icons[index],
    ),
);

const CommandButton = memo(function CommandButton({
  command,
  icon,
  selected,
  highlight,
  layout,
  shortcut,
  platform,
  onLaunch,
  onSelect,
  onMenu,
}: {
  command: Command;
  icon?: string;
  selected: boolean;
  highlight?: HighlightQuery;
  layout: CommandConfig['layout'];
  shortcut?: string | null;
  platform: string;
  onLaunch: (command: Command) => void;
  onSelect: (id: string) => void;
  onMenu: (menu: CommandMenu) => void;
}) {
  return (
    <button
      aria-label={command.name}
      aria-current={selected || undefined}
      tabIndex={selected ? 0 : -1}
      data-command-id={command.id}
      className={`${layout === 'list' ? 'tool-row' : 'tool-tile'} ${selected ? 'selected' : ''}`}
      title={[command.name, command.subtitle].filter(Boolean).join('\n')}
      onClick={() => onLaunch(command)}
      onFocus={() => onSelect(command.id)}
      onContextMenu={(event) => {
        event.preventDefault();
        onSelect(command.id);
        onMenu({ command, x: event.clientX, y: event.clientY });
      }}
    >
      <ToolIcon command={icon && !command.icon ? { ...command, icon } : command} size={38} />
      <span className="command-label">
        <span className="command-name">
          {highlight ? <HighlightedName name={command.name} query={highlight} /> : command.name}
        </span>
        {layout === 'list' && command.subtitle && <small>{command.subtitle}</small>}
      </span>
      {layout === 'list' && shortcut && <kbd>{formatShortcut(shortcut, platform)}</kbd>}
    </button>
  );
});

const HighlightedName = memo(function HighlightedName({
  name,
  query,
}: {
  name: string;
  query: HighlightQuery;
}) {
  const ranges = query.ranges(name, query.terms);
  let offset = 0;
  return (
    <>
      {ranges.map(([start, end]) => {
        const prefix = name.slice(offset, start);
        offset = end;
        return (
          <span key={start}>
            {prefix}
            <mark>{name.slice(start, end)}</mark>
          </span>
        );
      })}
      {name.slice(offset)}
    </>
  );
});
