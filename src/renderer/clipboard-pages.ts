import { CLIP_PAGE_SIZE, type ClipSummary } from '../shared/clipboard';

const margin = 2 * CLIP_PAGE_SIZE;

export class ClipboardPages {
  private pages = new Map<number, ClipSummary[]>();
  private start = 0;
  private end = 0;

  show(start: number, end: number) {
    this.start = start - margin;
    this.end = end + margin;
  }
  private nearby(offset: number) {
    return offset < this.end && offset + CLIP_PAGE_SIZE > this.start;
  }
  has(offset: number) {
    return this.pages.has(offset);
  }
  clear() {
    this.pages.clear();
  }
  add(
    offset: number,
    page: ClipSummary[],
    previous: ReadonlyMap<string, ClipSummary>,
    selected: ReadonlySet<string>,
  ) {
    const nearby = this.nearby(offset);
    if (nearby) this.pages.set(offset, page);
    else if (!page.some((item) => selected.has(item.id))) return;
    const items = new Map<string, ClipSummary>();
    for (const [start, rows] of this.pages) {
      if (!this.nearby(start)) this.pages.delete(start);
      else for (const item of rows) items.set(item.id, item);
    }
    for (const id of selected) {
      const item = previous.get(id);
      if (item && !items.has(id)) items.set(id, item);
    }
    if (!nearby) for (const item of page) if (selected.has(item.id)) items.set(item.id, item);
    return items;
  }
}
