import { formatLocale, t } from '../shared/i18n';
import { useToolState, useBeforeDetach, useRestoreBarrier } from './tool-session';
import { ResultActions } from './ActionMenu';
import {
  memo,
  type RefObject,
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
} from 'react';
import {
  Palette,
  LockKeyhole,
  LockKeyholeOpen,
  Trash2,
  PencilLine,
  Images,
  Plus,
  MessageSquare,
  Check,
  Circle,
  Info,
} from 'lucide-react';
import type { Scratchpad, CalcLine } from '../shared/types';
import { registerUpdateSave } from './update-save';
import { calculate, type Calculation } from '../shared/calculator';
import { api, useApp, errorText, IconButton, Empty } from './common';

const blankLine = (): CalcLine => ({ id: crypto.randomUUID(), expression: '', note: '' });
const newPad = (expression = ''): Scratchpad => ({
  id: crypto.randomUUID(),
  name: new Date().toLocaleString(formatLocale(), { hour12: false }).replace(/:\d\d$/, ''),
  createdAt: Date.now(),
  updatedAt: 0,
  locked: false,
  color: '#e9e6df',
  lines: expression ? [{ ...blankLine(), expression }, blankLine()] : [blankLine()],
});
const format = (value: string) => {
  if (value.includes('e')) return value;
  const [integer, fraction] = value.split('.');
  return (
    integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (fraction !== undefined ? '.' + fraction : '')
  );
};
export function ScratchpadPanel({ initialExpression }: { initialExpression: string }) {
  const { toast, dialog } = useApp();
  const [pads, setPads] = useState<Scratchpad[]>([]),
    [active, setActive] = useToolState('active', ''),
    [focused, setFocused] = useToolState('focused', 0),
    [saved, setSaved] = useState(t('已保存')),
    [palette, setPalette] = useState(false);
  const [focusRequest, setFocusRequest] = useState<{ id: string } | null>(null);
  const current = useRef<Scratchpad[]>([]),
    versions = useRef(new Map<string, number>()),
    pending = useRef(new Map<string, Scratchpad>()),
    saving = useRef(false),
    timer = useRef<ReturnType<typeof setTimeout> | null>(null),
    inputs = useRef(new Map<string, HTMLTextAreaElement>()),
    initialized = useRef(false);
  const updateList = (list: Scratchpad[]) => {
    current.current = list;
    setPads(list);
  };
  const flush = useCallback(async () => {
    if (saving.current) return;
    saving.current = true;
    try {
      while (pending.current.size) {
        const [id, snapshot] = pending.current.entries().next().value!;
        pending.current.delete(id);
        setSaved(t('保存中…'));
        try {
          const result = await api('savePad', {
            pad: snapshot,
            expectedUpdatedAt: versions.current.get(id) || 0,
          });
          versions.current.set(id, result.updatedAt);
          updateList(
            current.current.map((p) => (p.id === id ? { ...p, updatedAt: result.updatedAt } : p)),
          );
        } catch (e) {
          if (!pending.current.has(id)) pending.current.set(id, snapshot);
          setSaved(t('保存失败'));
          toast(errorText(e), true);
          return;
        }
      }
      setSaved(t('已保存'));
    } finally {
      saving.current = false;
    }
  }, [toast]);
  useEffect(
    () =>
      registerUpdateSave(async () => {
        if (timer.current) clearTimeout(timer.current);
        while (saving.current) await new Promise((resolve) => setTimeout(resolve, 20));
        await flush();
        if (pending.current.size) throw Error(t('稿纸尚未保存，请处理保存错误后重试'));
      }),
    [flush],
  );
  useBeforeDetach(async () => {
    const field = inputs.current.get(
      current.current.find((p) => p.id === active)?.lines[focused]?.id || '',
    );
    if (restoration) {
      restoration.values.cursor = field
        ? { start: field.selectionStart, end: field.selectionEnd }
        : null;
      restoration.changed?.();
    }
    if (timer.current) clearTimeout(timer.current);
    while (saving.current) await new Promise((resolve) => setTimeout(resolve, 20));
    await flush();
    if (pending.current.size) throw Error(t('稿纸保存失败，已保留原窗口'));
  });
  const restoration = useRestoreBarrier();
  const queue = (pad: Scratchpad) => {
    updateList(
      current.current.some((p) => p.id === pad.id)
        ? current.current.map((p) => (p.id === pad.id ? pad : p))
        : [pad, ...current.current],
    );
    pending.current.set(pad.id, pad);
    setSaved(t('未保存'));
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 250);
  };
  const load = useCallback(async () => {
    try {
      const list = await api('pads');
      if (pending.current.size || saving.current) return;
      for (const p of list) versions.current.set(p.id, p.updatedAt);
      updateList(list);
      setActive((old) =>
        list.some((p) => p.id === old)
          ? old
          : list.some((p) => p.id === localStorage.getItem('active-pad'))
            ? localStorage.getItem('active-pad')!
            : list[0]?.id || '',
      );
    } catch (e) {
      toast(errorText(e), true);
    }
  }, [toast]);
  useEffect(() => {
    let live = true;
    const restore = api('pads')
      .then((list) => {
        if (!live) return;
        for (const p of list) versions.current.set(p.id, p.updatedAt);
        updateList(list);
        if (initialExpression && !initialized.current) {
          initialized.current = true;
          const pad = newPad(initialExpression);
          queue(pad);
          setActive(pad.id);
          focus(0, pad.lines[0].id);
        } else {
          const prior = active || localStorage.getItem('active-pad');
          setActive(list.some((p) => p.id === prior) ? prior! : list[0]?.id || '');
        }
      })
      .catch((e) => {
        toast(errorText(e), true);
        throw e;
      });
    restoration?.restores.add(restore);
    void restore.catch(() => {});
    const off = window.nexlet.onChange((event) => {
      if (event === 'pads') void load();
    });
    return () => {
      live = false;
      off();
      if (timer.current) clearTimeout(timer.current);
      void flush();
    };
  }, []);
  useEffect(() => {
    if (active) localStorage.setItem('active-pad', active);
  }, [active]);
  const cursorRestored = useRef(false);
  useLayoutEffect(() => {
    if (cursorRestored.current || !pads.length) return;
    cursorRestored.current = true;
    const field = inputs.current.get(pads.find((p) => p.id === active)?.lines[focused]?.id || '');
    const cursor = restoration?.initial.cursor as { start: number; end: number } | undefined;
    if (field && cursor) {
      field.focus();
      field.setSelectionRange(cursor.start, cursor.end);
    }
  }, [pads, active, focused]);
  const pad = pads.find((p) => p.id === active);
  const locale = formatLocale();
  const calculations = useMemo(() => new WeakMap<CalcLine, Calculation>(), [locale]);
  const results = useMemo(
    () =>
      pad?.lines.map((line) => {
        const cached = calculations.get(line);
        if (cached) return cached;
        const result = calculate(line.expression);
        calculations.set(line, result);
        return result;
      }) ?? [],
    [pad?.lines, calculations],
  );
  const text = useMemo(
    () =>
      pad?.lines
        .map((line, index) => {
          const value = results[index].result;
          return (
            line.expression + (value ? ' = ' + value : '') + (line.note ? '  ' + line.note : '')
          );
        })
        .join('\n') ?? '',
    [pad?.lines, results],
  );
  const focus = (index: number, id?: string) => {
    setFocused(index);
    const row = id || current.current.find((p) => p.id === active)?.lines[index]?.id;
    if (row) setFocusRequest({ id: row });
  };
  // Position the caret in the same commit as the row update, before another
  // input event can select text or move focus elsewhere.
  useLayoutEffect(() => {
    const input = focusRequest && inputs.current.get(focusRequest.id);
    if (input) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
      input.scrollIntoView({ block: 'nearest' });
    }
  }, [focusRequest]);
  const add = () => {
    const created = newPad();
    queue(created);
    setActive(created.id);
    focus(0, created.lines[0].id);
  };
  const editLine = (index: number, value: string) => {
    if (!pad || pad.locked) return;
    const lines = pad.lines.map((line, i) => (i === index ? { ...line, expression: value } : line));
    if (index === lines.length - 1 && value.trim() && lines.length < 1000) lines.push(blankLine());
    queue({ ...pad, lines });
  };
  const remark = async (index: number) => {
    if (!pad || pad.locked) return;
    const line = pad.lines[index];
    const value = await dialog({
      title: t('为当前计算添加备注'),
      input: line.note,
      placeholder: t('备注'),
    });
    if (typeof value === 'string')
      queue({
        ...pad,
        lines: pad.lines.map((l, i) => (i === index ? { ...l, note: value.slice(0, 1000) } : l)),
      });
  };
  const clear = async () => {
    if (!pad || pad.locked) return;
    if (
      await dialog({
        title: t('清空当前稿纸？'),
        message: t('这会清空当前稿纸的公式和备注，其他稿纸不受影响。'),
        confirm: t('清空'),
        danger: true,
      })
    )
      queue({ ...pad, lines: [blankLine()] });
  };
  const copy = async (value: string) => {
    try {
      await api('clipAction', { action: 'writeText', text: value });
      toast(t('已复制计算结果'));
    } catch (e) {
      toast(errorText(e), true);
    }
  };
  const enter = (index: number) => {
    if (!pad || pad.locked) return;
    const result = results[index];
    if (!result.result) {
      if (result.error) toast(result.error, true);
      return;
    }
    const lines = [...pad.lines];
    const carried = { ...blankLine(), expression: result.result };
    if (lines[index + 1] && !lines[index + 1].expression.trim())
      lines[index + 1] = { ...lines[index + 1], expression: result.result };
    else lines.splice(index + 1, 0, carried);
    if (lines.at(-1)?.expression.trim()) lines.push(blankLine());
    queue({ ...pad, lines });
    focus(index + 1, lines[index + 1].id);
  };
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (
        e.isComposing ||
        e.keyCode === 229 ||
        e.repeat ||
        e.defaultPrevented ||
        document.querySelector('.modal-backdrop')
      )
        return;
      if (e.ctrlKey || e.metaKey) {
        switch (e.key.toLowerCase()) {
          case 'n':
            e.preventDefault();
            add();
            break;
          case 'b':
            e.preventDefault();
            void remark(focused);
            break;
          case 'r':
            e.preventDefault();
            void clear();
            break;
        }
      }
    };
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, [pad, focused]);
  const rename = async () => {
    if (!pad) return;
    const name = await dialog({ title: t('修改稿纸名称'), input: pad.name });
    if (typeof name === 'string' && name.trim()) queue({ ...pad, name: name.trim().slice(0, 100) });
  };
  const remove = async () => {
    if (!pad || pad.locked) return;
    if (
      !(await dialog({
        title: t('删除当前稿纸？'),
        message: t('「{{v0}}」将被删除，其他稿纸会保留。', { v0: pad.name }),
        confirm: t('删除'),
        danger: true,
      }))
    )
      return;
    try {
      pending.current.delete(pad.id);
      while (saving.current) await new Promise((r) => setTimeout(r, 20));
      pending.current.delete(pad.id);
      await api('deletePad', pad.id);
      updateList(current.current.filter((p) => p.id !== pad.id));
      setActive(current.current[0]?.id || '');
    } catch (e) {
      toast(errorText(e), true);
    }
  };
  const exportImage = async () => {
    if (!pad) return;
    try {
      const data = renderPadImage(pad);
      await api('exportPad', { data });
      toast(t('稿纸图片已复制'));
    } catch (e) {
      toast(errorText(e), true);
    }
  };
  const rowActions = {
    setFocused,
    editLine,
    enter,
    remark,
    copy,
    move(index: number) {
      if (pad) focus(Math.max(0, Math.min(pad.lines.length - 1, index)));
    },
  };
  const actions = useRef(rowActions);
  useLayoutEffect(() => {
    actions.current = rowActions;
  });
  return (
    <div className="scratchpad-panel">
      <div className="scratch-workspace">
        <div
          className="scratch-lines"
          aria-label={t('计算稿纸')}
          style={{ '--sheet-color': pad?.color } as React.CSSProperties}
        >
          {!pad && <Empty>{t('点击「新稿纸」开始计算')}</Empty>}
          {pad?.lines.map((line, index) => (
            <CalculationRow
              key={line.id}
              line={line}
              index={index}
              focused={index === focused}
              locked={pad.locked}
              result={results[index]}
              inputs={inputs}
              actions={actions}
            />
          ))}
        </div>
        <footer className="scratch-toolbar">
          <ResultActions result={{ type: 'text', text }} />
          <div className="save-indicator" title={saved}>
            {saved === t('已保存') ? <Check size={12} /> : <Circle size={10} />}
            <span>{saved}</span>
          </div>
          <div className="scratch-tool-buttons">
            <IconButton
              title={t('更换输入背景色')}
              disabled={!pad || pad.locked}
              onClick={() => setPalette(!palette)}
            >
              <Palette size={18} />
            </IconButton>
            <i />
            <IconButton
              title={pad?.locked ? t('解锁稿纸') : t('锁定稿纸（禁止编辑）')}
              disabled={!pad}
              active={pad?.locked}
              onClick={() => pad && queue({ ...pad, locked: !pad.locked })}
            >
              {pad?.locked ? <LockKeyhole size={18} /> : <LockKeyholeOpen size={18} />}
            </IconButton>
            <i />
            <IconButton
              title={t('删除稿纸')}
              disabled={!pad || pad.locked}
              onClick={() => void remove()}
            >
              <Trash2 size={18} />
            </IconButton>
            <i />
            <IconButton title={t('修改稿纸名称')} disabled={!pad} onClick={() => void rename()}>
              <PencilLine size={18} />
            </IconButton>
            <i />
            <IconButton
              title={t('稿纸复制为图片')}
              disabled={!pad}
              onClick={() => void exportImage()}
            >
              <Images size={19} />
            </IconButton>
          </div>
          <IconButton
            title={t(
              '支持 + - * / ^ %、括号和 sqrt / abs / sin / cos / tan / log / ln / round / min / max；Enter 续算，Ctrl/Cmd+B 备注，Ctrl/Cmd+N 新稿纸',
            )}
            onClick={() =>
              toast(t('Enter 续算 · Ctrl/Cmd+B 备注 · Ctrl/Cmd+N 新稿纸 · 三角函数使用弧度'))
            }
          >
            <Info size={15} />
          </IconButton>
          {palette && (
            <div className="palette-popover">
              {['#e9e6df', '#e3edf8', '#e4eee4', '#f3e5e6', '#ece6f5', '#f1f1f1'].map((color) => (
                <button
                  aria-label={t('背景 {{v0}}', { v0: color })}
                  key={color}
                  style={{ background: color }}
                  onClick={() => {
                    if (pad) queue({ ...pad, color });
                    setPalette(false);
                  }}
                />
              ))}
            </div>
          )}
        </footer>
      </div>
      <aside className="scratch-history">
        <div className="pad-list">
          {pads.map((p) => (
            <button
              key={p.id}
              className={active === p.id ? 'active' : ''}
              aria-current={active === p.id ? 'true' : undefined}
              title={p.name}
              onClick={() => {
                void flush();
                setActive(p.id);
                setFocused(0);
              }}
            >
              {p.locked && <LockKeyhole size={11} />}
              <span>{p.name}</span>
            </button>
          ))}
        </div>
        <div className="new-pad">
          <button onClick={add}>
            <Plus size={17} />
            {t('新稿纸')}
          </button>
        </div>
      </aside>
    </div>
  );
}

