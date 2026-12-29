import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedLink } from '../saved-link';
import { openSavedLinkRepository, type AddResult, type SavedLinkRepository } from '../saved-link-repository';
import { normalizeHttpUrl } from '../url';
import type { ListFeatureFactory, ListShellHost } from './feature';
import { mountReadingList, startReadingList } from './list-shell';

const LOAD_FAILED = 'The list could not be loaded. Reload the page to try again.';

let factory: IDBFactory;
let opened: { close(): void }[] = [];
let root: HTMLDivElement;

async function open(): Promise<SavedLinkRepository> {
  const repository = await openSavedLinkRepository({ factory });
  opened.push(repository);
  return repository;
}

async function mount(
  features: readonly ListFeatureFactory[] = [],
  repository?: SavedLinkRepository,
): Promise<SavedLinkRepository> {
  const used = repository ?? (await open());
  await mountReadingList(root, used, features);
  return used;
}

function link(n: number, fields: Partial<SavedLink> = {}): SavedLink {
  return {
    id: `id-${n}`,
    url: `https://example.com/${n}`,
    title: null,
    createdAt: 1000 + n,
    read: false,
    archived: false,
    tags: [],
    ...fields,
  };
}

function stubRepository(overrides: Partial<SavedLinkRepository>): SavedLinkRepository {
  return {
    add: () => Promise.reject(new Error('add not stubbed')),
    update: () => Promise.reject(new Error('update not stubbed')),
    list: () => Promise.resolve([]),
    close: () => undefined,
    ...overrides,
  };
}

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void; reject(error: unknown): void } {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function get<T extends Element>(selector: string, from: ParentNode = root): T {
  const found = from.querySelector<T>(selector);
  if (found === null) {
    throw new Error(`Nothing matches ${selector}`);
  }
  return found;
}

const urlInput = () => get<HTMLInputElement>('#link-url');
const titleInput = () => get<HTMLInputElement>('#link-title');
const form = () => get<HTMLFormElement>('form');
const fieldMessage = () => get<HTMLElement>('#link-url-message');
const saveAlert = () => get<HTMLElement>('#save-alert');
const loadAlert = () => get<HTMLElement>('#load-alert');
const statusLine = () => get<HTMLElement>('[role="status"]');
const emptyTitle = () => (get<HTMLElement>('.empty-state').hidden ? null : get<HTMLElement>('.empty-title').textContent);

function rowTitles(): string[] {
  return Array.from(root.querySelectorAll('.link-row .link-title'), (anchor) => anchor.textContent);
}

function rowFor(text: string): HTMLLIElement {
  const row = Array.from(root.querySelectorAll<HTMLLIElement>('.link-row')).find(
    (candidate) => get('.link-title', candidate).textContent === text,
  );
  if (row === undefined) {
    throw new Error(`No row shows ${text}`);
  }
  return row;
}

const editButton = (row: HTMLElement) => get<HTMLButtonElement>('[data-action="edit"]', row);
const titleLink = (row: HTMLElement) => get<HTMLAnchorElement>('[data-action="open"]', row);

function showSavedLink(): HTMLButtonElement {
  const button = Array.from(root.querySelectorAll('button')).find((candidate) => candidate.textContent === 'Show saved link');
  if (button === undefined) {
    throw new Error('No Show saved link button');
  }
  return button;
}

function pressEscape(): void {
  urlInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
}

async function settled(): Promise<void> {
  await vi.waitFor(() => expect(form().hasAttribute('aria-busy')).toBe(false));
}

async function submit(url: string, title = ''): Promise<void> {
  urlInput().value = url;
  titleInput().value = title;
  get<HTMLButtonElement>('button[type="submit"]').click();
  await settled();
}

let fetchSpy: ReturnType<typeof vi.spyOn>;
let xhrSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  factory = new IDBFactory();
  root = document.createElement('div');
  document.body.append(root);
  fetchSpy = vi.spyOn(globalThis, 'fetch');
  xhrSpy = vi.spyOn(XMLHttpRequest.prototype, 'open');
});

afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(xhrSpy).not.toHaveBeenCalled();
  root.remove();
  for (const connection of opened) {
    connection.close();
  }
  opened = [];
  vi.restoreAllMocks();
});

