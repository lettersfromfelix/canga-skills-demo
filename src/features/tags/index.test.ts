import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListFeatureFactory, ListShellHost } from '../../list-shell/feature';
import { mountReadingList } from '../../list-shell/list-shell';
import { openSavedLinkRepository, type SavedLinkRepository } from '../../saved-link-repository';
import { tagsFeature } from './index';

let root: HTMLDivElement;
let base: SavedLinkRepository;
let repository: SavedLinkRepository;
let host: ListShellHost;
let pending = 0;

function track<T>(promise: Promise<T>): Promise<T> {
  pending += 1;
  return promise.finally(() => {
    pending -= 1;
  });
}

/** Waits until no storage call is in flight, so every queued write and its reload has run. */
async function settled(): Promise<void> {
  do {
    await new Promise((resolve) => setTimeout(resolve, 0));
  } while (pending > 0);
}

interface Seed {
  readonly title: string;
  readonly tags?: readonly string[];
  readonly archived?: boolean;
}

/** Saves the links in order (the last one is the newest) and mounts the list with the tags feature. */
async function mount(seeds: readonly Seed[]): Promise<void> {
  base = await openSavedLinkRepository({ factory: new IDBFactory() });
  for (const [index, seed] of seeds.entries()) {
    const added = await base.add({ url: `https://example.com/${index}`, title: seed.title, tags: seed.tags ?? [] });
    if (!added.ok) {
      throw new Error(added.message);
    }
    if (seed.archived === true) {
      await base.update(added.link.id, { archived: true });
    }
  }
  repository = {
    add: (input) => track(base.add(input)),
    update: (id, changes) => track(base.update(id, changes)),
    list: () => track(base.list()),
    close: () => base.close(),
  };
  const capture: ListFeatureFactory = (given) => {
    host = given;
    return { name: 'capture' };
  };
  await mountReadingList(root, repository, [tagsFeature, capture]);
}

function deferred(): { promise: Promise<void>; resolve(): void } {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

/** Holds the next save until `resolve` is called. */
function holdNextUpdate(): { resolve(): void } {
  const gate = deferred();
  vi.spyOn(repository, 'update').mockImplementationOnce((id, changes) =>
    track(gate.promise.then(() => base.update(id, changes))),
  );
  return gate;
}

function get<T extends Element>(selector: string, from: ParentNode = root): T {
  const found = from.querySelector<T>(selector);
  if (found === null) {
    throw new Error(`Nothing matches ${selector}`);
  }
  return found;
}

function rowFor(title: string): HTMLLIElement {
  const row = Array.from(root.querySelectorAll<HTMLLIElement>('.link-row')).find(
    (candidate) => get('.link-title', candidate).textContent === title,
  );
  if (row === undefined) {
    throw new Error(`No row shows ${title}`);
  }
  return row;
}

const rowTitles = () => Array.from(root.querySelectorAll('.link-row .link-title'), (anchor) => anchor.textContent);
const tagNames = (title: string) => Array.from(rowFor(title).querySelectorAll('.tag-name'), (name) => name.textContent);
const chipNames = () => Array.from(root.querySelectorAll('.tag-filter .chip'), (chip) => chip.textContent);
const addTagButton = (title: string) => get<HTMLButtonElement>('[data-action="add-tag"]', rowFor(title));
const editButton = (title: string) => get<HTMLButtonElement>('[data-action="edit"]', rowFor(title));
const editorInput = () => get<HTMLInputElement>('#tags-new-tag');
const editorMessage = () => get<HTMLElement>('#tags-editor-message').textContent;
const emptyTitle = () => (get<HTMLElement>('.empty-state').hidden ? null : get('.empty-title').textContent);

function chip(name: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll<HTMLButtonElement>('.tag-filter .chip')).find(
    (candidate) => candidate.textContent === name,
  );
  if (found === undefined) {
    throw new Error(`No chip ${name}`);
  }
  return found;
}

