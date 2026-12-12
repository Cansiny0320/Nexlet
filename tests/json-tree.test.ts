import { expect, it } from 'vite-plus/test';
import { parseJson } from '../src/shared/json-tools';
import { jsonRows } from '../src/renderer/json-tree';

it('树形结果默认展开两层，节点独立开合且不丢失重复字段', () => {
  const text = '{"a":[{"id":1},{"id":2}],"a":9007199254740993}';
  const root = parseJson(text);
  const normal = jsonRows(root, 'default', new Map());
  expect(normal.map((row) => row.depth)).toEqual([0, 1, 2, 2, 1, 1, 0]);
  expect(normal.filter((row) => !row.end && row.label === 'a')).toHaveLength(2);
  const item = normal[3];
  const expanded = jsonRows(root, 'default', new Map([[item.node.offset, true]]));
  expect(expanded.filter((row) => row.label === 'id').map((row) => row.node.value)).toEqual([2]);
  const last = expanded.at(-2)!.node;
  expect(text.slice(last.offset, last.offset + last.length)).toBe('9007199254740993');
  expect(jsonRows(root, 'closed', new Map())).toHaveLength(1);
  expect(jsonRows(root, 'open', new Map()).filter((row) => row.label === 'id')).toHaveLength(2);
});

it('简单值、空容器和大数组的行号与源码位置一致', () => {
  for (const source of ['false', '123', 'null', '"text"']) {
    const rows = jsonRows(parseJson(source), 'default', new Map());
    expect(rows).toHaveLength(1);
    expect(rows[0].node.offset).toBe(0);
  }
  for (const source of ['[]', '{}']) {
    const root = parseJson(source);
    expect(jsonRows(root, 'open', new Map())).toHaveLength(2);
  }
  const data = Array.from({ length: 16000 }, (_, index) => index);
  const rows = jsonRows(parseJson(JSON.stringify(data)), 'open', new Map());
  expect(rows).toHaveLength(data.length + 2);
  expect(rows[1235].node.value).toBe(1234);
  expect(rows.at(-2)?.node.value).toBe(15999);
  expect(rows.at(-1)?.end).toBe(true);
});