describe('saving and listing links', () => {
  it('shows a new list as empty', async () => {
    await mount();
    expect(emptyTitle()).toBe('Your reading list is empty.');
    expect(rowTitles()).toEqual([]);
  });

  it('saves a link and shows its title, newest first, with the URL beside it', async () => {
    const repository = await mount();
    await submit(' https://Example.com/a ', ' First ');

    expect(rowTitles()).toEqual(['First']);
    const row = rowFor('First');
    expect(get<HTMLAnchorElement>('a', row).href).toBe('https://example.com/a');
    expect(get<HTMLAnchorElement>('a', row).rel).toBe('noopener noreferrer');
    expect(get<HTMLAnchorElement>('a', row).target).toBe('_blank');
    expect(get('.link-url', row).textContent).toBe('https://example.com/a');
    expect(emptyTitle()).toBeNull();
    expect(urlInput().value).toBe('');
    expect(titleInput().value).toBe('');
    expect(document.activeElement).toBe(urlInput());
    expect(statusLine().textContent).toBe('Saved “First”.');
    expect((await repository.list()).map((saved) => saved.url)).toEqual(['https://example.com/a']);

    await submit('https://example.com/b');
    expect(rowTitles()).toEqual(['https://example.com/b', 'First']);
    expect(rowFor('https://example.com/b').querySelector('.link-url')).toBeNull();
  });

  it('shows a title as text, never as markup', async () => {
    await mount();
    await submit('https://example.com/a', '<img src=x onerror=alert(1)>');
    expect(rowTitles()).toEqual(['<img src=x onerror=alert(1)>']);
    expect(root.querySelector('img')).toBeNull();
  });

  it.each(['example.com', 'javascript:alert(1)', ''])('refuses %j with an inline message', async (input) => {
    const repository = await mount();
    const expected = normalizeHttpUrl(input);
    if (expected.ok) {
      throw new Error('expected a rejected URL');
    }
    await submit(input, 'Kept');

    expect(fieldMessage().getAttribute('aria-live')).toBe('polite');
    expect(fieldMessage().textContent).toBe(expected.message);
    expect(urlInput().getAttribute('aria-invalid')).toBe('true');
    expect(urlInput().value).toBe(input);
    expect(titleInput().value).toBe('Kept');
    expect(document.activeElement).toBe(urlInput());
    expect(await repository.list()).toEqual([]);

    await submit('https://example.com/ok');
    expect(fieldMessage().textContent).toBe('');
    expect(urlInput().hasAttribute('aria-invalid')).toBe(false);
  });

  it('refuses pasted or dropped text that would put a line break or other hidden character inside the URL', async () => {
    await mount();
    function insert(type: 'paste' | 'drop', text: string): boolean {
      const event = new Event(type, { bubbles: true, cancelable: true });
      const data = { getData: (format: string) => (format === 'text/plain' ? text : '') };
      Object.defineProperty(event, type === 'paste' ? 'clipboardData' : 'dataTransfer', { value: data });
      urlInput().dispatchEvent(event);
      return event.defaultPrevented;
    }

    expect(insert('paste', 'https://example.com/a\n')).toBe(false);
    expect(fieldMessage().textContent).toBe('');

    expect(insert('paste', 'https://example.com/long-\npath')).toBe(true);
    expect(fieldMessage().textContent).toBe(
      'That text would put a line break or another hidden character inside the URL, so it was not added. ' +
        'Copy the link as one line and try again.',
    );
    expect(urlInput().hasAttribute('aria-invalid')).toBe(false);

    urlInput().value = 'https://example.com/path';
    urlInput().setSelectionRange(20, 20);
    expect(insert('paste', 'long-\n')).toBe(true);
    urlInput().setSelectionRange(24, 24);
    expect(insert('paste', '\n')).toBe(false);
    urlInput().select();
    expect(insert('paste', 'https://example.com/other\n')).toBe(false);
    expect(insert('drop', 'https://example.com/other\n')).toBe(true);

    await submit('https://example.com/a');
    expect(insert('drop', 'https://example.com/b\n')).toBe(false);
    expect(insert('drop', 'https://example.com/\tb')).toBe(true);
    expect(fieldMessage().textContent).toMatch(/^That text would put a line break/);
  });

  it('surfaces the existing link instead of saving a duplicate', async () => {
    const repository = await mount();
    await submit('https://example.com/a', 'First');
    await submit('https://example.com/b', 'Second');
    await submit('HTTPS://EXAMPLE.com/a');

    expect(rowTitles()).toEqual(['Second', 'First']);
    expect(fieldMessage().textContent).toBe('This link is already saved as “First”.');
    expect(urlInput().getAttribute('aria-invalid')).toBe('true');
    expect(urlInput().value).toBe('HTTPS://EXAMPLE.com/a');
    expect(rowFor('First').classList.contains('is-surfaced')).toBe(true);
    expect(rowFor('Second').classList.contains('is-surfaced')).toBe(false);
    expect(document.activeElement).toBe(urlInput());
    expect(await repository.list()).toHaveLength(2);

    expect(showSavedLink().hidden).toBe(false);
    showSavedLink().click();
    expect(document.activeElement).toBe(titleLink(rowFor('First')));

    await submit('https://example.com/c');
    expect(rowFor('First').classList.contains('is-surfaced')).toBe(false);
    expect(showSavedLink().hidden).toBe(true);
  });

  it('hides archived links from the default view', async () => {
    const repository = await open();
    const added = await repository.add({ url: 'https://example.com/a' });
    if (!added.ok) {
      throw new Error('setup failed');
    }
    await repository.update(added.link.id, { archived: true });
    await mount([], repository);

    expect(rowTitles()).toEqual([]);
    expect(emptyTitle()).toBe('No active links.');
  });
});