interface RowActions {
  setFocused: (index: number) => void;
  editLine: (index: number, value: string) => void;
  enter: (index: number) => void;
  move: (index: number) => void;
  remark: (index: number) => void;
  copy: (value: string) => void;
}

const CalculationRow = memo(function CalculationRow({
  line,
  index,
  focused,
  locked,
  result,
  inputs,
  actions,
}: {
  line: CalcLine;
  index: number;
  focused: boolean;
  locked: boolean;
  result: Calculation;
  inputs: RefObject<Map<string, HTMLTextAreaElement>>;
  actions: RefObject<RowActions>;
}) {
  return (
    <div className={`calc-row ${focused ? 'focused' : ''} ${locked ? 'locked' : ''}`}>
      <textarea
        ref={(node) => {
          if (node) inputs.current.set(line.id, node);
          else inputs.current.delete(line.id);
        }}
        value={line.expression}
        maxLength={512}
        placeholder={t('计算公式')}
        aria-label={t('第 {{v0}} 行计算公式', { v0: index + 1 })}
        rows={1}
        disabled={locked}
        spellCheck={false}
        onFocus={() => actions.current.setFocused(index)}
        onChange={(e) => actions.current.editLine(index, e.target.value.replace(/[\r\n]/g, ''))}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            if (!e.repeat) actions.current.enter(index);
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            actions.current.move(index + (e.key === 'ArrowUp' ? -1 : 1));
          } else if (
            (e.ctrlKey || e.metaKey) &&
            e.key.toLowerCase() === 'c' &&
            e.currentTarget.selectionStart === e.currentTarget.selectionEnd &&
            result.result
          ) {
            e.preventDefault();
            void actions.current.copy(result.result);
          }
        }}
      />
      {line.note && (
        <div className="calc-note" onClick={() => void actions.current.remark(index)}>
          {line.note}
        </div>
      )}
      <div className="calc-result-row">
        <button
          className="row-note-button"
          title={t('备注 (Ctrl/Cmd+B)')}
          disabled={locked}
          onClick={() => void actions.current.remark(index)}
        >
          <MessageSquare size={14} />
        </button>
        {result.error ? (
          <span className="calc-error">{result.error}</span>
        ) : (
          <button
            className={`calc-result ${result.result ? '' : 'empty'}`}
            title={result.result ? t('复制 ') + result.result : undefined}
            disabled={!result.result}
            onClick={() => result.result && void actions.current.copy(result.result)}
          >
            <span>=</span>
            {result.result && <output>{format(result.result)}</output>}
          </button>
        )}
      </div>
    </div>
  );
});