function removeButton(title: string, name: string): HTMLButtonElement {
  const item = Array.from(rowFor(title).querySelectorAll('.tag')).find(
    (candidate) => get('.tag-name', candidate).textContent === name,
  );
  if (item === undefined) {
    throw new Error(`${title} has no tag ${name}`);
  }
  return get<HTMLButtonElement>('.tag-remove', item);
}

function openEditor(title: string): HTMLInputElement {
  if (addTagButton(title).getAttribute('aria-expanded') !== 'true') {
    addTagButton(title).click();
  }
  return editorInput();
}

/** Types into the row's tag editor and presses Add, without waiting for the save. */
function submitTag(title: string, text: string): void {
  const input = openEditor(title);
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  get<HTMLButtonElement>('[data-action="tag-add"]').click();
}

async function addTag(title: string, text: string): Promise<void> {
  submitTag(title, text);
  await settled();
}

async function stored(title: string): Promise<readonly string[] | undefined> {
  return (await base.list()).find((link) => link.title === title)?.tags;
}

let fetchSpy: ReturnType<typeof vi.spyOn>;
let xhrSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  root = document.createElement('div');
  document.body.append(root);
  pending = 0;
  fetchSpy = vi.spyOn(globalThis, 'fetch');
  xhrSpy = vi.spyOn(XMLHttpRequest.prototype, 'open');
});

afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(xhrSpy).not.toHaveBeenCalled();
  root.remove();
  base.close();
  vi.restoreAllMocks();
});

describe('adding tags', () => {
  it('trims the name, reuses the spelling in use, and refuses blanks and duplicates', async () => {
    await mount([{ title: 'Alpha' }, { title: 'Beta' }]);
    expect(get<HTMLElement>('.tag-filter').hidden).toBe(true);

    await addTag('Alpha', '  Rust  ');
    expect(tagNames('Alpha')).toEqual(['Rust']);
    expect(await stored('Alpha')).toEqual(['Rust']);
    expect(chipNames()).toEqual(['Rust']);
    expect(get<HTMLElement>('.tag-filter').hidden).toBe(false);

    openEditor('Beta');
    expect(Array.from(get('#tags-suggestions').querySelectorAll('option'), (option) => option.value)).toEqual(['Rust']);
    await addTag('Beta', 'rust');
    expect(tagNames('Beta')).toEqual(['Rust']);
    expect(chipNames()).toEqual(['Rust']);

    const update = vi.spyOn(repository, 'update');
    await addTag('Beta', 'RUST');
    expect(editorMessage()).toBe('Already tagged “Rust”.');
    expect(editorInput().getAttribute('aria-invalid')).toBe('true');
    await addTag('Beta', '   ');
    expect(editorMessage()).toBe('Enter a tag name.');
    expect(update).not.toHaveBeenCalled();

    editorInput().dispatchEvent(new Event('input', { bubbles: true }));
    expect(editorMessage()).toBe('');
    expect(editorInput().hasAttribute('aria-invalid')).toBe(false);
  });

  it('cancels the browser’s own form submission', async () => {
    await mount([{ title: 'Alpha' }]);
    const submits: SubmitEvent[] = [];
    root.addEventListener('submit', (event) => submits.push(event));

    await addTag('Alpha', 'Rust');

    expect(submits).toHaveLength(1);
    expect(submits[0]?.defaultPrevented).toBe(true);
  });

  it('shows a tag name as text, never as markup', async () => {
    const name = '<img src=x onerror=alert(1)>';
    await mount([{ title: 'Alpha', tags: [name] }]);

    expect(tagNames('Alpha')).toEqual([name]);
    expect(chipNames()).toEqual([name]);
    expect(root.querySelector('img')).toBeNull();
  });

  it('gives the typed name back when the save fails, but only to the same editor', async () => {
    await mount([{ title: 'Alpha' }]);

    vi.spyOn(repository, 'update').mockRejectedValueOnce(new Error('disk full'));
    await addTag('Alpha', 'Rust');
    expect(get<HTMLElement>('#save-alert').hidden).toBe(false);
    expect(editorInput().value).toBe('Rust');

    const gate = deferred();
    vi.spyOn(repository, 'update').mockImplementationOnce(() =>
      gate.promise.then(() => Promise.reject(new Error('disk full'))),
    );
    submitTag('Alpha', 'Go');
    await settled();
    get<HTMLButtonElement>('[data-action="tag-done"]').click();
    openEditor('Alpha');
    gate.resolve();
    await settled();
    expect(editorInput().value).toBe('');
    expect(tagNames('Alpha')).toEqual([]);
  });
});

