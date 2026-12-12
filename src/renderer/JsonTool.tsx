import { formatLocale, t } from '../shared/i18n';
import { useToolState } from './tool-session';
import { JsonTree } from './JsonTree';
import type { JsonExpansion } from './json-tree';
import { ResultActions } from './ActionMenu';
import { useState, useRef, useEffect } from 'react';
import {
  Copy,
  Minimize2,
  Maximize2,
  ArrowLeftRight,
  ArrowDown,
  Braces,
  Code2,
  ListTree,
  Check,
} from 'lucide-react';
import { EditorView, basicSetup } from 'codemirror';
import { Compartment, EditorState } from '@codemirror/state';
import { json } from '@codemirror/lang-json';
import { foldAll, unfoldAll, HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { MergeView, goToNextChunk } from '@codemirror/merge';
import {
  formatJsonDocument,
  normalizeJson,
  parseJson,
  JSON_LIMIT,
  JsonSyntaxError,
} from '../shared/json-tools';
import { api, useApp, errorText, IconButton } from './common';
import './json.css';

const jsonHighlighting = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.propertyName, class: 'json-key' },
    { tag: tags.string, class: 'json-string' },
    { tag: tags.number, class: 'json-number' },
    { tag: tags.bool, class: 'json-boolean' },
    { tag: tags.null, class: 'json-null' },
  ]),
);
const editorTheme = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: '13px',
    lineHeight: '1.65',
    color: 'var(--text)',
    backgroundColor: 'var(--surface)',
  },
  '.cm-scroller': { overflow: 'auto', fontFamily: 'Consolas, "SFMono-Regular", monospace' },
  '.cm-content': { padding: '10px 0', caretColor: 'var(--text)' },
  '.cm-gutters': {
    backgroundColor: 'var(--bg)',
    color: 'var(--muted)',
    border: 'none',
    minWidth: '35px',
  },
  '.cm-activeLine,.cm-activeLineGutter': { backgroundColor: 'transparent' },
  '&.cm-focused .cm-activeLine, &.cm-focused .cm-activeLineGutter': {
    backgroundColor: 'color-mix(in srgb, var(--selected) 65%, transparent)',
  },
  '.cm-selectionBackground': { backgroundColor: '#a7c7fa55 !important' },
  '&.cm-focused': { outline: 'none' },
  '.cm-cursor': { borderLeftColor: 'var(--text)' },
});

function JsonEditor({
  value,
  onChange,
  label,
  readOnly = false,
  editorRef,
}: {
  value: string;
  onChange?: (value: string, transferred: boolean) => void;
  label: string;
  readOnly?: boolean;
  editorRef?: React.RefObject<EditorView | null>;
}) {
  const { toast } = useApp();
  const parent = useRef<HTMLDivElement>(null),
    view = useRef<EditorView | null>(null),
    displayed = useRef(value),
    change = useRef(onChange);
  change.current = onChange;
  const labelConfig = useRef(new Compartment());
  useEffect(() => {
    const instance = new EditorView({
      parent: parent.current!,
      doc: value,
      extensions: [
        basicSetup,
        json(),
        jsonHighlighting,
        EditorView.lineWrapping,
        editorTheme,
        labelConfig.current.of(EditorView.contentAttributes.of({ 'aria-label': label })),
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
        EditorState.transactionFilter.of((tr) => {
          if (!readOnly && tr.newDoc.length > JSON_LIMIT) {
            queueMicrotask(() => toast(t('JSON 最多支持 50 万字符，请缩小内容后重试'), true));
            return [];
          }
          return tr;
        }),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged || !change.current) return;
          const text = update.state.doc.toString();
          if (displayed.current === text) return;
          displayed.current = text;
          const transferred = update.transactions.some(
            (tr) => tr.isUserEvent('input.paste') || tr.isUserEvent('input.drop'),
          );
          change.current(text, transferred);
        }),
      ],
    });
    view.current = instance;
    if (editorRef) editorRef.current = instance;
    if (!readOnly && !value && document.activeElement === document.body) instance.focus();
    return () => {
      instance.destroy();
      view.current = null;
      if (editorRef) editorRef.current = null;
    };
  }, [readOnly]);
  useEffect(() => {
    view.current?.dispatch({
      effects: labelConfig.current.reconfigure(
        EditorView.contentAttributes.of({ 'aria-label': label }),
      ),
    });
  }, [label]);
  useEffect(() => {
    const instance = view.current;
    if (instance && displayed.current !== value) {
      displayed.current = value;
      instance.dispatch({ changes: { from: 0, to: instance.state.doc.length, insert: value } });
    }
  }, [value]);
  return <div ref={parent} className="json-editor" />;
}