function renderPadImage(pad: Scratchpad): string {
  const lines = pad.lines.filter((line) => line.expression || line.note);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(t('无法生成图片'));
  const width = 1000,
    padding = 24;
  ctx.font = '24px monospace';
  const wrap = (text: string, max: number) => {
    const result: string[] = [];
    let line = '';
    for (const character of text) {
      if (ctx.measureText(line + character).width > max) {
        result.push(line);
        line = '';
      }
      line += character;
    }
    result.push(line);
    return result;
  };
  const layout = lines.map((line) => ({
    line,
    formula: wrap(line.expression, width - 2 * padding),
    note: wrap(line.note, width - 2 * padding),
  }));
  const height =
    70 +
    layout.reduce(
      (total, row) =>
        total +
        Math.max(96, row.formula.length * 32 + (row.line.note ? row.note.length * 24 : 0) + 52),
      0,
    );
  if (height > 16000) throw new Error(t('稿纸过长，请拆分后再导出图片'));
  canvas.width = width;
  canvas.height = height;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#333';
  ctx.font = '22px sans-serif';
  ctx.fillText(pad.name, padding, 42);
  let y = 70;
  for (const row of layout) {
    const h = Math.max(
      96,
      row.formula.length * 32 + (row.line.note ? row.note.length * 24 : 0) + 52,
    );
    ctx.fillStyle = pad.color;
    ctx.fillRect(0, y, width, h - 2);
    ctx.fillStyle = '#151515';
    ctx.font = '24px monospace';
    row.formula.forEach((line, i) => ctx.fillText(line, padding, y + 34 + i * 32));
    if (row.line.note) {
      ctx.fillStyle = '#777';
      ctx.font = '17px sans-serif';
      row.note.forEach((line, i) =>
        ctx.fillText(line, padding, y + 34 + row.formula.length * 32 + i * 24),
      );
    }
    const result = calculate(row.line.expression);
    ctx.textAlign = 'right';
    ctx.fillStyle = result.error ? '#b03535' : '#111';
    ctx.font = '26px monospace';
    ctx.fillText(result.error || '= ' + (result.result || ''), width - padding, y + h - 16);
    ctx.textAlign = 'left';
    y += h;
  }
  return canvas.toDataURL('image/png');
}
