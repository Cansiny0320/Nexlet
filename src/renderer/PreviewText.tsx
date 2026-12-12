import { memo, type ReactNode } from 'react';

const runLength = 2048;

export const PreviewText = memo(function PreviewText({ text }: { text: string }) {
  if (text.length < runLength * 2 || !/[\u0080-\uffff]/.test(text)) return text;
  // Bound mixed-font layout work without adding characters to copied text.
  const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text);
  const parts: ReactNode[] = [];
  let start = 0;
  while (start + runLength < text.length) {
    const target = start + runLength;
    const space = text.slice(target, target + 80).search(/[ \t\r\n]/);
    const character = characters.containing(target + Math.max(0, space))!;
    const end = character.index + character.segment.length;
    if (end === text.length) break;
    parts.push(text.slice(start, end), <wbr key={end} />);
    start = end;
  }
  parts.push(text.slice(start));
  return parts;
});
