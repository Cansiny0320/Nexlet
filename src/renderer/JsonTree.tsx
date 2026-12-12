import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useAppLanguage } from './LanguageProvider';
import { currentLocale, t } from '../shared/i18n';
import type { JsonNode } from '../shared/json-tools';
import { jsonRows, type JsonRow, type JsonExpansion } from './json-tree';

const rowHeight = 24;
const overscan = 12;
const fullTreeLimit = 256;

export const JsonTree = memo(function JsonTree({
  root,
  source,
  expand,
}: {
  root: JsonNode;
  source: string;
  expand: JsonExpansion;
}) {
  useAppLanguage();
  const locale = currentLocale();
  const container = useRef<HTMLDivElement>(null);
  const [overrides, setOverrides] = useState(() => new Map<number, boolean>());
  const rows = useMemo(() => jsonRows(root, expand, overrides), [root, expand, overrides, locale]);
  const virtual = rows.length > fullTreeLimit;
  const [range, setRange] = useState({ start: 0, end: 64 });
  const measure = useCallback(() => {
    const node = container.current;
    if (!node) return;
    const start = Math.max(0, Math.floor(node.scrollTop / rowHeight) - overscan);
    const end = Math.ceil((node.scrollTop + node.clientHeight) / rowHeight) + overscan;
    setRange((previous) =>
      start === previous.start && end === previous.end ? previous : { start, end },
    );
  }, []);
  useLayoutEffect(() => {
    if (!virtual) return;
    const observer = new ResizeObserver(measure);
    observer.observe(container.current!);
    measure();
    return () => observer.disconnect();
  }, [measure, virtual]);
  const toggle = useCallback((row: JsonRow) => {
    setOverrides((previous) => new Map(previous).set(row.node.offset, !row.open));
  }, []);
  const start = Math.min(range.start, Math.max(0, rows.length - (range.end - range.start)));
  const visible = virtual ? rows.slice(start, range.end) : rows;
  return (
    <div
      className="json-tree"
      ref={container}
      aria-label={t('JSON 解析结果')}
      onScroll={virtual ? measure : undefined}
      style={{ lineHeight: `${rowHeight}px` }}
    >
      <div
        style={
          virtual ? { height: rows.length * rowHeight, paddingTop: start * rowHeight } : undefined
        }
      >
        {visible.map((row) => (
          <TreeLine
            key={row.end ? -row.node.offset - 1 : row.node.offset}
            row={row}
            source={source}
            toggle={toggle}
          />
        ))}
      </div>
    </div>
  );
});

const TreeLine = memo(function TreeLine({
  row,
  source,
  toggle,
}: {
  row: JsonRow;
  source: string;
  toggle: (row: JsonRow) => void;
}) {
  const { node, depth, label, index, end, open } = row;
  const object = node.type === 'object';
  const name = label ?? (index === undefined ? t('根节点') : `[${index}]`);
  const count = node.children?.length || 0;
  return (
    <div className="json-tree-line" style={{ height: rowHeight }}>
      {depth > 0 && <span className="json-tree-indent" style={{ width: depth * 20 }} />}
      {open === undefined ? (
        <span className="json-fold" />
      ) : (
        <button
          className="json-fold"
          aria-label={`${open ? t('折叠') : t('展开')} ${name}`}
          aria-expanded={open}
          onClick={() => toggle(row)}
        >
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
      )}
      {label !== undefined && (
        <>
          <span className="json-key">{JSON.stringify(label)}</span>
          <span>: </span>
        </>
      )}
      {end ? (
        object ? (
          '}'
        ) : (
          ']'
        )
      ) : open === undefined ? (
        <span className={`json-value json-${node.type}`}>
          {source.slice(node.offset, node.offset + node.length)}
        </span>
      ) : (
        <>
          {object ? '{' : '['}
          {!open && (
            <>
              <button className="json-collapsed" onClick={() => toggle(row)}>
                {t('{{v0}} 项', { v0: count, count })}
              </button>
              {object ? '}' : ']'}
            </>
          )}
        </>
      )}
    </div>
  );
});