describe('editing links', () => {
  it('edits a link in place through the same form', async () => {
    const repository = await mount();
    await submit('https://example.com/a', 'First');
    await submit('https://example.com/b', 'Second');
    const [before] = (await repository.list()).filter((saved) => saved.title === 'First');

    editButton(rowFor('First')).click();
    expect(get('#link-form-heading').textContent).toBe('Edit link');
    expect(get('button[type="submit"]').textContent).toBe('Save changes');
    expect(urlInput().value).toBe('https://example.com/a');
    expect(titleInput().value).toBe('First');
    expect(document.activeElement).toBe(urlInput());

    urlInput().value = 'https://example.com/c';
    titleInput().value = 'Renamed';
    get<HTMLButtonElement>('button[type="submit"]').click();
    await settled();

    expect(rowTitles()).toEqual(['Second', 'Renamed']);
    expect(document.activeElement).toBe(editButton(rowFor('Renamed')));
    expect(statusLine().textContent).toBe('Changes saved.');
    expect(get('#link-form-heading').textContent).toBe('Save a link');
    expect(urlInput().value).toBe('');
    const after = (await repository.list()).find((saved) => saved.id === before?.id);
    expect(after).toMatchObject({ url: 'https://example.com/c', title: 'Renamed', createdAt: before?.createdAt });

    editButton(rowFor('Renamed')).click();
    titleInput().value = '';
    get<HTMLButtonElement>('button[type="submit"]').click();
    await settled();
    expect(rowTitles()).toEqual(['Second', 'https://example.com/c']);
  });

  it('saves nothing when nothing changed', async () => {
    const repository = await mount();
    await submit('https://example.com/a', 'First');
    const updateSpy = vi.spyOn(repository, 'update');

    editButton(rowFor('First')).click();
    get<HTMLButtonElement>('button[type="submit"]').click();
    await settled();

    expect(updateSpy).not.toHaveBeenCalled();
    expect(statusLine().textContent).toBe('No changes to save.');
    expect(get('#link-form-heading').textContent).toBe('Save a link');
    expect(document.activeElement).toBe(editButton(rowFor('First')));
  });

  it('refuses to edit a URL into another saved link', async () => {
    const repository = await mount();
    await submit('https://example.com/a', 'First');
    await submit('https://example.com/b', 'Second');
    const before = await repository.list();

    editButton(rowFor('Second')).click();
    urlInput().value = 'https://EXAMPLE.com/a';
    get<HTMLButtonElement>('button[type="submit"]').click();
    await settled();

    expect(fieldMessage().textContent).toBe('This link is already saved as “First”.');
    expect(rowFor('First').classList.contains('is-surfaced')).toBe(true);
    expect(get('#link-form-heading').textContent).toBe('Edit link');
    expect(await repository.list()).toEqual(before);

    editButton(rowFor('First')).click();
    expect(rowFor('First').classList.contains('is-surfaced')).toBe(false);
    expect(fieldMessage().textContent).toBe('');
    expect(showSavedLink().hidden).toBe(true);
  });

  it('leaves edit mode on Cancel or Escape without saving', async () => {
    const repository = await mount();
    await submit('https://example.com/a', 'First');
    const before = await repository.list();

    editButton(rowFor('First')).click();
    titleInput().value = 'Changed';
    get<HTMLButtonElement>('.form-actions button[type="button"]').click();
    expect(get('#link-form-heading').textContent).toBe('Save a link');
    expect(titleInput().value).toBe('');
    expect(get<HTMLButtonElement>('.form-actions button[type="button"]').hidden).toBe(true);
    expect(document.activeElement).toBe(editButton(rowFor('First')));

    editButton(rowFor('First')).click();
    titleInput().value = 'Changed';
    pressEscape();
    expect(get('#link-form-heading').textContent).toBe('Save a link');
    expect(document.activeElement).toBe(editButton(rowFor('First')));
    expect(await repository.list()).toEqual(before);
  });

  it('keeps a change another tab made to a field the form did not change', async () => {
    const repository = await mount();
    const otherTab = await open();
    await submit('https://example.com/a', 'First');
    const [saved] = await repository.list();
    if (saved === undefined) {
      throw new Error('setup failed');
    }

    editButton(rowFor('First')).click();
    await otherTab.update(saved.id, { url: 'https://example.com/moved' });
    titleInput().value = 'Renamed';
    get<HTMLButtonElement>('button[type="submit"]').click();
    await settled();

    expect(await otherTab.list()).toMatchObject([{ url: 'https://example.com/moved', title: 'Renamed' }]);
    expect(rowTitles()).toEqual(['Renamed']);
  });
});

