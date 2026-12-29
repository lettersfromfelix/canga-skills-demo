import { normalizeHttpUrl } from './url';

/**
 * A link the person saved to read later.
 *
 * - `url` is an absolute http(s) URL in the form `normalizeHttpUrl` returns; two links with the same normalized URL
 *   are the same link, so only one is kept.
 * - `title` is optional; a blank title is stored as `null`.
 * - `createdAt` is when the link was saved, in whole milliseconds since 1970. Each new link gets a later time than
 *   every link before it, and lists show the newest first.
 * - `read` marks the link as read. `archived` moves it from Active to Archived; archiving is not deletion.
 * - `tags` are trimmed tag names, no two differing only in letter case. A tag exists only while some link has it.
 */
export interface SavedLink {
  readonly id: string;
  readonly url: string;
  readonly title: string | null;
  readonly createdAt: number;
  readonly read: boolean;
  readonly archived: boolean;
  readonly tags: readonly string[];
}

export function normalizeTitle(title: string | null | undefined): string | null {
  const trimmed = title?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

/**
 * Simple case folds from Unicode 18.0 CaseFolding.txt (statuses C and S) that `foldCase` cannot derive from the
 * runtime's case mappings: one ligature, and capital letters newer than the runtime's Unicode data.
 */
const MISSING_FOLDS = new Map<string, string>([
  ['\u{A7DD}', '\u{0277}'], ['\u{A7E2}', '\u{027C}'], ['\u{AB6C}', '\u{AB4B}'], ['\u{AB6D}', '\u{AB4C}'],
  ['\u{FB05}', '\u{FB06}'], ['\u{1DF95}', '\u{00DF}'], ['\u{1DF40}', '\u{1DF41}'], ['\u{1DF48}', '\u{1DF49}'],
  ['\u{1DF4A}', '\u{1DF4B}'], ['\u{1DF4D}', '\u{1DF4E}'], ['\u{1DF51}', '\u{1DF52}'], ['\u{1DF68}', '\u{1DF69}'],
  ['\u{1DF6A}', '\u{1DF6B}'], ['\u{1DF6C}', '\u{1DF6D}'], ['\u{1DF6E}', '\u{1DF6F}'], ['\u{1DF72}', '\u{1DF73}'],
  ['\u{1DF74}', '\u{1DF75}'], ['\u{1DF76}', '\u{1DF77}'], ['\u{1DF78}', '\u{1DF79}'], ['\u{1DF7A}', '\u{1DF7B}'],
  ['\u{1DF7C}', '\u{1DF7D}'], ['\u{1DF7E}', '\u{1DF7F}'],
]);

/**
 * Case-folds one character per Unicode simple case folding: `ς` and `ſ` match `σ` and `s`, `ẞ` matches `ß`, and
 * dotless `ı` stays apart from `i`.
 */
function foldCase(char: string): string {
  const missing = MISSING_FOLDS.get(char);
  if (missing !== undefined) return missing;
  const lower = char.toLowerCase();
  const upper = lower.toUpperCase();
  return lower === 'ı' || Array.from(upper).length !== 1 ? lower : upper.toLowerCase();
}

/**
 * The key under which two tag names count as the same tag: the trimmed name as a Unicode canonical caseless match
 * key, NFD(fold(NFD(name))), so `Café` matches `CAFE\u0301` and `ǰ` matches `J\u030C`.
 */
export function tagKey(name: string): string {
  return Array.from(name.trim().normalize('NFD'), foldCase).join('').normalize('NFD');
}

/** Trims tag names, drops empty ones, and keeps the first spelling of names that differ only in letter case. */
export function normalizeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const tag of tags) {
    const name = tag.trim();
    const key = tagKey(name);
    if (name !== '' && !seen.has(key)) {
      seen.add(key);
      result.push(name);
    }
  }
  return result;
}

function isStringArray(value: unknown): value is string[] {
  // Array.from turns the holes of a sparse array into `undefined`, which `every` alone would skip.
  return Array.isArray(value) && Array.from(value).every((item) => typeof item === 'string');
}

/**
 * Returns the Saved Link in a value read back from storage, or `null` if the value breaks the rules above.
 * Stored data can be edited outside the app, so it is checked again rather than trusted.
 */
export function parseSavedLink(value: unknown): SavedLink | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const { id, url, title, createdAt, read, archived, tags } = value as Record<string, unknown>;
  if (typeof id !== 'string' || id === '' || typeof url !== 'string') {
    return null;
  }
  const normalized = normalizeHttpUrl(url);
  if (!normalized.ok || normalized.url !== url) {
    return null;
  }
  if (
    (title !== null && typeof title !== 'string') ||
    typeof createdAt !== 'number' ||
    !Number.isSafeInteger(createdAt) ||
    typeof read !== 'boolean' ||
    typeof archived !== 'boolean' ||
    !isStringArray(tags)
  ) {
    return null;
  }
  return { id, url, title: normalizeTitle(title), createdAt, read, archived, tags: normalizeTags(tags) };
}
