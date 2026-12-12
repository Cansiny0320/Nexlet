import type { FileResult } from './everything';

const fileNames = new Intl.Collator(undefined, { numeric: true });

export function compareFileResults(a: FileResult, b: FileResult) {
  return Number(b.directory) - Number(a.directory) || fileNames.compare(a.name, b.name);
}
