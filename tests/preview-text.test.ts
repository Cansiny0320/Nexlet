import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vite-plus/test';
import { PreviewText } from '../src/renderer/PreviewText';

function previewRuns(text: string) {
  return renderToStaticMarkup(createElement(PreviewText, { text })).split(/<wbr\s*\/?>/);
}

it('短文本和纯 ASCII 预览保持单个文本节点', () => {
  for (const text of ['短文本 👩🏽‍💻', 'a'.repeat(200_000)]) {
    expect(previewRuns(text)).toEqual([text]);
  }
});

it('长文本分段保留组合字符和 emoji，连续长单词也可换行', () => {
  for (const cluster of ['a\u0301', '👩🏽‍💻', '🇨🇳', 'क्‍ष']) {
    const text = cluster.repeat(5000);
    const runs = previewRuns(text);
    expect(runs.length).toBeGreaterThan(1);
    expect(runs.join('')).toBe(text);
    for (const run of runs) expect(run.length % cluster.length).toBe(0);
  }
});

it('中英文段落优先在空白处换行，不拆分相邻单词', () => {
  const text = 'Nexlet 剪贴板 clipboard history and preview '.repeat(500);
  const runs = previewRuns(text);
  expect(runs.join('')).toBe(text);
  for (const run of runs.slice(0, -1)) expect(run.endsWith(' ')).toBe(true);
});
