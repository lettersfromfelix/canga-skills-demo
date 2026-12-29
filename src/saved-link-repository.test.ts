import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedLink } from './saved-link';
import { openSavedLinkRepository, type SavedLinkRepository } from './saved-link-repository';

type Uuid = ReturnType<typeof crypto.randomUUID>;

function id(n: number): Uuid {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

let factory: IDBFactory;
let opened: { close(): void }[] = [];

async function open(): Promise<SavedLinkRepository> {
  const repository = await openSavedLinkRepository({ factory });
  opened.push(repository);
  return repository;
}

/** Writes records straight into the store, as someone editing IndexedDB in the developer tools could. */
async function putRaw(...records: unknown[]): Promise<void> {
  const db = await request(factory.open('reading-list', 1));
  opened.push(db);
  const tx = db.transaction('savedLinks', 'readwrite');
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
  });
  for (const record of records) {
    tx.objectStore('savedLinks').put(record);
  }
  await done;
  db.close();
}

function link(n: number, fields: Partial<SavedLink> = {}): SavedLink {
  return {
    id: id(n),
    url: `https://example.com/${n}`,
    title: null,
    createdAt: 1000,
    read: false,
    archived: false,
    tags: [],
    ...fields,
  };
}

beforeEach(() => {
  factory = new IDBFactory();
  vi.spyOn(Date, 'now').mockReturnValue(1000);
  let next = 0;
  vi.spyOn(crypto, 'randomUUID').mockImplementation(() => id(++next));
});

afterEach(() => {
  for (const connection of opened) {
    connection.close();
  }
  opened = [];
  vi.restoreAllMocks();
});

