import type { JsonNode } from '../shared/json-tools';

export type JsonExpansion = 'default' | 'open' | 'closed';
export interface JsonRow {
  node: JsonNode;
  depth: number;
  label?: string;
  index?: number;
  end?: boolean;
  open?: boolean;
}

export function jsonRows(
  root: JsonNode,
  expansion: JsonExpansion,
  overrides: ReadonlyMap<number, boolean>,
): JsonRow[] {
  const rows: JsonRow[] = [];
  function visit(node: JsonNode, depth: number, label?: string, index?: number) {
    if (node.type !== 'array' && node.type !== 'object') {
      rows.push({ node, depth, label });
      return;
    }
    const open =
      overrides.get(node.offset) ??
      (expansion === 'open' || (expansion === 'default' && depth < 2));
    rows.push({ node, depth, label, index, open });
    if (!open) return;
    node.children?.forEach((child, i) => {
      if (child.type === 'property') {
        const [name, value] = child.children!;
        visit(value, depth + 1, name.value);
      } else visit(child, depth + 1, undefined, i);
    });
    rows.push({ node, depth, end: true });
  }
  visit(root, 0);
  return rows;
}
