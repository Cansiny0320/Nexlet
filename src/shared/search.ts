import { formatLocale } from './i18n';
import { pinyin } from 'pinyin-pro';
import type { Command } from './types';

const cache = new Map<string, string[]>();
function terms(command: Command): string[] {
  const key = command.name + '\0' + command.keywords.join('\0');
  const found = cache.get(key);
  if (found) return found;
  const result = [
    ...new Set(
      [command.name, ...command.keywords].flatMap((value) => {
        const normalized = value.toLowerCase();
        const variants = [normalized, normalized.replace(/\s/g, '')];
        if (/\p{Script=Han}/u.test(value)) {
          variants.push(
            pinyin(value, { toneType: 'none', type: 'array' })
              .join('')
              .toLowerCase()
              .replace(/\s/g, ''),
          );
          variants.push(
            pinyin(value, { pattern: 'first', type: 'array' })
              .join('')
              .toLowerCase()
              .replace(/\s/g, ''),
          );
        }
        return variants;
      }),
    ),
  ];
  if (cache.size > 10_000) cache.clear();
  cache.set(key, result);
  return result;
}
const latinToken = /^[a-z]{4,32}$/;
/** One edit or adjacent transposition, only for longer Latin tokens. */
function near(word: string, value: string): boolean {
  if (word[0] !== value[0] || Math.abs(word.length - value.length) > 1 || !latinToken.test(value))
    return false;
  let i = 0,
    j = 0,
    edits = 0;
  while (i < word.length && j < value.length) {
    if (word[i] === value[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (word.length === value.length) {
      if (word[i] === value[j + 1] && word[i + 1] === value[j]) {
        i += 2;
        j += 2;
      } else {
        i++;
        j++;
      }
    } else if (word.length > value.length) i++;
    else j++;
  }
  return edits + Number(i < word.length || j < value.length) <= 1;
}
function nearToken(word: string, value: string) {
  if (!/\s/.test(value)) return near(word, value);
  return value.split(/\s+/).some((token) => near(word, token));
}
export function searchCommands(
  commands: Command[],
  query: string,
  recent: string[] = [],
  limit = 60,
  preferences: Record<string, number> = {},
): Command[] {
  const words = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => ({ word, fuzzy: latinToken.test(word) }));
  if (!words.length) return [];
  const ranked: { command: Command; score: number; tier: number }[] = [];
  for (const command of commands) {
    const variants = terms(command);
    let score = 0,
      tier = 3;
    for (const { word, fuzzy } of words) {
      let best = -1,
        position = 0;
      for (let i = 0; i < variants.length; i++) {
        const value = variants[i];
        if (value === word) {
          best = 3;
          position = i;
          break;
        }
        if (best < 2 && value.startsWith(word)) best = 2;
        else if (best < 1 && value.includes(word)) best = 1;
        else if (best < 0 && fuzzy && nearToken(word, value)) best = 0;
        else continue;
        position = i;
      }
      tier = Math.min(tier, best);
      if (tier < 0) break;
      score += (best + 1) * 300 - Math.min(position, 8) * 10;
    }
    if (tier < 0) continue;
    const position = recent.indexOf(command.id);
    if (position >= 0) score += Math.max(0, 20 - position);
    score += Math.min(80, Math.max(0, preferences[command.id] || 0));
    ranked.push({ command, tier, score });
  }
  if (ranked.length > 1) {
    const { compare } = new Intl.Collator(formatLocale());
    ranked.sort(
      (a, b) => b.tier - a.tier || b.score - a.score || compare(a.command.name, b.command.name),
    );
  }
  return ranked.slice(0, limit).map((item) => item.command);
}
export function prepareHighlightQuery(query: string) {
  const compact = query.trim().toLowerCase();
  return { compact, words: new Set(compact.split(/\s+/)) };
}
export function highlightRanges(
  value: string,
  query: string | ReturnType<typeof prepareHighlightQuery>,
): [number, number][] {
  const { compact, words } = typeof query === 'string' ? prepareHighlightQuery(query) : query;
  if (!compact) return [];
  const normalized = value.toLowerCase(),
    ranges: [number, number][] = [];
  for (const word of words) {
    let start = normalized.indexOf(word);
    while (start >= 0) {
      ranges.push([start, start + word.length]);
      start = normalized.indexOf(word, start + word.length);
    }
  }
  if (!ranges.length) {
    if (/\p{Script=Han}/u.test(value)) {
      const full = pinyin(value, { toneType: 'none', type: 'array' }).join('').toLowerCase();
      const initials = pinyin(value, { pattern: 'first', type: 'array' }).join('').toLowerCase();
      if (full.includes(compact) || initials.includes(compact)) return [[0, value.length]];
    }
    if (latinToken.test(compact) && nearToken(compact, normalized)) return [[0, value.length]];
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push(range);
  }
  return merged;
}