describe('saved link repository', () => {
  it('keeps every field of a saved link across a reload', async () => {
    const repository = await open();
    await repository.add({ url: ' https://Example.com/a ', title: ' Read later ', tags: ['news', 'Long read'] });
    await repository.update(id(1), { read: true, archived: true });
    repository.close();

    const reloaded = await open();

    expect(await reloaded.list()).toEqual([
      {
        id: id(1),
        url: 'https://example.com/a',
        title: 'Read later',
        createdAt: 1000,
        read: true,
        archived: true,
        tags: ['news', 'Long read'],
      },
    ]);
  });

  it('adds a link unread and not archived, with its URL, title and tags normalized', async () => {
    const repository = await open();

    const result = await repository.add({
      url: 'HTTPS://Example.com',
      title: '   ',
      tags: [' Rust ', 'rust', '', 'Web'],
    });

    const expected = link(1, { url: 'https://example.com/', tags: ['Rust', 'Web'] });
    expect(result).toEqual({ ok: true, link: expected });
    expect(await repository.list()).toEqual([expected]);
  });

  it('treats tag names that differ only in letter case as one tag, in any script', async () => {
    const repository = await open();

    const result = await repository.add({
      url: 'https://example.com/',
      tags: ['Σ', 'ς', 'σ', 'ẞ', 'ß', 'Café', 'CAFE\u0301', 'kir', 'kır', 'KIR'],
    });

    expect(result).toEqual({
      ok: true,
      link: link(1, { url: 'https://example.com/', tags: ['Σ', 'ẞ', 'Café', 'kir', 'kır'] }),
    });
  });

  it('refuses an invalid URL and saves nothing', async () => {
    const repository = await open();

    expect(await repository.add({ url: 'javascript:alert(1)' })).toEqual({
      ok: false,
      reason: 'unsupported-scheme',
      message: 'Only http:// and https:// links can be saved.',
    });
    expect(await repository.add({ url: '  ' })).toEqual({ ok: false, reason: 'empty', message: 'Enter a URL.' });
    expect(await repository.list()).toEqual([]);
  });

  it('refuses a URL that is already saved once normalized, and returns the saved link', async () => {
    const repository = await open();
    await repository.add({ url: 'https://example.com/', title: 'First' });

    const result = await repository.add({ url: 'HTTPS://EXAMPLE.COM', title: 'Second' });

    const first = link(1, { url: 'https://example.com/', title: 'First' });
    expect(result).toEqual({ ok: false, reason: 'duplicate', message: 'This link is already saved.', existing: first });
    expect(await repository.list()).toEqual([first]);
  });

  it('keeps the other fields when marking read, archiving, restoring and editing', async () => {
    const repository = await open();
    await repository.add({ url: 'https://example.com/1', title: 'Title', tags: ['a'] });

    expect(await repository.update(id(1), { read: true })).toEqual({
      ok: true,
      link: link(1, { title: 'Title', tags: ['a'], read: true }),
    });
    expect(await repository.update(id(1), { archived: true })).toEqual({
      ok: true,
      link: link(1, { title: 'Title', tags: ['a'], read: true, archived: true }),
    });
    expect(await repository.list()).toEqual([link(1, { title: 'Title', tags: ['a'], read: true, archived: true })]);
    expect(await repository.update(id(1), { archived: false })).toEqual({
      ok: true,
      link: link(1, { title: 'Title', tags: ['a'], read: true }),
    });
    expect(await repository.update(id(1), { title: ' New title ' })).toEqual({
      ok: true,
      link: link(1, { title: 'New title', tags: ['a'], read: true }),
    });
    expect(await repository.update(id(1), { tags: ['b', ' B ', 'c'] })).toEqual({
      ok: true,
      link: link(1, { title: 'New title', tags: ['b', 'c'], read: true }),
    });
    expect(await repository.update(id(1), { title: null })).toEqual({
      ok: true,
      link: link(1, { tags: ['b', 'c'], read: true }),
    });
    expect(await repository.list()).toEqual([link(1, { tags: ['b', 'c'], read: true })]);
  });

  it('lists the newest link first, even when saves share a millisecond or the clock goes back', async () => {
    const repository = await open();
    await repository.add({ url: 'https://example.com/1' });
    await repository.add({ url: 'https://example.com/2' });
    await repository.add({ url: 'https://example.com/3' });
    vi.spyOn(Date, 'now').mockReturnValue(500);
    await repository.add({ url: 'https://example.com/4' });

    await repository.update(id(1), { read: true });

    expect(await repository.list()).toEqual([
      link(4, { createdAt: 1003 }),
      link(3, { createdAt: 1002 }),
      link(2, { createdAt: 1001 }),
      link(1, { createdAt: 1000, read: true }),
    ]);
  });

  it('keeps one link when two tabs save the same URL at once', async () => {
    const tabA = await open();
    const tabB = await open();

    const results = await Promise.all([
      tabA.add({ url: 'https://example.com/' }),
      tabB.add({ url: 'HTTPS://example.com' }),
    ]);

    expect(results.map((result) => (result.ok ? 'saved' : result.reason)).sort()).toEqual(['duplicate', 'saved']);
    expect(await tabA.list()).toHaveLength(1);
  });

  it('gives links saved at once in two tabs different times', async () => {
    const tabA = await open();
    const tabB = await open();

    await Promise.all([tabA.add({ url: 'https://example.com/a' }), tabB.add({ url: 'https://example.com/b' })]);

    const times = (await tabA.list()).map((saved) => saved.createdAt);
    expect(times).toEqual([1001, 1000]);
  });

  it('keeps both changes when two tabs change different fields of a link at once', async () => {
    const tabA = await open();
    const tabB = await open();
    await tabA.add({ url: 'https://example.com/1' });

    await Promise.all([tabA.update(id(1), { read: true }), tabB.update(id(1), { archived: true })]);

    expect(await tabB.list()).toEqual([link(1, { read: true, archived: true })]);
  });

  it('normalizes a changed URL and refuses an invalid or already saved one', async () => {
    const repository = await open();
    await repository.add({ url: 'https://example.com/1' });
    await repository.add({ url: 'https://example.com/2' });

    expect(await repository.update(id(1), { url: ' HTTPS://EXAMPLE.com/new ' })).toEqual({
      ok: true,
      link: link(1, { url: 'https://example.com/new' }),
    });
    expect(await repository.update(id(1), { url: 'ftp://example.com/', read: true })).toEqual({
      ok: false,
      reason: 'unsupported-scheme',
      message: 'Only http:// and https:// links can be saved.',
    });
    expect(await repository.update(id(1), { url: 'https://EXAMPLE.com/2', read: true })).toEqual({
      ok: false,
      reason: 'duplicate',
      message: 'This link is already saved.',
      existing: link(2, { createdAt: 1001 }),
    });
    expect(await repository.update(id(1), { url: 'https://example.com/new', title: 'Same URL' })).toEqual({
      ok: true,
      link: link(1, { url: 'https://example.com/new', title: 'Same URL' }),
    });
    expect(await repository.list()).toEqual([
      link(2, { createdAt: 1001 }),
      link(1, { url: 'https://example.com/new', title: 'Same URL' }),
    ]);
  });

  it('reports a link that does not exist', async () => {
    const repository = await open();

    expect(await repository.update(id(9), { read: true })).toEqual({
      ok: false,
      reason: 'not-found',
      message: 'This link no longer exists.',
    });
    expect(await repository.list()).toEqual([]);
  });

  it('leaves out stored records that break the rules', async () => {
    const repository = await open();
    await repository.add({ url: 'https://example.com/1' });
    await putRaw(
      { ...link(2), url: 'javascript:alert(1)' },
      { ...link(3), read: 'yes' },
      { ...link(4), url: 'HTTPS://example.com/4' },
      { ...link(5), createdAt: 1.5 },
      { ...link(6), tags: ['a', 1] },
      { ...link(7), tags: new Array<string>(1) },
    );

    expect(await repository.list()).toEqual([link(1)]);
    expect(await repository.update(id(2), { read: true })).toEqual({
      ok: false,
      reason: 'not-found',
      message: 'This link no longer exists.',
    });
    await expect(repository.add({ url: 'https://example.com/3' })).rejects.toThrow(
      'A saved link with this URL exists but cannot be read.',
    );
  });

  it('keeps saving after stored records with out-of-range times', async () => {
    const repository = await open();
    await putRaw({ ...link(8), createdAt: Infinity }, { ...link(9), createdAt: 2 ** 53 });

    const result = await repository.add({ url: 'https://example.com/1' });
    repository.close();
    const reloaded = await open();

    expect(result).toEqual({ ok: true, link: link(1) });
    expect(await reloaded.list()).toEqual([link(1)]);
  });

  it('refuses to save when no later time can be chosen, and saves nothing', async () => {
    const repository = await open();
    const latest = link(9, { createdAt: Number.MAX_SAFE_INTEGER });
    await putRaw(latest);

    await expect(repository.add({ url: 'https://example.com/1' })).rejects.toThrow(
      'Cannot choose a save time for this link.',
    );
    expect(await repository.list()).toEqual([latest]);
  });

  it('rejects a failed write and saves nothing', async () => {
    const repository = await open();
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(id(1));
    await repository.add({ url: 'https://example.com/1' });

    await expect(repository.add({ url: 'https://example.com/2' })).rejects.toMatchObject({
      name: 'ConstraintError',
    });
    expect(await repository.list()).toEqual([link(1)]);
  });

  it('rejects a write whose transaction aborts after the write itself succeeded, and saves nothing', async () => {
    const repository = await open();
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      const req = this.put(value, key);
      req.addEventListener('success', () => this.transaction.abort());
      return req;
    });

    await expect(repository.add({ url: 'https://example.com/1' })).rejects.toMatchObject({ name: 'AbortError' });
    expect(await repository.list()).toEqual([]);
  });

  it('closes itself when a newer version opens the database, then rejects further use', async () => {
    const repository = await open();

    const newer = await request(factory.open('reading-list', 2));
    opened.push(newer);

    await expect(repository.list()).rejects.toMatchObject({ name: 'InvalidStateError' });
  });
});
