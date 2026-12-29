import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ListFeatureFactory, ListShellHost } from '../../list-shell/feature';
import { mountReadingList, startReadingList } from '../../list-shell/list-shell';
import type { SavedLink } from '../../saved-link';
import { openSavedLinkRepository, type SavedLinkRepository } from '../../saved-link-repository';
import { features } from '../index';
import { searchFeature } from './index';

let root: HTMLDivElement;
let opened: SavedLinkRepository[] = [];

beforeEach(() => {
  root = document.createElement('div');
  document.body.append(root);
});

afterEach(() => {
  root.remove();
  for (const repository of opened) {
    repository.close();
  }
  opened = [];
  vi.restoreAllMocks();
});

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

function stubRepository(links: readonly SavedLink[]): SavedLinkRepository {
  return {
    add: () => Promise.reject(new Error('add not stubbed')),
    update: () => Promise.reject(new Error('update not stubbed')),
    list: () => Promise.resolve([...links]),
    close: () => undefined,
  };
}

function get<T extends Element>(selector: string, from: ParentNode = root): T {
  const found = from.querySelector<T>(selector);
  if (found === null) {
    throw new Error(`Nothing matches ${selector}`);
  }
  return found;
}

const searchBox = () => get<HTMLInputElement>('#search-query');

function type(text: string): void {
  const box = searchBox();
  box.value = text;
  box.dispatchEvent(new Event('input', { bubbles: true }));
}

function rowTitles(): string[] {
  return Array.from(root.querySelectorAll('.link-row .link-title'), (anchor) => anchor.textContent);
}

function emptyTitle(): string | null {
  return get<HTMLElement>('.empty-state').hidden ? null : get<HTMLElement>('.empty-title').textContent;
}

/** A test-only feature that hands the shell's host to the test, so it can switch views. */
function captureHost(): { factory: ListFeatureFactory; host: () => ListShellHost } {
  let captured: ListShellHost | undefined;
  return {
    factory: (given) => {
      captured = given;
      return { name: 'capture' };
    },
    host: () => {
      if (captured === undefined) {
        throw new Error('the shell did not create the feature');
      }
      return captured;
    },
  };
}

