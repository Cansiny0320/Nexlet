import { it, expect } from 'vite-plus/test';
import { CLIP_PAGE_SIZE, type ClipSummary } from '../src/shared/clipboard';
import { ClipboardPages } from '../src/renderer/clipboard-pages';

const item = (id: string): ClipSummary => ({
  id,
  text: id,
  textLength: id.length,
  kind: 'text',
  createdAt: 0,
  favorite: false,
});

it('keeps nearby summaries and selected rows while dropping distant thumbnails', () => {
  const pages = new ClipboardPages();
  const selected = new Set(['chosen']);
  let items = new Map<string, ClipSummary>();
  pages.show(0, 15);
  items = pages.add(0, [item('chosen'), item('first')], items, selected)!;
  for (let i = 1; i <= 100; i++) {
    const offset = i * CLIP_PAGE_SIZE;
    pages.show(offset, offset + 15);
    items = pages.add(offset, [item(String(i))], items, selected)!;
    expect(items.size).toBeLessThanOrEqual(5);
  }
  expect(pages.has(0)).toBe(false);
  expect(pages.has(99 * CLIP_PAGE_SIZE)).toBe(true);
  expect(items.has('chosen')).toBe(true);
  expect(items.has('first')).toBe(false);
  expect(pages.add(0, [item('obsolete')], items, selected)).toBeUndefined();
  pages.show(0, 15);
  items = pages.add(0, [{ ...item('chosen'), favorite: true }], items, selected)!;
  expect(items.get('chosen')?.favorite).toBe(true);
  expect(items.has('100')).toBe(false);
  pages.clear();
  expect(pages.has(0)).toBe(false);
});

it('retains the entire requested range, including partial and non-adjacent incoming pages', () => {
  const pages = new ClipboardPages();
  const end = CLIP_PAGE_SIZE * 7;
  pages.show(1, end + 1);
  let items = new Map<string, ClipSummary>();
  for (let offset = end; offset >= 0; offset -= CLIP_PAGE_SIZE) {
    items = pages.add(offset, [item(String(offset))], items, new Set())!;
  }
  expect(items.size).toBe(8);
  expect(pages.has(0)).toBe(true);
  expect(pages.has(end)).toBe(true);
});

it('restores selected summaries even when their page arrives after scrolling away', () => {
  const pages = new ClipboardPages();
  const selected = new Set(['chosen']);
  const offset = 14 * CLIP_PAGE_SIZE;
  pages.show(offset, offset + 10);
  const visible = pages.add(offset, [item('visible')], new Map(), selected)!;
  const restored = pages.add(0, [item('chosen'), item('unselected')], visible, selected)!;
  expect([...restored.keys()].sort()).toEqual(['chosen', 'visible']);
  expect(pages.has(0)).toBe(false);
  expect(pages.has(offset)).toBe(true);
  expect(pages.add(0, [item('chosen')], restored, new Set())).toBeUndefined();
});