function focusIssue(editor: EditorView | null, error: unknown) {
  if (!editor) return;
  editor.focus();
  if (error instanceof JsonSyntaxError) {
    const position = editor.state.doc.line(error.line).from + error.column - 1;
    editor.dispatch({
      selection: { anchor: position },
      effects: EditorView.scrollIntoView(position, { y: 'center' }),
    });
  }
}

export function JsonTool({ initial }: { initial: string }) {
  const { toast } = useApp();
  const [tab, setTab] = useToolState<'format' | 'diff'>('tab', 'format'),
    [input, setInput] = useToolState('input', initial),
    [output, setOutput] = useToolState('output', '');
  const [error, setError] = useToolState('error', ''),
    [tree, setTree] = useToolState('tree', true),
    [expand, setExpand] = useToolState<JsonExpansion>('expand', 'default');
  const [treeRevision, setTreeRevision] = useState(0);
  const [before, setBefore] = useToolState('before', ''),
    [after, setAfter] = useToolState('after', ''),
    [ignoreOrder, setIgnoreOrder] = useToolState('ignoreOrder', true);
  const [comparison, setComparison] = useToolState<{ a: string; b: string } | null>(
      'comparison',
      null,
    ),
    [changes, setChanges] = useToolState('changes', 0);
  const diffParent = useRef<HTMLDivElement>(null),
    merge = useRef<MergeView | null>(null),
    inputEditor = useRef<EditorView | null>(null),
    beforeEditor = useRef<EditorView | null>(null),
    afterEditor = useRef<EditorView | null>(null),
    outputEditor = useRef<EditorView | null>(null);
  const diffLabels = useRef({ a: new Compartment(), b: new Compartment() });
  const beforeLabel = t('原始 JSON 差异'),
    afterLabel = t('修改后的 JSON 差异');
  const [parsed, setParsed] = useState(() => {
    if (!output) return null;
    try {
      const source = output.length > JSON_LIMIT ? input : output;
      return { source, root: parseJson(source), text: output };
    } catch {
      return null;
    }
  });
  const latestInput = useRef({ text: input, delay: 0 });
  const changeInput = (text: string, transferred = false) => {
    // Give CodeMirror a frame to paint pasted or dropped text before parsing.
    latestInput.current = { text, delay: transferred ? 16 : 150 };
    setInput(text);
    setOutput('');
    setError('');
    if (!text.trim()) setParsed(null);
  };
  const resetTree = (mode: JsonExpansion) => {
    setExpand(mode);
    setTreeRevision((value) => value + 1);
  };
  const format = (mode: 'auto' | 'pretty' | 'compact') => {
    try {
      const document = formatJsonDocument(input, mode === 'compact');
      setOutput(document.text);
      setParsed(document);
      setError('');
      resetTree('default');
    } catch (e) {
      setParsed(null);
      setOutput('');
      setError(errorText(e));
      if (mode !== 'auto') focusIssue(inputEditor.current, e);
    }
  };
  const hasInput = tab === 'format' && !!input.trim();
  const pending = hasInput && !output && !error;
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => {
      if (latestInput.current.text === input) format('auto');
    }, latestInput.current.delay);
    return () => clearTimeout(timer);
  }, [input, pending]);
  const copy = async (value: string) => {
    try {
      await api('clipAction', { action: 'writeText', text: value });
      toast(t('已复制'));
    } catch (e) {
      toast(errorText(e), true);
    }
  };
  const compare = () => {
    let original = true;
    try {
      const a = normalizeJson(before, ignoreOrder);
      original = false;
      const b = normalizeJson(after, ignoreOrder);
      setComparison({ a, b });
      setError('');
    } catch (e) {
      const label = original ? t('原始 JSON') : t('修改后的 JSON');
      setError(
        e instanceof JsonSyntaxError
          ? t('{{v0}} 格式错误，第 {{v1}} 行，第 {{v2}} 列', {
              v0: label,
              v1: e.line,
              v2: e.column,
            })
          : label + ' · ' + errorText(e),
      );
      focusIssue(original ? beforeEditor.current : afterEditor.current, e);
      setComparison(null);
    }
  };
  useEffect(() => {
    if (tab !== 'diff' || !comparison || !diffParent.current) return;
    const extensions = [
      basicSetup,
      json(),
      jsonHighlighting,
      EditorView.lineWrapping,
      editorTheme,
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
    ];
    const instance = new MergeView({
      parent: diffParent.current,
      a: {
        doc: comparison.a,
        extensions: [
          ...extensions,
          diffLabels.current.a.of(EditorView.contentAttributes.of({ 'aria-label': beforeLabel })),
        ],
      },
      b: {
        doc: comparison.b,
        extensions: [
          ...extensions,
          diffLabels.current.b.of(EditorView.contentAttributes.of({ 'aria-label': afterLabel })),
        ],
      },
      highlightChanges: true,
      gutter: true,
      diffConfig: { scanLimit: 2000, timeout: 200 },
    });
    merge.current = instance;
    setChanges(instance.chunks.length);
    return () => {
      instance.destroy();
      merge.current = null;
    };
  }, [tab, comparison]);
  useEffect(() => {
    merge.current?.a.dispatch({
      effects: diffLabels.current.a.reconfigure(
        EditorView.contentAttributes.of({ 'aria-label': beforeLabel }),
      ),
    });
    merge.current?.b.dispatch({
      effects: diffLabels.current.b.reconfigure(
        EditorView.contentAttributes.of({ 'aria-label': afterLabel }),
      ),
    });
  }, [beforeLabel, afterLabel]);
  return (
    <div className="json-tool">
      <div className="json-toolbar">
        <div className="json-tabs" role="tablist">
          <button
            role="tab"
            aria-selected={tab === 'format'}
            onClick={() => {
              if (tab === 'format') return;
              setTab('format');
              setError('');
            }}
          >
            <Braces size={14} />
            {t('格式化')}
          </button>
          <button
            role="tab"
            aria-selected={tab === 'diff'}
            onClick={() => {
              if (tab === 'diff') return;
              setTab('diff');
              setError('');
            }}
          >
            <ArrowLeftRight size={14} />
            {t('JSON 对比')}
          </button>
        </div>
        <span className="flex-spacer" />
        {tab === 'format' ? (
          <>
            <ResultActions result={{ type: 'text', text: output }} />
            <button
              className="button primary small"
              disabled={!hasInput}
              onClick={() => format('pretty')}
            >
              {t('格式化')}
            </button>
            <button className="button small" disabled={!hasInput} onClick={() => format('compact')}>
              {t('压缩')}
            </button>
          </>
        ) : (
          <>
            <label className="json-order">
              <input
                type="checkbox"
                checked={ignoreOrder}
                onChange={(e) => {
                  setIgnoreOrder(e.target.checked);
                  setComparison(null);
                  setError('');
                }}
              />
              {t('忽略键顺序')}
            </label>
            {comparison ? (
              <button className="button small" onClick={() => setComparison(null)}>
                {t('编辑输入')}
              </button>
            ) : (
              <button
                className="button primary small"
                disabled={!before.trim() || !after.trim()}
                onClick={compare}
              >
                {t('开始对比')}
              </button>
            )}
          </>
        )}
      </div>
      {error && (
        <div className="json-error has-error" role="alert">
          {error}
        </div>
      )}
      {tab === 'format' ? (
        <div className="json-split">
          <section className="json-pane">
            <div className="json-pane-heading">
              <strong>{t('输入')}</strong>
              <span className="flex-spacer" />
              <span>
                {t('{{v0}} 字符', {
                  v0: input.length.toLocaleString(formatLocale()),
                  count: input.length,
                })}
              </span>
              <button disabled={!input} onClick={() => changeInput('')}>
                {t('清空')}
              </button>
            </div>
            <JsonEditor
              value={input}
              onChange={changeInput}
              label={t('JSON 输入')}
              editorRef={inputEditor}
            />
          </section>
          <section className="json-pane" aria-busy={pending}>
            <div className="json-pane-heading">
              <strong>{pending ? t('正在解析…') : t('解析结果')}</strong>
              <span className="flex-spacer" />
              <IconButton
                title={tree ? t('切换代码视图') : t('切换树形视图')}
                onClick={() => setTree(!tree)}
              >
                {tree ? <Code2 size={14} /> : <ListTree size={14} />}
              </IconButton>
              <IconButton
                title={t('全部展开')}
                disabled={!output}
                onClick={() => {
                  resetTree('open');
                  if (outputEditor.current) unfoldAll(outputEditor.current);
                }}
              >
                <Maximize2 size={14} />
              </IconButton>
              <IconButton
                title={t('全部折叠')}
                disabled={!output}
                onClick={() => {
                  resetTree('closed');
                  if (outputEditor.current) foldAll(outputEditor.current);
                }}
              >
                <Minimize2 size={14} />
              </IconButton>
              <IconButton
                title={t('复制 JSON 结果')}
                disabled={!output}
                onClick={() => void copy(output)}
              >
                <Copy size={14} />
              </IconButton>
            </div>
            {tree ? (
              parsed ? (
                <JsonTree
                  key={treeRevision}
                  root={parsed.root}
                  source={parsed.source}
                  expand={expand}
                />
              ) : (
                <div className="json-tree" aria-label={t('JSON 解析结果')}>
                  <div className="json-empty">
                    {error
                      ? t('修正输入后查看解析结果')
                      : !pending && t('在左侧粘贴 JSON，自动格式化与校验')}
                  </div>
                </div>
              )
            ) : (
              <JsonEditor
                value={parsed?.text || ''}
                label={t('JSON 格式化结果')}
                readOnly
                editorRef={outputEditor}
              />
            )}
          </section>
        </div>
      ) : (
        <>
          <div className="json-diff-head">
            <span>
              {t('原始 JSON')}
              <small className="diff-minus">{t('− 删除 / 旧值')}</small>
            </span>
            <span>
              {t('修改后的 JSON')}
              <small className="diff-plus">{t('+ 新增 / 新值')}</small>
            </span>
          </div>
          {comparison ? (
            <div className="json-merge" ref={diffParent} />
          ) : (
            <div className="json-split diff-inputs">
              <section className="json-pane">
                <JsonEditor
                  value={before}
                  onChange={(text) => {
                    setBefore(text);
                    setError('');
                  }}
                  label={t('原始 JSON')}
                  editorRef={beforeEditor}
                />
              </section>
              <section className="json-pane">
                <JsonEditor
                  value={after}
                  onChange={(text) => {
                    setAfter(text);
                    setError('');
                  }}
                  label={t('修改后的 JSON')}
                  editorRef={afterEditor}
                />
              </section>
            </div>
          )}
          <div className="json-status">
            {comparison ? (
              <>
                <span>
                  {changes ? (
                    t('{{v0}} 处差异', { v0: changes, count: changes })
                  ) : (
                    <>
                      <Check size={12} />
                      {t('内容一致')}
                    </>
                  )}
                </span>
                {changes > 0 && (
                  <button
                    onClick={() => {
                      if (merge.current) {
                        merge.current.a.focus();
                        goToNextChunk(merge.current.a);
                      }
                    }}
                  >
                    <ArrowDown size={12} />
                    {t('下一处差异')}
                  </button>
                )}
              </>
            ) : (
              <span>{t('粘贴两份 JSON 后开始对比；数组顺序参与比较')}</span>
            )}
            <span className="flex-spacer" />
            <span>{t('仅在本机处理')}</span>
          </div>
        </>
      )}
    </div>
  );
}
