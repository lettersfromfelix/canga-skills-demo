import { tagKey, type SavedLink } from '../../saved-link';

/**
 * The form search compares: trimmed, with letter case folded as for tag names and the Unicode spelling made canonical
 * (NFC), so `é` typed as one character or as `e` plus an accent is the same text. Accented letters with a single-
 * character form stay distinct from their base letter: `cafe` does not find `Café`.
 */
export function searchKey(text: string): string {
  return tagKey(text).normalize('NFC');
}

// Links are read-only, and every load or save brings new link objects, so each link's keys are folded once and reused
// while the person types.
const linkKeys = new WeakMap<SavedLink, readonly string[]>();

function keysOf(link: SavedLink): readonly string[] {
  let keys = linkKeys.get(link);
  if (keys === undefined) {
    keys = link.title === null ? [searchKey(link.url)] : [searchKey(link.url), searchKey(link.title)];
    linkKeys.set(link, keys);
  }
  return keys;
}

/**
 * Whether the link's URL, as stored and shown, or its manual title contains `queryKey`, a key from `searchKey`. Tags
 * and read or archived status play no part. An empty key matches every link.
 */
export function matchesSearch(link: SavedLink, queryKey: string): boolean {
  return queryKey === '' || keysOf(link).some((key) => key.includes(queryKey));
}
