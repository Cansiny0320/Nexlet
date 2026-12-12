import { useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { t } from '../../shared/i18n';
import { formatShortcut, parseShortcutInput } from '../../shared/shortcut-display';
import { recordedShortcutKey } from '../../shared/shortcut-recording';
import { Input } from './ui/input';

type Props = Omit<
  ComponentProps<typeof Input>,
  'value' | 'onChange' | 'onKeyDown' | 'readOnly' | 'ref'
> & {
  value: string;
  platform: string;
  onValueChange: (value: string) => void;
} & (
    | { recording: boolean; onRecordingEnd: () => void }
    | { recording?: never; onRecordingEnd?: never }
  );

export function ShortcutInput({
  value,
  platform,
  onValueChange,
  onBlur,
  recording,
  onRecordingEnd,
  ...props
}: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<{ raw: string; display: string } | null>(null);
  useLayoutEffect(() => {
    if (recording) input.current?.focus();
  }, [recording]);
  return (
    <Input
      {...props}
      ref={input}
      readOnly={recording}
      value={
        recording
          ? t('按下组合键…')
          : draft?.raw === value
            ? draft.display
            : formatShortcut(value, platform)
      }
      onKeyDown={(event) => {
        if (!recording) return;
        event.preventDefault();
        event.stopPropagation();
        if (
          event.nativeEvent.isComposing ||
          event.keyCode === 229 ||
          event.repeat ||
          ['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)
        )
          return;
        if (event.key !== 'Escape') {
          const keys = [
            event.metaKey ? (platform === 'darwin' ? 'Command' : 'Super') : null,
            event.ctrlKey ? 'Control' : null,
            event.altKey ? 'Alt' : null,
            event.shiftKey ? 'Shift' : null,
            recordedShortcutKey(event, platform),
          ];
          onValueChange(keys.filter(Boolean).join('+'));
        }
        onRecordingEnd();
      }}
      onChange={(event) => {
        const display = event.target.value,
          raw = parseShortcutInput(display);
        setDraft({ raw, display });
        onValueChange(raw);
      }}
      onBlur={(event) => {
        setDraft(null);
        onBlur?.(event);
      }}
    />
  );
}
