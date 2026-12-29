import { normalizeHttpUrl, type UrlRejection } from './url';
import { normalizeTags, normalizeTitle, parseSavedLink, type SavedLink } from './saved-link';

const DATABASE_NAME = 'reading-list';
const DATABASE_VERSION = 1;
const STORE = 'savedLinks';
const URL_INDEX = 'url';
const CREATED_AT_INDEX = 'createdAt';

export interface NewSavedLink {
  readonly url: string;
  readonly title?: string | null;
  readonly tags?: readonly string[];
}

/** The fields to change. A field left out keeps its stored value; `title: null` or a blank title clears it. */
export interface SavedLinkChanges {
  readonly url?: string;
  readonly title?: string | null;
  readonly read?: boolean;
  readonly archived?: boolean;
  readonly tags?: readonly string[];
}

type DuplicateResult = {
  readonly ok: false;
  readonly reason: 'duplicate';
  readonly message: string;
  readonly existing: SavedLink;
};

export type AddResult =
  | { readonly ok: true; readonly link: SavedLink }
  | { readonly ok: false; readonly reason: UrlRejection; readonly message: string }
  | DuplicateResult;

export type UpdateResult = AddResult | { readonly ok: false; readonly reason: 'not-found'; readonly message: string };

/**
 * Saved Links stored in this browser's IndexedDB. `add` and `update` refuse an invalid URL and a URL that another
 * link already has once normalized, returning `ok: false` with a message to show. `list` returns Active and Archived
 * links together, newest first, and leaves out stored records that break the Saved Link rules.
 *
 * Every method can also reject, and a rejected write saved nothing: with `InvalidStateError` after this connection
 * closed itself because a newer version of the app opened the database in another tab (ask the person to reload),
 * with `QuotaExceededError` when the browser's storage is full, or with another IndexedDB error.
 */
export interface SavedLinkRepository {
  add(input: NewSavedLink): Promise<AddResult>;
  update(id: string, changes: SavedLinkChanges): Promise<UpdateResult>;
  list(): Promise<SavedLink[]>;
  close(): void;
}

export interface SavedLinkRepositoryOptions {
  /** The IndexedDB to use; defaults to the browser's `indexedDB`. */
  readonly factory?: IDBFactory;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

/**
 * Runs `work` in one transaction and resolves only after the transaction commits. `work` must await nothing but
 * IndexedDB requests, or the transaction commits early. If `work` throws, the transaction is aborted.
 */
async function inTransaction<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => Promise<T>,
): Promise<T> {
  const tx = db.transaction(STORE, mode);
  const committed = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new DOMException('The transaction was aborted.', 'AbortError'));
  });
  committed.catch(() => undefined);
  try {
    const result = await work(tx.objectStore(STORE));
    await committed;
    return result;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      // The transaction has already finished or aborted.
    }
    await committed.catch(() => undefined);
    throw error;
  }
}

async function findDuplicate(store: IDBObjectStore, url: string, ownId?: string): Promise<DuplicateResult | null> {
  const key = await request(store.index(URL_INDEX).getKey(url));
  if (key === undefined || key === ownId) {
    return null;
  }
  const raw: unknown = await request(store.get(key));
  const existing = parseSavedLink(raw);
  if (existing === null) {
    throw new Error('A saved link with this URL exists but cannot be read.');
  }
  return { ok: false, reason: 'duplicate', message: 'This link is already saved.', existing };
}

/** A time later than every stored link's, so the newest link always lists first, even if the clock goes back. */
async function nextCreatedAt(store: IDBObjectStore): Promise<number> {
  const range = IDBKeyRange.upperBound(Number.MAX_SAFE_INTEGER);
  const cursor = await request(store.index(CREATED_AT_INDEX).openKeyCursor(range, 'prev'));
  const latest = cursor?.key;
  const now = Date.now();
  const createdAt = typeof latest === 'number' ? Math.max(now, Math.floor(latest) + 1) : now;
  if (!Number.isSafeInteger(createdAt)) {
    throw new Error('Cannot choose a save time for this link.');
  }
  return createdAt;
}

function newestFirst(a: SavedLink, b: SavedLink): number {
  if (a.createdAt !== b.createdAt) {
    return b.createdAt - a.createdAt;
  }
  if (a.id === b.id) {
    return 0;
  }
  return a.id < b.id ? 1 : -1;
}

function createRepository(db: IDBDatabase): SavedLinkRepository {
  return {
    async add(input) {
      const normalized = normalizeHttpUrl(input.url);
      if (!normalized.ok) {
        return normalized;
      }
      return await inTransaction(db, 'readwrite', async (store): Promise<AddResult> => {
        const duplicate = await findDuplicate(store, normalized.url);
        if (duplicate !== null) {
          return duplicate;
        }
        const link: SavedLink = {
          id: crypto.randomUUID(),
          url: normalized.url,
          title: normalizeTitle(input.title),
          createdAt: await nextCreatedAt(store),
          read: false,
          archived: false,
          tags: normalizeTags(input.tags ?? []),
        };
        await request(store.add(link));
        return { ok: true, link };
      });
    },

    async update(id, changes) {
      let url: string | undefined;
      if (changes.url !== undefined) {
        const normalized = normalizeHttpUrl(changes.url);
        if (!normalized.ok) {
          return normalized;
        }
        url = normalized.url;
      }
      return await inTransaction(db, 'readwrite', async (store): Promise<UpdateResult> => {
        const raw: unknown = await request(store.get(id));
        const stored = parseSavedLink(raw);
        if (stored === null) {
          return { ok: false, reason: 'not-found', message: 'This link no longer exists.' };
        }
        if (url !== undefined && url !== stored.url) {
          const duplicate = await findDuplicate(store, url, stored.id);
          if (duplicate !== null) {
            return duplicate;
          }
        }
        const link: SavedLink = {
          id: stored.id,
          url: url ?? stored.url,
          title: changes.title === undefined ? stored.title : normalizeTitle(changes.title),
          createdAt: stored.createdAt,
          read: changes.read ?? stored.read,
          archived: changes.archived ?? stored.archived,
          tags: changes.tags === undefined ? stored.tags : normalizeTags(changes.tags),
        };
        await request(store.put(link));
        return { ok: true, link };
      });
    },

    async list() {
      const rows: unknown[] = await inTransaction(db, 'readonly', (store) => request(store.getAll()));
      return rows
        .map((row) => parseSavedLink(row))
        .filter((link): link is SavedLink => link !== null)
        .sort(newestFirst);
    },

    close() {
      db.close();
    },
  };
}

/** Opens the reading list's database, creating it on first use. */
export async function openSavedLinkRepository(options: SavedLinkRepositoryOptions = {}): Promise<SavedLinkRepository> {
  const open = (options.factory ?? indexedDB).open(DATABASE_NAME, DATABASE_VERSION);
  open.onupgradeneeded = (event) => {
    if (event.oldVersion < 1) {
      const store = open.result.createObjectStore(STORE, { keyPath: 'id' });
      store.createIndex(URL_INDEX, 'url', { unique: true });
      store.createIndex(CREATED_AT_INDEX, 'createdAt');
    }
  };
  const db = await request(open);
  // Let a newer version of the app in another tab upgrade the database; this connection then rejects further use.
  db.onversionchange = () => db.close();
  return createRepository(db);
}