describe('removing tags', () => {
  it('removes only that link’s association and drops a tag no link has', async () => {
    await mount([
      { title: 'Alpha', tags: ['Rust'] },
      { title: 'Beta', tags: ['Rust'] },
    ]);

    removeButton('Alpha', 'Rust').click();
    await settled();
    expect(tagNames('Alpha')).toEqual([]);
    expect(tagNames('Beta')).toEqual(['Rust']);
    expect(await stored('Alpha')).toEqual([]);
    expect(chipNames()).toEqual(['Rust']);

    chip('Rust').click();
    expect(rowTitles()).toEqual(['Beta']);
    removeButton('Beta', 'Rust').click();
    await settled();
    expect(chipNames()).toEqual([]);
    expect(get<HTMLElement>('.tag-filter').hidden).toBe(true);
    expect(rowTitles()).toEqual(['Beta', 'Alpha']);
  });

  it('applies two quick removals on one link', async () => {
    await mount([{ title: 'Alpha', tags: ['Rust', 'Go', 'Web'] }]);

    const gate = holdNextUpdate();
    removeButton('Alpha', 'Rust').click();
    removeButton('Alpha', 'Go').click();
    gate.resolve();
    await settled();

    expect(await stored('Alpha')).toEqual(['Web']);
    expect(tagNames('Alpha')).toEqual(['Web']);
  });
});

describe('filtering by tag', () => {
  it('shows links with every selected tag in the current view, and everything with none selected', async () => {
    await mount([
      { title: 'Archived', tags: ['Rust', 'Go'], archived: true },
      { title: 'Old', tags: ['Web'], archived: true },
      { title: 'Plain' },
      { title: 'Beta', tags: ['Rust'] },
      { title: 'Alpha', tags: ['Rust', 'Go'] },
    ]);
    expect(chipNames()).toEqual(['Go', 'Rust', 'Web']);

    chip('Rust').click();
    expect(chip('Rust').getAttribute('aria-pressed')).toBe('true');
    expect(rowTitles()).toEqual(['Alpha', 'Beta']);
    chip('Go').click();
    expect(rowTitles()).toEqual(['Alpha']);

    host.setView('archived');
    expect(rowTitles()).toEqual(['Archived']);
    host.setView('active');

    chip('Rust').click();
    chip('Go').click();
    expect(rowTitles()).toEqual(['Alpha', 'Beta', 'Plain']);
    expect(emptyTitle()).toBeNull();

    chip('Web').click();
    expect(rowTitles()).toEqual([]);
    expect(emptyTitle()).toBe('No links match.');
  });

  it('keeps tags when a link is read, archived and restored', async () => {
    await mount([{ title: 'Alpha', tags: ['Rust'] }]);
    const id = get<HTMLElement>('.link-row').dataset.linkId ?? '';

    await host.update(id, { read: true });
    await host.update(id, { archived: true });
    expect(await stored('Alpha')).toEqual(['Rust']);
    await host.update(id, { archived: false });

    expect(await stored('Alpha')).toEqual(['Rust']);
    expect(tagNames('Alpha')).toEqual(['Rust']);
    expect(chipNames()).toEqual(['Rust']);
  });
});

