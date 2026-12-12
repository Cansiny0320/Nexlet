import { currentLocale, t } from '../shared/i18n';
import { useAppLanguage } from './LanguageProvider';
import { Textarea } from './components/ui/textarea';
import { Input } from './components/ui/input';
import { ShortcutInput } from './components/shortcut-input';
import { formatShortcut } from '../shared/shortcut-display';
import { Button } from './components/ui/button';
import { Switch } from './components/ui/switch';
import {
  memo,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Plus, FolderOpen, Trash2, SlidersHorizontal, Search, X } from 'lucide-react';
import type { Command, AppState } from '../shared/types';
import type { LocalEntry } from '../shared/command-config';
import { api, useApp, errorText, ToolIcon, ModalBackdrop } from './common';
import { SettingsIconButton as IconButton } from './components/settings-icon-button';

export function CommandEditor({ command, onClose }: { command: Command; onClose: () => void }) {
  const { state, toast } = useApp(),
    pref = state.commandConfig.commands[command.id];
  const [aliases, setAliases] = useState((pref?.aliases || []).join('\n')),
    [shortcut, setShortcut] = useState(pref?.shortcut || ''),
    [captureSelection, setCaptureSelection] = useState(pref?.captureSelection || false),
    [disabled, setDisabled] = useState(pref?.disabled || false),
    [recording, setRecording] = useState(false),
    [saveError, setSaveError] = useState(''),
    [saving, setSaving] = useState(false);
  useEffect(() => {
    void api('window', { action: 'busy', value: true });
    return () => {
      void api('window', { action: 'busy', value: false });
    };
  }, []);
  const status = state.shortcutStatuses[command.id];
  const title = `${command.name} ${t('· 功能设置')}`;
  const save = async () => {
    if (saving) return;
    setSaveError('');
    setSaving(true);
    try {
      await api('commandConfig', {
        action: 'patch',
        id: command.id,
        patch: {
          aliases: aliases
            .split(/[\n,，]/)
            .map((v) => v.trim())
            .filter(Boolean),
          shortcut,
          disabled,
          captureSelection,
        },
      });
      toast(t('功能设置已保存'));
      onClose();
    } catch (e) {
      setSaveError(errorText(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <ModalBackdrop
      title={title}
      onCancel={() => {
        if (!saving) onClose();
      }}
    >
      <form
        className="modal command-editor"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="command-editor-fields">
          <h2>{title}</h2>
          <label>
            {t('功能别名')}
            <Textarea
              aria-label={t('功能别名')}
              value={aliases}
              placeholder={t('每行一个别名，也可用逗号分隔')}
              onChange={(e) => setAliases(e.target.value)}
            />
          </label>
          <label>
            {t('功能快捷键')}
            <ShortcutInput
              platform={state.platform}
              aria-label={t('功能快捷键')}
              value={shortcut}
              recording={recording}
              onRecordingEnd={() => setRecording(false)}
              placeholder={t('例如 Control+Alt+J').replace(
                'Control+Alt+J',
                formatShortcut('Control+Alt+J', state.platform),
              )}
              onValueChange={setShortcut}
            />
          </label>
          <div className="tool-buttons">
            <Button type="button" variant="outline" onClick={() => setRecording(!recording)}>
              {recording ? t('取消录制') : t('录制快捷键')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setShortcut('');
                setRecording(false);
              }}
            >
              {t('清除快捷键')}
            </Button>
          </div>
          {status?.desired && (
            <p>
              {t('已保存：')}
              {formatShortcut(status.desired, state.platform)} ·{' '}
              {status.effective
                ? t('已生效：{{v0}}', { v0: formatShortcut(status.effective, state.platform) })
                : status.inactive || status.error || t('未生效')}
            </p>
          )}
          <label className="command-disabled">
            <Switch
              aria-label={t('快捷键启动时带入选中内容')}
              checked={captureSelection}
              onCheckedChange={setCaptureSelection}
            />
            {t('快捷键启动时带入选中内容')}
          </label>
          <label className="command-disabled">
            <Switch aria-label={t('禁用此功能')} checked={disabled} onCheckedChange={setDisabled} />
            {t('禁用此功能')}
          </label>
        </div>
        {saveError && (
          <p className="form-error" role="alert">
            {saveError}
          </p>
        )}
        <div className="modal-actions">
          <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>
            {t('取消')}
          </Button>
          <Button type="submit" disabled={saving}>
            {t('保存功能设置')}
          </Button>
        </div>
      </form>
    </ModalBackdrop>
  );
}

export function CommandManager() {
  const { state, toast, dialog } = useApp();
  const [editing, setEditing] = useState<Command | null>(null),
    [local, setLocal] = useState<Partial<LocalEntry> | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (local || !returnTo.current) return;
    const button = returnTo.current.isConnected ? returnTo.current : addButton.current;
    button?.focus();
    returnTo.current = null;
  }, [local]);
  const saveLocal = async () => {
    try {
      await api('commandConfig', {
        action: 'localSave',
        id: local?.id,
        name: local?.name ?? '',
        path: local?.path ?? '',
      });
      setLocal(null);
      toast(t('本地启动项已保存'));
    } catch (e) {
      toast(errorText(e), true);
    }
  };
  return (
    <>
      <CommandFilter
        catalog={state.commandCatalog}
        config={state.commandConfig}
        shortcuts={state.shortcutStatuses}
        platform={state.platform}
        onEdit={setEditing}
      />
      <div className="settings-section-title">
        <FolderOpen size={17} />
        {t('本地启动项')}
      </div>
      <div className="simple-list">
        {state.commandConfig.localEntries.map((entry) => (
          <div className="web-item" key={entry.id}>
            <FolderOpen size={22} />
            <button
              className="web-link"
              onClick={(event) => {
                returnTo.current = event.currentTarget;
                setLocal(entry);
              }}
            >
              <strong>{entry.name}</strong>
              <span>{entry.path}</span>
            </button>
            <IconButton
              title={t('删除本地项 ') + entry.name}
              onClick={async () => {
                if (
                  await dialog({
                    title: t('删除本地启动项？'),
                    message: entry.name,
                    confirm: t('删除'),
                    danger: true,
                  })
                )
                  void api('commandConfig', { action: 'localRemove', id: entry.id }).catch((e) =>
                    toast(errorText(e), true),
                  );
              }}
            >
              <Trash2 size={16} />
            </IconButton>
          </div>
        ))}
      </div>
      {local ? (
        <form
          className="local-entry-form"
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
              event.preventDefault();
              setLocal(null);
            }
          }}
          onSubmit={(e) => {
            e.preventDefault();
            void saveLocal();
          }}
        >
          <Input
            autoFocus
            aria-label={t('本地项名称')}
            maxLength={60}
            value={local.name || ''}
            placeholder={t('名称')}
            onChange={(e) => setLocal({ ...local, name: e.target.value })}
          />
          <Input
            aria-label={t('本地项路径')}
            value={local.path || ''}
            placeholder={t('文件或目录的绝对路径')}
            onChange={(e) => setLocal({ ...local, path: e.target.value })}
          />
          <div className="tool-buttons">
            {[false, true].map((directory) => (
              <Button
                type="button"
                variant="outline"
                key={String(directory)}
                onClick={async () => {
                  try {
                    const target = await api('localPick', { directory });
                    if (target)
                      setLocal({
                        ...local,
                        path: target,
                        name: local.name || target.split(/[\\/]/).pop(),
                      });
                  } catch (e) {
                    toast(errorText(e), true);
                  }
                }}
              >
                {directory ? t('选择目录') : t('选择文件')}
              </Button>
            ))}
            <Button type="submit">{t('保存本地项')}</Button>
            <Button type="button" variant="ghost" onClick={() => setLocal(null)}>
              {t('取消')}
            </Button>
          </div>
        </form>
      ) : (
        <Button
          ref={addButton}
          variant="outline"
          onClick={() => {
            returnTo.current = addButton.current;
            setLocal({});
          }}
        >
          <Plus size={16} />
          {t('添加本地启动项')}
        </Button>
      )}
      {editing && (
        <CommandEditor key={editing.id} command={editing} onClose={() => setEditing(null)} />
      )}
    </>
  );
}

