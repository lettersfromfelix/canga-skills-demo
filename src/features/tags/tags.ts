import { tagKey } from '../../saved-link';

/** A tag as the filter shows it: its matching key and the spelling the list uses for it. */
export interface TagEntry {
  readonly key: string;
  readonly name: string;
}

export type AddTagResult =
  | { readonly ok: true; readonly name: string; readonly tags: readonly string[] }
  | { readonly ok: false; readonly reason: 'empty' }
  | { readonly ok: false; readonly reason: 'already-tagged'; readonly name: string };

/**
 * Maps each tag's key to the spelling met first, walking the tag lists in the order given (newest link first) and
 * each list in stored order. Blank names are skipped.
 */
export function collectTags(tagLists: Iterable<readonly string[]>): Map<string, string> {
  const known = new Map<string, string>();
  for (const tags of tagLists) {
    for (const tag of tags) {
      const name = tag.trim();
      const key = tagKey(name);
      if (name !== '' && !known.has(key)) {
        known.set(key, name);
      }
    }
  }
  return known;
}

/** The tags in alphabetical order, ignoring case and accents; ties are broken by key so the order is stable. */
export function sortTags(tags: ReadonlyMap<string, string>): TagEntry[] {
  return Array.from(tags, ([key, name]) => ({ key, name })).sort(
    (a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );
}

/**
 * Adds the typed name to a link's tags. A name that matches a tag used anywhere takes that tag's spelling, so one
 * tag never shows up under two spellings.
 */
export function addTag(tags: readonly string[], input: string, known: ReadonlyMap<string, string>): AddTagResult {
  const typed = input.trim();
  if (typed === '') {
    return { ok: false, reason: 'empty' };
  }
  const key = tagKey(typed);
  const existing = tags.find((tag) => tagKey(tag) === key);
  if (existing !== undefined) {
    return { ok: false, reason: 'already-tagged', name: existing };
  }
  const name = known.get(key) ?? typed;
  return { ok: true, name, tags: [...tags, name] };
}

/** The tags without the one that matches `name`, in their order. */
export function removeTag(tags: readonly string[], name: string): string[] {
  const key = tagKey(name);
  return tags.filter((tag) => tagKey(tag) !== key);
}

/** True when the tags include every selected key; an empty selection matches any tags. */
export function hasAllTags(tags: readonly string[], selected: ReadonlySet<string>): boolean {
  if (selected.size === 0) {
    return true;
  }
  const keys = new Set(tags.map(tagKey));
  for (const key of selected) {
    if (!keys.has(key)) {
      return false;
    }
  }
  return true;
}
