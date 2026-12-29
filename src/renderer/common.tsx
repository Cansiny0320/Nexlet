import { t } from '../shared/i18n';
import {
  createContext,
  useContext,
  useState,
  useRef,
  useLayoutEffect,
  useId,
  type Ref,
  type ReactNode,
} from 'react';
import {
  ClipboardList,
  Calculator,
  Blocks,
  Globe,
  Braces,
  Clock3,
  Binary,
  Fingerprint,
  Settings,
  AppWindow,
  FileSymlink,
  Search,
  FileSearch,
  LockKeyhole,
  Moon,
  Snowflake,
  RotateCw,
  Power,
  LogOut,
  Monitor,
  SlidersHorizontal,
  TextQuote,
  Layers,
} from 'lucide-react';
import type { AppState, Command } from '../shared/types';
import { builtInArtwork } from './tool-artwork';
import { MATCH_TARGETS } from '../shared/command-config';
import { systemSettingIcons } from './system-setting-icons';
import { systemActionIcons } from './system-action-icons';

export const api: import('../shared/host-rpc').HostCall = (action, ...args) =>
  window.nexlet.call(action, ...args);
export const errorText = (error: unknown) =>
  error instanceof Error
    ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '')
    : String(error);
export interface DialogSpec {
  title: string;
  message?: string;
  input?: string;
  placeholder?: string;
  confirm?: string;
  danger?: boolean;
}
export interface AppContextValue {
  detach: () => Promise<void>;
  canDetach: boolean;
  state: AppState;
  refresh: () => Promise<void>;
  toast: (message: string, error?: boolean) => void;
  dialog: (spec: DialogSpec) => Promise<string | boolean | null>;
  navigate: (view: string, payload?: string) => void;
}
export const AppContext = createContext<AppContextValue | null>(null);
export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('App context missing');
  return ctx;
}
const icons: Record<string, typeof ClipboardList> = {
  clipboard: ClipboardList,
  snippets: TextQuote,
  snippet: TextQuote,
  workspaces: Layers,
  workspace: Layers,
  scratchpad: Calculator,
  plugins: Blocks,
  web: Globe,
  json: Braces,
  filesearch: FileSearch,
  timestamp: Clock3,
  encoding: Binary,
  uuid: Fingerprint,
  settings: Settings,
  plugin: Blocks,
  app: AppWindow,
  shortcut: FileSymlink,
  match: Search,
};
const systemIcons: Record<string, typeof Settings> = {
  lock: LockKeyhole,
  sleep: Moon,
  hibernate: Snowflake,
  restart: RotateCw,
  shutdown: Power,
  logout: LogOut,
  desktop: Monitor,
};
export function ToolIcon({ command, size = 32 }: { command: Command; size?: number }) {
  const setting =
    command.kind === 'system' && command.id.startsWith('system:settings:')
      ? systemSettingIcons[command.id.slice('system:settings:'.length)]
      : undefined;
  const action =
    command.kind === 'system' && command.id.startsWith('system:action:')
      ? systemActionIcons[command.id.slice('system:action:'.length)]
      : undefined;
  const systemArtwork = setting || action;
  if (systemArtwork)
    return (
      <img
        className="tool-image"
        src={systemArtwork}
        width={size}
        height={size}
        alt=""
        draggable={false}
      />
    );
  if (command.icon?.startsWith('data:image/'))
    return (
      <img
        className="tool-image"
        src={command.icon}
        width={size}
        height={size}
        alt=""
        draggable={false}
      />
    );
  const artwork = builtInArtwork[MATCH_TARGETS[command.id] || command.id];
  if (artwork)
    return (
      <img
        className="tool-image"
        src={artwork}
        width={size}
        height={size}
        alt=""
        draggable={false}
      />
    );
  if (command.kind === 'app')
    return (
      <span
        className="tool-icon app-placeholder"
        aria-hidden="true"
        style={{ backgroundColor: command.color || '#648fe5', width: size, height: size }}
      />
    );
  const key = command.id.startsWith('tool:') ? command.id.slice(5) : command.kind;
  const builtIn = command.kind === 'tool';
  const Icon =
    command.kind === 'system'
      ? command.id.startsWith('system:action:')
        ? systemIcons[command.id.slice(14)] || SlidersHorizontal
        : Settings
      : icons[key] || AppWindow;
  return (
    <span
      className={builtIn ? 'tool-icon builtin-icon' : 'tool-icon'}
      aria-hidden="true"
      style={{ backgroundColor: command.color || '#648fe5', width: size, height: size }}
    >
      <Icon size={size * (builtIn ? 0.64 : 0.72)} strokeWidth={builtIn ? 2.25 : 1.9} />
    </span>
  );
}
export function IconButton({
  ref,
  title,
  children,
  onClick,
  disabled = false,
  active,
  className = '',
}: {
  ref?: Ref<HTMLButtonElement>;
  title: string;
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  active?: boolean;
  className?: string;
}) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={title}
      aria-pressed={active}
      title={title}
      disabled={disabled}
      className={`icon-button ${active ? 'active' : ''} ${className}`}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
export function Empty({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <div className="empty-state">
      {icon}
      <p>{children}</p>
    </div>
  );
}
export function ModalBackdrop({
  title,
  descriptionId,
  children,
  onCancel,
}: {
  title: string;
  descriptionId?: string;
  children: ReactNode;
  onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    element.querySelector<HTMLElement>('input, textarea, button')?.focus({ preventScroll: true });
    return () => element.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="modal-backdrop"
      aria-label={title}
      aria-describedby={descriptionId}
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onCancel();
      }}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {children}
    </dialog>
  );
}
export function Modal({
  spec,
  onResolve,
}: {
  spec: DialogSpec;
  onResolve: (result: string | boolean | null) => void;
}) {
  const [value, setValue] = useState(spec.input ?? '');
  const input = useRef<HTMLInputElement>(null);
  const descriptionId = useId();
  useLayoutEffect(() => {
    input.current?.select();
  }, []);
  return (
    <ModalBackdrop
      title={spec.title}
      descriptionId={spec.message ? descriptionId : undefined}
      onCancel={() => onResolve(null)}
    >
      <form
        className="modal"
        onSubmit={(e) => {
          e.preventDefault();
          onResolve(spec.input !== undefined ? value : true);
        }}
      >
        <h2>{spec.title}</h2>
        {spec.message && <p id={descriptionId}>{spec.message}</p>}
        {spec.input !== undefined && (
          <input
            ref={input}
            value={value}
            placeholder={spec.placeholder}
            onChange={(e) => setValue(e.target.value)}
            aria-label={spec.title}
          />
        )}
        <div className="modal-actions">
          <button type="button" className="button quiet" onClick={() => onResolve(null)}>
            {t('取消')}
          </button>
          <button type="submit" className={`button ${spec.danger ? 'danger' : 'primary'}`}>
            {spec.confirm || t('确定')}
          </button>
        </div>
      </form>
    </ModalBackdrop>
  );
}
export function PanelHeader({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className="panel-heading">
      <div>
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {children}
    </div>
  );
}
export function relativeTime(time: number) {
  const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000));
  return seconds < 60
    ? t('刚刚')
    : seconds < 3600
      ? t('{{v0}} 分钟前', { v0: Math.floor(seconds / 60), count: Math.floor(seconds / 60) })
      : seconds < 86400
        ? t('{{v0}} 小时前', { v0: Math.floor(seconds / 3600), count: Math.floor(seconds / 3600) })
        : t('{{v0}} 天前', { v0: Math.floor(seconds / 86400), count: Math.floor(seconds / 86400) });
}