describe('failures', () => {
  it.each([
    ['InvalidStateError', 'The reading list was opened in a newer version in another tab. Reload this page to keep saving.'],
    ['QuotaExceededError', "The browser's storage is full, so the change was not saved."],
    ['UnknownError', 'The change was not saved. Try again.'],
  ])('reports a rejected write (%s) and keeps the typed values', async (name, message) => {
    await mount([], stubRepository({ add: () => Promise.reject(new DOMException('failed', name)) }));
    await submit('https://example.com/a', 'First');

    expect(saveAlert().getAttribute('role')).toBe('alert');
    expect(saveAlert().hidden).toBe(false);
    expect(saveAlert().textContent).toBe(message);
    expect(urlInput().value).toBe('https://example.com/a');
    expect(titleInput().value).toBe('First');
  });

  it('says so when storage cannot be opened', async () => {
    await startReadingList(root, { open: () => Promise.reject(new Error('blocked')), features: [] });
    expect(get('[role="alert"]').textContent).toBe(
      "This browser could not open the reading list's storage, so links cannot be saved here. " +
        'Private windows or strict privacy settings can block it.',
    );
    expect(root.querySelector('form')).toBeNull();
  });

  it('starts the list once storage opens', async () => {
    await startReadingList(root, { open, features: [] });
    expect(emptyTitle()).toBe('Your reading list is empty.');
    await submit('https://example.com/a', 'First');
    expect(rowTitles()).toEqual(['First']);
  });

  it('keeps a committed save when the refresh after it fails', async () => {
    const reads = [Promise.resolve([]), Promise.reject(new Error('read failed'))];
    await mount(
      [],
      stubRepository({
        add: () => Promise.resolve<AddResult>({ ok: true, link: link(1, { title: 'First' }) }),
        list: () => reads.shift() ?? Promise.resolve([]),
      }),
    );
    await submit('https://example.com/1', 'First');

    expect(statusLine().textContent).toBe('Saved “First”.');
    expect(loadAlert().textContent).toBe(LOAD_FAILED);
    expect(urlInput().value).toBe('');
  });

  it('keeps reporting a failed read until a read succeeds', async () => {
    const reads = [Promise.reject(new Error('read failed')), Promise.resolve([link(1)])];
    await mount(
      [],
      stubRepository({
        add: (input) =>
          Promise.resolve<AddResult>(
            input.url === '' ? { ok: false, reason: 'empty', message: 'Enter a URL.' } : { ok: true, link: link(1) },
          ),
        list: () => reads.shift() ?? Promise.resolve([]),
      }),
    );
    expect(loadAlert().textContent).toBe(LOAD_FAILED);

    await submit('');
    expect(fieldMessage().textContent).toBe('Enter a URL.');
    expect(loadAlert().hidden).toBe(false);
    expect(loadAlert().textContent).toBe(LOAD_FAILED);

    await submit('https://example.com/1');
    expect(loadAlert().hidden).toBe(true);
    expect(rowTitles()).toEqual(['https://example.com/1']);
  });

  it('leaves focus where the person moved it while a save was pending', async () => {
    const pending = deferred<AddResult>();
    const search = document.createElement('input');
    await mount([() => ({ name: 'search', controls: search })], stubRepository({ add: () => pending.promise }));

    urlInput().value = 'https://example.com/1';
    urlInput().focus();
    get<HTMLButtonElement>('button[type="submit"]').click();
    search.focus();
    pending.resolve({ ok: true, link: link(1) });
    await settled();

    expect(statusLine().textContent).toBe('Saved “https://example.com/1”.');
    expect(document.activeElement).toBe(search);
  });

  it('lets only the newest read report', async () => {
    const slow = deferred<SavedLink[]>();
    const fast = deferred<SavedLink[]>();
    const reads = [Promise.resolve([link(1)]), slow.promise, fast.promise];
    let host: ListShellHost | undefined;
    await mount(
      [
        (given) => {
          host = given;
          return { name: 'capture' };
        },
      ],
      stubRepository({
        update: (id) => Promise.resolve({ ok: true, link: link(Number(id.slice(3)), { read: true }) }),
        list: () => reads.shift() ?? Promise.resolve([]),
      }),
    );

    const first = host?.update('id-1', { read: true });
    await vi.waitFor(() => expect(reads).toHaveLength(1));
    const second = host?.update('id-1', { read: true });
    await vi.waitFor(() => expect(reads).toHaveLength(0));
    fast.resolve([link(1, { title: 'Fresh' })]);
    await second;
    slow.reject(new Error('read failed'));
    await first;

    expect(rowTitles()).toEqual(['Fresh']);
    expect(loadAlert().hidden).toBe(true);
  });

  it('keeps a newer draft while a save is pending', async () => {
    const pending = deferred<AddResult>();
    let stored = [link(1, { title: 'One' })];
    await mount(
      [],
      stubRepository({
        add: () => pending.promise,
        list: () => Promise.resolve(stored),
      }),
    );

    urlInput().value = 'https://example.com/2';
    get<HTMLButtonElement>('button[type="submit"]').click();
    expect(form().getAttribute('aria-busy')).toBe('true');
    expect(urlInput().readOnly).toBe(true);
    expect(titleInput().readOnly).toBe(true);

    editButton(rowFor('One')).click();
    pressEscape();
    expect(get('#link-form-heading').textContent).toBe('Save a link');
    expect(urlInput().value).toBe('https://example.com/2');

    stored = [link(2), ...stored];
    pending.resolve({ ok: true, link: link(2) });
    await settled();

    expect(urlInput().readOnly).toBe(false);
    expect(titleInput().readOnly).toBe(false);
    expect(urlInput().value).toBe('');
    expect(rowTitles()).toEqual(['https://example.com/2', 'One']);
  });
});