const CommandFilter = memo(function CommandFilter({
  catalog,
  config,
  shortcuts,
  platform,
  onEdit,
}: {
  catalog: Command[];
  config: AppState['commandConfig'];
  shortcuts: AppState['shortcutStatuses'];
  platform: string;
  onEdit: (command: Command) => void;
}) {
  useAppLanguage();
  const locale = currentLocale();
  const [query, setQuery] = useState('');
  const [focusIndex, setFocusIndex] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const filter = useDeferredValue<string | null>(query, null);
  const { known, entries } = useMemo(() => {
    const known = new Set(catalog.map((command) => command.id));
    const missing: Command[] = Object.keys(config.commands)
      .filter((id) => !known.has(id))
      .map((id) => ({
        id,
        name: id,
        subtitle: t('功能暂不可用，配置已保留'),
        kind: 'tool',
        keywords: config.commands[id].aliases || [],
      }));
    const entries = catalog.concat(missing).map((command) => ({
      command,
      search: [command.name, command.subtitle, ...command.keywords].join('\n').toLowerCase(),
    }));
    return { known, entries };
  }, [catalog, config.commands, locale]);
  const filtered = useMemo(() => {
    const words = filter?.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return words?.length
      ? entries.filter(({ search }) => words.every((word) => search.includes(word)))
      : entries;
  }, [filter, entries]);
  const visible = filtered.slice(0, filter === null ? 16 : 200);
  useLayoutEffect(() => {
    list.current!.scrollTop = 0;
    setFocusIndex(0);
  }, [filter]);
  const clear = () => {
    setQuery('');
    field.current?.focus();
  };
  const move = (event: React.KeyboardEvent) => {
    if (
      event.nativeEvent.isComposing ||
      event.keyCode === 229 ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey
    )
      return;
    const target = event.target as HTMLElement;
    if (event.key === 'Escape' && query) {
      event.preventDefault();
      clear();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const next =
        target === field.current
          ? event.key === 'ArrowDown'
            ? list.current?.firstElementChild
            : null
          : event.key === 'ArrowDown'
            ? target.nextElementSibling
            : target.previousElementSibling || field.current;
      if (next instanceof HTMLButtonElement || next instanceof HTMLInputElement) {
        event.preventDefault();
        next.focus();
      }
    }
  };
  return (
    <>
      <div className="settings-section-title">
        <SlidersHorizontal size={17} />
        {t('功能管理')}
      </div>
      <div className="command-filter-wrap">
        <Search size={15} aria-hidden="true" />
        <Input
          ref={field}
          className="command-filter pl-8 pr-9"
          aria-label={t('筛选功能')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={move}
          placeholder={t('搜索功能名称或别名')}
        />
        {query && (
          <IconButton title={t('清除搜索')} onClick={clear}>
            <X size={15} />
          </IconButton>
        )}
      </div>
      <div
        className="command-management-list"
        inert={filter !== null && filter !== query}
        ref={list}
        onKeyDown={move}
        role="group"
        aria-label={t('功能管理')}
      >
        {!filtered.length && (
          <p className="no-match" role="status">
            {t('没有匹配的功能')}
          </p>
        )}
        {visible.map(({ command }, index) => {
          const pref = config.commands[command.id],
            status = shortcuts[command.id];
          const label = !known.has(command.id) ? t('不可用') : pref?.disabled ? t('已禁用') : '';
          const shortcut = status?.desired
            ? status.effective
              ? formatShortcut(status.effective, platform)
              : status.inactive || status.error || t('未生效')
            : '';
          return (
            <CommandRow
              key={command.id}
              command={command}
              subtitle={pref?.aliases?.join(' · ') || command.subtitle}
              label={label}
              shortcut={shortcut}
              tabStop={index === Math.min(focusIndex, visible.length - 1)}
              index={index}
              focus={setFocusIndex}
              onEdit={onEdit}
            />
          );
        })}
      </div>
      {filtered.length > 200 && (
        <p className="setting-description" role="status">
          {t('显示前 200 项，共 {{v0}} 项；输入名称可继续筛选。', { v0: filtered.length })}
        </p>
      )}
    </>
  );
});

const CommandRow = memo(function CommandRow({
  command,
  subtitle,
  label,
  shortcut,
  tabStop,
  index,
  focus,
  onEdit,
}: {
  command: Command;
  subtitle: string;
  label: string;
  shortcut: string;
  tabStop: boolean;
  index: number;
  focus: (index: number) => void;
  onEdit: (command: Command) => void;
}) {
  return (
    <button
      className="command-management-row"
      tabIndex={tabStop ? 0 : -1}
      onFocus={() => focus(index)}
      onClick={() => onEdit(command)}
    >
      <ToolIcon command={command} size={26} />
      <span>
        <strong title={command.name}>{command.name}</strong>
        <small title={subtitle}>{subtitle}</small>
      </span>
      {(label || shortcut) && (
        <span className="command-state">
          {label}
          {shortcut && <small title={shortcut}>{shortcut}</small>}
        </span>
      )}
    </button>
  );
});
