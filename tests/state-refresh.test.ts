import { expect, it } from 'vite-plus/test';
import { retainSearchInputs } from '../src/renderer/state-refresh';
import type { AppState } from '../src/shared/types';

const state = {
  catalogRevision: 1,
  commands: [{ id: 'a', name: 'App', keywords: ['find'], matches: [{ type: 'text' }] }],
  commandCatalog: [],
  shortcutStatuses: {},
  commandConfig: { commands: {}, revision: 0, localEntries: [], layout: 'grid' },
  recent: ['a'],
  pinned: ['b'],
  update: { phase: 'idle' },
} as unknown as AppState;
it('无关状态保持搜索输入引用，命令内容和最近使用顺序变化使输入失效', () => {
  const next = { ...structuredClone(state), update: { ...state.update, percent: 50 } };
  expect(retainSearchInputs(state, next).commands).toBe(state.commands);
  expect(retainSearchInputs(state, next).recent).toBe(state.recent);
  expect(retainSearchInputs(state, next).pinned).toBe(state.pinned);
  next.commands[0].keywords = ['new alias'];
  expect(retainSearchInputs(state, next).commands).toBe(next.commands);
  next.recent = ['b', 'a'];
  next.pinned = ['a'];
  expect(retainSearchInputs(state, next).pinned).toBe(next.pinned);
  expect(retainSearchInputs(state, next).recent).toBe(next.recent);
  expect(retainSearchInputs(state, { ...next, catalogRevision: 0 })).toBe(state);
});

it('reuses unaffected commands, including disabled entries, when an icon or nested rule changes', () => {
  const first = structuredClone(state);
  first.commands.push({
    id: 'b',
    kind: 'app',
    name: 'Next',
    subtitle: '',
    keywords: [],
    matches: [{ type: 'files', extensions: ['txt'] }],
  });
  first.commandCatalog = [
    ...first.commands,
    { id: 'c', kind: 'tool', name: 'Hidden', subtitle: '', keywords: ['alias'] },
  ];
  first.shortcutStatuses.b = { desired: 'Alt+B', effective: 'Alt+B' };
  const second = structuredClone(first);
  second.commands[0].icon = 'data:image/png;base64,test';
  second.commandCatalog[2].keywords = ['changed'];
  const next = retainSearchInputs(first, second);
  expect(next.commands[0]).toBe(second.commands[0]);
  expect(next.commands[1]).toBe(first.commands[1]);
  expect(next.commandCatalog[1]).toBe(first.commandCatalog[1]);
  expect(next.commandCatalog[2]).toBe(second.commandCatalog[2]);
  expect(next.shortcutStatuses).toBe(first.shortcutStatuses);
  expect(next.commandConfig).toBe(first.commandConfig);
  const third = structuredClone(second);
  third.commands[1].matches = [{ type: 'files', extensions: ['png'] }];
  third.shortcutStatuses.b.effective = null;
  third.commandConfig.commands.b = { disabled: true };
  const updated = retainSearchInputs(next, third);
  expect(updated.commands[1]).toBe(third.commands[1]);
  expect(updated.shortcutStatuses).toBe(third.shortcutStatuses);
  expect(updated.commandConfig).toBe(third.commandConfig);
});

it('preserves additions, removals, reordering and the difference between present and missing fields', () => {
  const first = structuredClone(state);
  first.commands.push({
    id: 'b',
    kind: 'app',
    name: 'Next',
    subtitle: '',
    keywords: [],
    path: '/app',
  });
  const second = structuredClone(first);
  delete second.commands[1].path;
  expect(retainSearchInputs(first, second).commands).toEqual(second.commands);
  second.commands.reverse();
  expect(retainSearchInputs(first, second).commands).toEqual(second.commands);
  second.commands.splice(0, 1);
  expect(retainSearchInputs(first, second).commands).toEqual(second.commands);
  expect(retainSearchInputs(second, first).commands).toEqual(first.commands);
});