describe('duplicates saved elsewhere', () => {
  it('finds a link another tab saved after this one loaded', async () => {
    await mount();
    const otherTab = await open();
    await otherTab.add({ url: 'https://example.com/a', title: 'First' });

    await submit('https://example.com/a');

    expect(rowTitles()).toEqual(['First']);
    expect(rowFor('First').classList.contains('is-surfaced')).toBe(true);
    expect(fieldMessage().textContent).toBe('This link is already saved as “First”.');
  });

  it('names the existing link without guessing its visibility when the refresh fails', async () => {
    const reads = [Promise.resolve([]), Promise.reject(new Error('read failed'))];
    const existing = link(1, { title: 'First' });
    await mount(
      [],
      stubRepository({
        add: () =>
          Promise.resolve<AddResult>({
            ok: false,
            reason: 'duplicate',
            message: 'This link is already saved.',
            existing,
          }),
        list: () => reads.shift() ?? Promise.resolve([]),
      }),
    );
    await submit('https://example.com/1');

    expect(fieldMessage().textContent).toBe('This link is already saved as “First”.');
    expect(loadAlert().textContent).toBe(LOAD_FAILED);
    expect(showSavedLink().hidden).toBe(true);
  });

  it('says when the existing link is hidden by the view', async () => {
    const repository = await open();
    const added = await repository.add({ url: 'https://example.com/a', title: 'First' });
    if (!added.ok) {
      throw new Error('setup failed');
    }
    await repository.update(added.link.id, { archived: true });
    await mount([], repository);

    await submit('https://example.com/a');

    expect(fieldMessage().textContent).toBe(
      'This link is already saved as “First”. It is hidden by the current view or filters.',
    );
    expect(showSavedLink().hidden).toBe(true);
  });

  it('keeps the duplicate message and Show saved link true to the rows shown after the view changes', async () => {
    let host: ListShellHost | undefined;
    const capture: ListFeatureFactory = (given) => {
      host = given;
      return { name: 'capture' };
    };
    await mount([capture]);
    if (host === undefined) {
      throw new Error('setup failed');
    }
    await submit('https://example.com/a', 'First');
    await submit('https://example.com/a');
    showSavedLink().focus();

    host.setView('archived');
    expect(showSavedLink().hidden).toBe(true);
    expect(document.activeElement).toBe(urlInput());
    expect(fieldMessage().textContent).toBe(
      'This link is already saved as “First”. It is hidden by the current view or filters.',
    );

    host.setView('active');
    expect(showSavedLink().hidden).toBe(false);
    expect(rowFor('First').classList.contains('is-surfaced')).toBe(true);
    expect(fieldMessage().textContent).toBe('This link is already saved as “First”.');
    expect(urlInput().getAttribute('aria-invalid')).toBe('true');
  });
});

