import { tagKey, type SavedLink } from '../../saved-link';

/**
 * The form search compares: trimmed, with letter case folded as for tag names and the Unicode spelling made canonical
 * (NFC), so `é` typed as one character or as `e` plus an accent is the same text. Accented letters with a single-
 * character form stay distinct from their base letter: `cafe` does not find `Café`.
 */
export function searchKey(text: string): string {
  return tagKey(text).normalize('NFC');
}

/**
 * Whether the link's URL, as stored and shown, or its manual title contains `queryKey`, a key from `searchKey`. Tags
 * and read or archived status play no part. An empty key matches every link.
 */
export function matchesSearch(link: SavedLink, queryKey: string): boolean {
  if (queryKey === '') {
    return true;
  }
  return searchKey(link.url).includes(queryKey) || (link.title !== null && searchKey(link.title).includes(queryKey));
}
