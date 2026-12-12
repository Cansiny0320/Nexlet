import type { AppState, Command } from '../shared/types';

function sameStrings(a: string[], b: string[]) {
  return a === b || (a.length === b.length && a.every((value, index) => value === b[index]));
}

function sameCommand(a: Command, b: Command) {
  return (
    a === b ||
    (a.id === b.id &&
      a.kind === b.kind &&
      a.name === b.name &&
      a.subtitle === b.subtitle &&
      a.icon === b.icon &&
      a.color === b.color &&
      a.path === b.path &&
      a.pluginId === b.pluginId &&
      a.feature === b.feature &&
      a.payload === b.payload &&
      a.inputId === b.inputId &&
      sameStrings(a.keywords, b.keywords) &&
      (a.matches === b.matches || JSON.stringify(a.matches) === JSON.stringify(b.matches)))
  );
}

function retainCommands(previous: Command[], next: Command[]) {
  if (previous === next) return previous;
  let kept = 0;
  const values = next.map((command, i) => {
    if (i >= previous.length || !sameCommand(previous[i], command)) return command;
    kept++;
    return previous[i];
  });
  if (kept === previous.length && kept === next.length) return previous;
  return kept ? values : next;
}

/** IPC clones arrays. Keep search inputs stable across unrelated state changes. */
export function retainSearchInputs(current: AppState | null, next: AppState): AppState {
  if (!current) return next;
  if (current.catalogRevision > next.catalogRevision) return current;
  const same = <T>(previous: T, value: T) =>
    previous === value || JSON.stringify(previous) === JSON.stringify(value) ? previous : value;
  return {
    ...next,
    commands: retainCommands(current.commands, next.commands),
    commandCatalog: retainCommands(current.commandCatalog, next.commandCatalog),
    shortcutStatuses: same(current.shortcutStatuses, next.shortcutStatuses),
    commandConfig: same(current.commandConfig, next.commandConfig),
    pinned: sameStrings(current.pinned, next.pinned) ? current.pinned : next.pinned,
    recent: sameStrings(current.recent, next.recent) ? current.recent : next.recent,
  };
}