describe('the feature seam', () => {
  it('plugs features into the controls, the filter, the rows and the view', async () => {
    let host: ListShellHost | undefined;
    let hidden = new Set<string>();
    let received: readonly SavedLink[] = [];
    const first: ListFeatureFactory = (given) => {
      host = given;
      const controls = document.createElement('div');
      controls.textContent = 'first controls';
      return {
        name: 'first',
        controls,
        matches: (saved) => !hidden.has(saved.url),
        isFiltering: () => hidden.size > 0,
        onLinks: (links) => {
          received = links;
        },
      };
    };
    const second: ListFeatureFactory = () => {
      const controls = document.createElement('div');
      controls.textContent = 'second controls';
      return {
        name: 'second',
        controls,
        renderRow: (_saved, row) => {
          const button = document.createElement('button');
          button.type = 'button';
          button.dataset.action = 'extra';
          button.textContent = 'Extra';
          row.actions.append(button);
        },
      };
    };

    const repository = await mount([first, second]);
    expect(Array.from(get('.list-controls').children, (child) => child.textContent)).toEqual([
      'first controls',
      'second controls',
    ]);
    expect(get<HTMLElement>('.list-controls').hidden).toBe(false);

    await submit('https://example.com/a', 'First');
    await submit('https://example.com/b', 'Second');
    await submit('https://example.com/c', 'Third');
    const third = (await repository.list())[0];
    if (host === undefined || third === undefined) {
      throw new Error('setup failed');
    }
    await host.update(third.id, { archived: true });

    expect(rowTitles()).toEqual(['Second', 'First']);
    expect(received.map((saved) => saved.title)).toEqual(['Third', 'Second', 'First']);
    for (const title of ['Second', 'First']) {
      expect(Array.from(get('.link-actions', rowFor(title)).children, (child) => child.textContent)).toEqual([
        'Edit “' + title + '”',
        'Extra',
      ]);
    }

    const listSpy = vi.spyOn(repository, 'list');
    hidden = new Set(['https://example.com/a']);
    host.refresh();
    expect(rowTitles()).toEqual(['Second']);
    hidden = new Set(['https://example.com/a', 'https://example.com/b']);
    host.refresh();
    expect(rowTitles()).toEqual([]);
    expect(emptyTitle()).toBe('No links match.');
    expect(listSpy).not.toHaveBeenCalled();

    hidden = new Set();
    host.setView('archived');
    expect(host.view).toBe('archived');
    expect(rowTitles()).toEqual(['Third']);

    const updated = await host.update(third.id, { archived: false });
    expect(updated).toMatchObject({ id: third.id, archived: false });
    expect(rowTitles()).toEqual([]);
    expect(emptyTitle()).toBe('No archived links.');

    expect(await host.update('missing', { read: true })).toBeNull();
    expect(saveAlert().textContent).toBe('This link no longer exists.');
  });

  it('reports a rejected feature write and resolves to null', async () => {
    let host: ListShellHost | undefined;
    await mount(
      [
        (given) => {
          host = given;
          return { name: 'capture' };
        },
      ],
      stubRepository({ update: () => Promise.reject(new DOMException('full', 'QuotaExceededError')) }),
    );
    await expect(host?.update('id-1', { read: true })).resolves.toBeNull();
    expect(saveAlert().textContent).toBe("The browser's storage is full, so the change was not saved.");
  });

  it('combines filters from two features', async () => {
    let host: ListShellHost | undefined;
    let searchHides = new Set(['https://example.com/1', 'https://example.com/3']);
    let tagsHide = new Set(['https://example.com/2', 'https://example.com/3']);
    const search: ListFeatureFactory = (given) => {
      host = given;
      return { name: 'search', matches: (saved) => !searchHides.has(saved.url), isFiltering: () => searchHides.size > 0 };
    };
    const tags: ListFeatureFactory = () => ({
      name: 'tags',
      matches: (saved) => !tagsHide.has(saved.url),
      isFiltering: () => tagsHide.size > 0,
    });
    const links = [4, 3, 2, 1].map((n) => link(n));
    const archived = [8, 7, 6, 5].map((n) =>
      link(n, { archived: true, url: `https://example.com/${n - 4}`, title: `Archived ${n - 4}` }),
    );
    const listSpy = vi.fn(() => Promise.resolve([...links, ...archived]));
    await mount([search, tags], stubRepository({ list: listSpy }));
    if (host === undefined) {
      throw new Error('setup failed');
    }

    expect(rowTitles()).toEqual(['https://example.com/4']);
    host.setView('archived');
    expect(rowTitles()).toEqual(['Archived 4']);

    searchHides = new Set();
    host.refresh();
    expect(rowTitles()).toEqual(['Archived 4', 'Archived 1']);
    host.setView('active');
    expect(rowTitles()).toEqual(['https://example.com/4', 'https://example.com/1']);

    tagsHide = new Set();
    host.refresh();
    expect(rowTitles()).toHaveLength(4);
    expect(listSpy).toHaveBeenCalledTimes(1);
  });

  it('puts focus back after a re-render', async () => {
    let host: ListShellHost | undefined;
    let hidden = new Set<string>();
    const toggler: ListFeatureFactory = (given) => {
      host = given;
      return {
        name: 'toggler',
        matches: (saved) => !hidden.has(saved.id),
        isFiltering: () => hidden.size > 0,
        renderRow: (saved, row) => {
          const button = document.createElement('button');
          button.type = 'button';
          button.dataset.action = 'toggle';
          button.textContent = saved.read ? 'Unread' : 'Read';
          button.addEventListener('click', () => void given.update(saved.id, { read: !saved.read }));
          row.actions.append(button);
        },
      };
    };
    await mount([toggler]);
    await submit('https://example.com/a', 'First');
    await submit('https://example.com/b', 'Second');
    if (host === undefined) {
      throw new Error('setup failed');
    }

    const title = titleLink(rowFor('First'));
    title.focus();
    host.refresh();
    expect(document.activeElement).not.toBe(title);
    expect(document.activeElement).toBe(titleLink(rowFor('First')));

    const button = get<HTMLButtonElement>('[data-action="toggle"]', rowFor('First'));
    button.focus();
    button.click();
    await vi.waitFor(() => expect(get('[data-action="toggle"]', rowFor('First')).textContent).toBe('Unread'));
    const restored = get<HTMLButtonElement>('[data-action="toggle"]', rowFor('First'));
    expect(restored).not.toBe(button);
    expect(document.activeElement).toBe(restored);

    const firstId = rowFor('First').dataset.linkId ?? '';
    hidden = new Set([firstId]);
    host.refresh();
    expect(document.activeElement).toBe(editButton(rowFor('Second')));

    hidden = new Set([firstId, rowFor('Second').dataset.linkId ?? '']);
    host.refresh();
    expect(document.activeElement).toBe(get('#list-heading'));
  });
});
