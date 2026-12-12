export function trackLauncherPointer(viewport: Pick<Window, 'innerHeight' | 'innerWidth'>) {
  let width = viewport.innerWidth,
    height = viewport.innerHeight;
  let x: number | undefined, y: number | undefined;
  return {
    resize() {
      width = viewport.innerWidth;
      height = viewport.innerHeight;
    },
    moved(event: Pick<MouseEvent, 'screenX' | 'screenY' | 'movementX' | 'movementY'>) {
      // Windows can report a move before resize, then zero deltas on the next real move.
      const changed =
        x === undefined
          ? !!(event.movementX || event.movementY)
          : x !== event.screenX || y !== event.screenY;
      x = event.screenX;
      y = event.screenY;
      return changed && height === viewport.innerHeight && width === viewport.innerWidth;
    },
  };
}

export function nextGridIndex({
  index,
  columns,
  split,
  length,
  forward,
}: {
  index: number;
  columns: number;
  split: number;
  length: number;
  forward: boolean;
}) {
  const start = index < split ? 0 : split;
  const end = index < split ? split : length;
  const column = (index - start) % columns;
  const row = index - column;
  if (forward) {
    if (row + columns < end) return Math.min(index + columns, end - 1);
    return end < length ? Math.min(end + column, length - 1) : index;
  }
  if (row > start) return index - columns;
  if (start === 0) return index;
  const previous = Math.floor((start - 1) / columns) * columns;
  return Math.min(previous + column, start - 1);
}