describe('the search feature', () => {
  it('puts a labelled search box above the list', async () => {
    await mountReadingList(root, stubRepository([]), [searchFeature]);

    const area = get<HTMLElement>('.list-controls [role="search"]');
    const box = get<HTMLInputElement>('input', area);
    expect(box).toBe(searchBox());
    expect(box.type).toBe('search');
    expect(Array.from(box.labels ?? [], (label) => label.textContent)).toEqual(['Search titles and URLs']);
  });

  it('narrows the list as the query changes, from the links already loaded', async () => {
    const repository = stubRepository([
      link(3, { title: 'Rust tips' }),
      link(2, { url: 'https://docs.example.org/Guide' }),
      link(1, { title: 'Recipes', url: 'https://example.com/cooking' }),
    ]);
    const list = vi.spyOn(repository, 'list');
    await mountReadingList(root, repository, [searchFeature]);
    expect(rowTitles()).toEqual(['Rust tips', 'https://docs.example.org/Guide', 'Recipes']);

    type('  RUST ');
    expect(rowTitles()).toEqual(['Rust tips']);
    type('example.org/g');
    expect(rowTitles()).toEqual(['https://docs.example.org/Guide']);
    type('COOKING');
    expect(rowTitles()).toEqual(['Recipes']);
    type('');
    expect(rowTitles()).toEqual(['Rust tips', 'https://docs.example.org/Guide', 'Recipes']);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('shows every link for an empty or blank query, and says when nothing matches', async () => {
    await mountReadingList(root, stubRepository([link(2, { title: 'Second' }), link(1, { title: 'First' })]), [
      searchFeature,
    ]);
    expect(rowTitles()).toEqual(['Second', 'First']);
    expect(emptyTitle()).toBeNull();

    type('zzz');
    expect(rowTitles()).toEqual([]);
    expect(emptyTitle()).toBe('No links match.');

    type('   ');
    expect(rowTitles()).toEqual(['Second', 'First']);
    expect(emptyTitle()).toBeNull();

    type('zzz');
    type('');
    expect(rowTitles()).toEqual(['Second', 'First']);
    expect(emptyTitle()).toBeNull();
  });

  it('keeps results within the current view, and keeps the query when the view changes', async () => {
    const capture = captureHost();
    const repository = stubRepository([
      link(5, { title: 'Rust tips' }),
      link(4, { title: 'Go tips' }),
      link(3, { title: 'Recipes' }),
      link(2, { title: 'Old tips', archived: true }),
      link(1, { title: 'Old news', archived: true }),
    ]);
    const list = vi.spyOn(repository, 'list');
    await mountReadingList(root, repository, [capture.factory, searchFeature]);

    type('tips');
    expect(rowTitles()).toEqual(['Rust tips', 'Go tips']);
    capture.host().setView('archived');
    expect(rowTitles()).toEqual(['Old tips']);
    capture.host().setView('active');
    expect(rowTitles()).toEqual(['Rust tips', 'Go tips']);
    expect(searchBox().value).toBe('tips');
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('combines with another filter by AND, whatever the read status', async () => {
    const hiddenByTags = new Set(['id-4']);
    const tagFilter: ListFeatureFactory = () => ({
      name: 'tags',
      matches: (saved) => !hiddenByTags.has(saved.id),
      isFiltering: () => hiddenByTags.size > 0,
    });
    await mountReadingList(
      root,
      stubRepository([
        link(4, { title: 'Tips hidden by tags' }),
        link(3, { title: 'Recipes' }),
        link(2, { title: 'Unread tips' }),
        link(1, { title: 'Read tips', read: true }),
      ]),
      [searchFeature, tagFilter],
    );
    expect(rowTitles()).toEqual(['Recipes', 'Unread tips', 'Read tips']);

    type('tips');
    expect(rowTitles()).toEqual(['Unread tips', 'Read tips']);
    type('');
    expect(rowTitles()).toEqual(['Recipes', 'Unread tips', 'Read tips']);
  });

  it('is registered with the app and keeps its query while links are saved and edited', async () => {
    const factory = new IDBFactory();
    await startReadingList(root, {
      open: async () => {
        const repository = await openSavedLinkRepository({ factory });
        opened.push(repository);
        return repository;
      },
      features,
    });
    const form = get<HTMLFormElement>('form');
    async function submit(url: string | null, title: string): Promise<void> {
      if (url !== null) {
        get<HTMLInputElement>('#link-url').value = url;
      }
      get<HTMLInputElement>('#link-title').value = title;
      get<HTMLButtonElement>('button[type="submit"]').click();
      await vi.waitFor(() => expect(form.hasAttribute('aria-busy')).toBe(false));
    }
    await submit('https://example.com/alpha', 'Reading tips');
    await submit('https://example.org/beta', '');
    expect(rowTitles()).toEqual(['https://example.org/beta', 'Reading tips']);

    type('  TIPS ');
    expect(rowTitles()).toEqual(['Reading tips']);
    type('ORG/BE');
    expect(rowTitles()).toEqual(['https://example.org/beta']);

    type('tips');
    const row = Array.from(root.querySelectorAll<HTMLElement>('.link-row')).find(
      (candidate) => get('.link-title', candidate).textContent === 'Reading tips',
    );
    if (row === undefined) {
      throw new Error('No row shows Reading tips');
    }
    get<HTMLButtonElement>('[data-action="edit"]', row).click();
    await submit(null, 'Cooking notes');
    await vi.waitFor(() => expect(rowTitles()).toEqual([]));
    expect(searchBox().value).toBe('tips');
    expect(emptyTitle()).toBe('No links match.');

    type('');
    expect(rowTitles()).toEqual(['https://example.org/beta', 'Cooking notes']);
  });
});