describe('writes that overlap', () => {
  it('gives the same new tag one spelling when two rows add it at once', async () => {
    await mount([{ title: 'Alpha' }, { title: 'Beta' }]);

    const gate = holdNextUpdate();
    submitTag('Alpha', 'Rust');
    submitTag('Beta', 'rust');
    gate.resolve();
    await settled();

    expect(await stored('Alpha')).toEqual(['Rust']);
    expect(await stored('Beta')).toEqual(['Rust']);
    expect(chipNames()).toEqual(['Rust']);
  });

  it('shows what was saved when the reload after a write fails', async () => {
    await mount([{ title: 'Beta' }, { title: 'Alpha', tags: ['Rust'] }]);
    chip('Rust').click();
    expect(rowTitles()).toEqual(['Alpha']);

    vi.spyOn(repository, 'list').mockRejectedValueOnce(new Error('offline'));
    removeButton('Alpha', 'Rust').click();
    await settled();

    expect(get<HTMLElement>('#load-alert').hidden).toBe(false);
    expect(await stored('Alpha')).toEqual([]);
    expect(tagNames('Alpha')).toEqual([]);
    expect(chipNames()).toEqual([]);
    expect(rowTitles()).toEqual(['Alpha', 'Beta']);

    await addTag('Alpha', 'Go');
    expect(await stored('Alpha')).toEqual(['Go']);
  });

  it('follows the saved tags back to the loaded ones when every reload fails', async () => {
    await mount([{ title: 'Alpha' }]);
    vi.spyOn(repository, 'list').mockRejectedValue(new Error('offline'));

    await addTag('Alpha', 'Rust');
    expect(tagNames('Alpha')).toEqual(['Rust']);
    removeButton('Alpha', 'Rust').click();
    await settled();
    expect(tagNames('Alpha')).toEqual([]);
    expect(chipNames()).toEqual([]);

    await addTag('Alpha', 'Go');
    expect(await stored('Alpha')).toEqual(['Go']);
    expect(tagNames('Alpha')).toEqual(['Go']);
  });
});

describe('focus', () => {
  it('moves into the editor when it opens and back to Add tag when it closes', async () => {
    await mount([{ title: 'Alpha' }]);

    addTagButton('Alpha').click();
    expect(document.activeElement).toBe(editorInput());
    expect(addTagButton('Alpha').getAttribute('aria-expanded')).toBe('true');

    editorInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(root.querySelector('.tag-editor')).toBeNull();
    expect(document.activeElement).toBe(addTagButton('Alpha'));
    expect(addTagButton('Alpha').getAttribute('aria-expanded')).toBe('false');

    openEditor('Alpha');
    get<HTMLButtonElement>('[data-action="tag-done"]').click();
    expect(document.activeElement).toBe(addTagButton('Alpha'));
  });

  it('stays in the tag list after removing the focused tag', async () => {
    await mount([{ title: 'Alpha', tags: ['Rust', 'Go'] }]);

    removeButton('Alpha', 'Rust').focus();
    removeButton('Alpha', 'Rust').click();
    await settled();
    expect(document.activeElement).toBe(removeButton('Alpha', 'Go'));

    removeButton('Alpha', 'Go').click();
    await settled();
    expect(document.activeElement).toBe(addTagButton('Alpha'));
  });

  it('stays on the tag the person moved to while a removal was saving', async () => {
    await mount([{ title: 'Alpha', tags: ['Rust', 'Go', 'Web'] }]);

    const gate = holdNextUpdate();
    removeButton('Alpha', 'Rust').focus();
    removeButton('Alpha', 'Rust').click();
    removeButton('Alpha', 'Go').focus();
    gate.resolve();
    await settled();

    expect(tagNames('Alpha')).toEqual(['Go', 'Web']);
    expect(document.activeElement).toBe(removeButton('Alpha', 'Go'));
  });

  it('leaves focus alone when it is not on the removed tag', async () => {
    await mount([{ title: 'Alpha', tags: ['Rust'] }]);

    const gate = holdNextUpdate();
    removeButton('Alpha', 'Rust').click();
    editButton('Alpha').focus();
    gate.resolve();
    await settled();

    expect(document.activeElement).toBe(editButton('Alpha'));
  });
});
