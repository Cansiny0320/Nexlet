import { t } from './i18n';
import { createScanner, parseTree, SyntaxKind, type Node, type ParseError } from 'jsonc-parser';
import Decimal from 'decimal.js';

export type JsonNode = Node;
export const JSON_LIMIT = 500_000;
export class JsonSyntaxError extends Error {
  constructor(
    readonly offset: number,
    readonly line: number,
    readonly column: number,
  ) {
    super(t('JSON 格式错误：第 {{v0}} 行，第 {{v1}} 列', { v0: line, v1: column }));
  }
}
export function parseJson(source: string): Node {
  if (source.length > JSON_LIMIT) throw Error(t('JSON 最多支持 50 万字符，请缩小内容后重试'));
  const scanner = createScanner(source, true);
  let depth = 0,
    tokens = 0,
    token: SyntaxKind;
  while ((token = scanner.scan()) !== SyntaxKind.EOF) {
    if (++tokens > 60_000) throw Error(t('JSON 字段过多，请缩小内容后再处理'));
    if (token === SyntaxKind.OpenBraceToken || token === SyntaxKind.OpenBracketToken) {
      if (++depth > 64) throw Error(t('JSON 嵌套不能超过 64 层'));
    } else if (token === SyntaxKind.CloseBraceToken || token === SyntaxKind.CloseBracketToken)
      depth--;
  }
  const errors: ParseError[] = [];
  const root = parseTree(source, errors, {
    disallowComments: true,
    allowTrailingComma: false,
    allowEmptyContent: false,
  });
  if (errors.length || !root) {
    const offset = errors[0]?.offset || 0;
    const lines = source.slice(0, offset).split(/\r\n?|\n/);
    throw new JsonSyntaxError(offset, lines.length, lines.at(-1)!.length + 1);
  }
  return root;
}

function serialize(
  node: Node,
  source: string,
  compact: boolean,
  sorted: boolean,
  canonical: boolean,
  depth = 0,
): string {
  if (node.type !== 'array' && node.type !== 'object') {
    const raw = source.slice(node.offset, node.offset + node.length);
    if (canonical && node.type === 'number') return new Decimal(raw).toString();
    if (canonical && node.type === 'string') return JSON.stringify(node.value);
    return raw;
  }
  let children = node.children || [];
  const object = node.type === 'object';
  if (object && sorted)
    children = [...children].sort((a, b) => {
      const x = a.children![0].value,
        y = b.children![0].value;
      return x < y ? -1 : x > y ? 1 : 0;
    });
  const open = object ? '{' : '[',
    close = object ? '}' : ']';
  if (!children.length) return open + close;
  const space = compact ? '' : ' ',
    indent = compact ? '' : '  '.repeat(depth + 1);
  const entries = children.map((child) => {
    if (!object) return serialize(child, source, compact, sorted, canonical, depth + 1);
    const [key, value] = child.children!;
    return (
      serialize(key, source, compact, sorted, canonical, depth + 1) +
      ':' +
      space +
      serialize(value, source, compact, sorted, canonical, depth + 1)
    );
  });
  return compact
    ? open + entries.join(',') + close
    : `${open}\n${indent}${entries.join(',\n' + indent)}\n${'  '.repeat(depth)}${close}`;
}

export function formatJsonDocument(source: string, compact: boolean) {
  const root = parseJson(source);
  return { source, root, text: serialize(root, source, compact, false, false) };
}
export function formatJson(source: string, compact = false): string {
  return formatJsonDocument(source, compact).text;
}
export function normalizeJson(source: string, ignoreObjectOrder: boolean): string {
  return serialize(parseJson(source), source, false, ignoreObjectOrder, true);
}
