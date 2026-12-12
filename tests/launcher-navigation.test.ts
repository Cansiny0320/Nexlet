import { expect, it } from 'vite-plus/test';
import { nextGridIndex, trackLauncherPointer } from '../src/renderer/launcher-navigation';

it('窗口变高时先到达的鼠标事件不改变选择，下一次移动立即生效', () => {
  const viewport = { innerWidth: 800, innerHeight: 270 };
  const pointer = trackLauncherPointer(viewport);
  pointer.moved({ screenX: 870, screenY: 205, movementX: 358, movementY: -179 });
  viewport.innerHeight = 720;
  const duringResize = { screenX: 512, screenY: 384, movementX: -358, movementY: 179 };
  expect(pointer.moved(duringResize)).toBe(false);
  pointer.resize();
  expect(pointer.moved(duringResize)).toBe(false);
  expect(pointer.moved({ screenX: 513, screenY: 384, movementX: 1, movementY: 0 })).toBe(true);
});

it('窗口缩小后即使系统报告零位移，屏幕坐标变化仍可选择结果', () => {
  const viewport = { innerWidth: 800, innerHeight: 634 };
  const pointer = trackLauncherPointer(viewport);
  const hover = { screenX: 512, screenY: 267, movementX: 0, movementY: 0 };
  expect(pointer.moved(hover)).toBe(false);
  expect(pointer.moved({ screenX: 487, screenY: 115, movementX: -25, movementY: -269 })).toBe(true);
  viewport.innerHeight = 270;
  pointer.resize();
  expect(pointer.moved(hover)).toBe(true);
  expect(pointer.moved(hover)).toBe(false);
});

it.each([
  { columns: 9, pinned: 14, recent: 4 },
  { columns: 7, pinned: 4, recent: 17 },
  { columns: 7, pinned: 0, recent: 8 },
  { columns: 9, pinned: 18, recent: 0 },
  { columns: 9, pinned: 1, recent: 0 },
])('网格上下移动保持列位置，分组末行不足时停在最后一项 %o', ({ columns, pinned, recent }) => {
  const length = pinned + recent;
  const ids = Array.from({ length }, (_, index) => index);
  const rows = [ids.slice(0, pinned), ids.slice(pinned)].flatMap((group) =>
    Array.from({ length: Math.ceil(group.length / columns) }, (_, row) =>
      group.slice(row * columns, (row + 1) * columns),
    ),
  );
  for (const [row, items] of rows.entries()) {
    for (const [column, index] of items.entries()) {
      for (const forward of [true, false]) {
        const target = rows[row + (forward ? 1 : -1)];
        const expected = target ? target[Math.min(column, target.length - 1)] : index;
        expect(nextGridIndex({ index, columns, length, split: pinned, forward })).toBe(expected);
      }
    }
  }
});
