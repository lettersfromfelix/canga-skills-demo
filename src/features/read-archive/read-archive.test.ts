import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountReadingList } from '../../list-shell/list-shell';
import type { SavedLink } from '../../saved-link';
import { openSavedLinkRepository, type NewSavedLink, type SavedLinkRepository } from '../../saved-link-repository';
import { readArchiveFeature } from './read-archive';

let factory: IDBFactory;
let repository: SavedLinkRepository;
let root: HTMLDivElement;
let fetchSpy: ReturnType<typeof vi.spyOn>;
let xhrSpy: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  factory = new IDBFactory();
  repository = await openSavedLinkRepository({ factory });
  root = document.createElement('div');
  document.body.append(root);
  fetchSpy = vi.spyOn(globalThis, 'fetch');
  xhrSpy = vi.spyOn(XMLHttpRequest.prototype, 'open');
});

afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(xhrSpy).not.toHaveBeenCalled();
  root.remove();
  repository.close();
  vi.restoreAllMocks();
});

/** Saves the links oldest first, then draws the page with only this feature plugged in. */
async function mountWith(...links: NewSavedLink[]): Promise<void> {
  for (const link of links) {
    const added = await repository.add(link);
    if (!added.ok) {
      throw new Error(`setup failed: ${added.message}`);
    }
  }
  await mountReadingList(root, repository, [readArchiveFeature]);
}

function get<T extends Element>(selector: string, from: ParentNode = root): T {
  const found = from.querySelector<T>(selector);
  if (found === null) {
    throw new Error(`Nothing matches ${selector}`);
  }
  return found;
}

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

function actions(row: HTMLElement): string[] {
  return Array.from(row.querySelectorAll<HTMLElement>('[data-action]'), (control) => control.dataset.action ?? '');
}

function action(row: HTMLElement, name: string): HTMLButtonElement {
  const found = Array.from(row.querySelectorAll<HTMLButtonElement>('button')).find(
    (button) => button.dataset.action === name,
  );
  if (found === undefined) {
    throw new Error(`No ${name} button in the row`);
  }
  return found;
}

/** The view chips' labels, as a screen reader names them, without the check mark hidden from it. */
function chipLabel(button: HTMLButtonElement): string {
  return Array.from(button.childNodes)
    .filter((node) => !(node instanceof Element && node.getAttribute('aria-hidden') === 'true'))
    .map((node) => node.textContent)
    .join('');
}

function chip(label: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll<HTMLButtonElement>('.list-controls .chip')).find(
    (button) => chipLabel(button) === label,
  );
  if (found === undefined) {
    throw new Error(`No ${label} chip`);
  }
  return found;
}

/** The chips that show a check mark. */
function checked(): string[] {
  return Array.from(root.querySelectorAll<HTMLButtonElement>('.list-controls .chip'))
    .filter((button) => button.querySelector<HTMLElement>('[aria-hidden="true"]')?.hidden === false)
    .map(chipLabel);
}

const badges = (row: HTMLElement) => Array.from(row.querySelectorAll('.link-details .badge'), (b) => b.textContent);
const announcement = () => get<HTMLElement>('.list-controls [role="status"]').textContent;
const saveAlert = () => get<HTMLElement>('#save-alert');
const emptyTitle = () => (get<HTMLElement>('.empty-state').hidden ? null : get<HTMLElement>('.empty-title').textContent);

async function announced(message: string): Promise<void> {
  await vi.waitFor(() => expect(announcement()).toBe(message));
}

async function stored(title: string): Promise<SavedLink> {
  const found = (await repository.list()).find((link) => link.title === title);
  if (found === undefined) {
    throw new Error(`Nothing stored as ${title}`);
  }
  return found;
}

describe('read and unread', () => {
  it('marks a link read and unread without removing it from Active', async () => {
    await mountWith({ url: 'https://example.com/1', title: 'First' }, { url: 'https://example.com/2', title: 'Second' });
    expect(rowTitles()).toEqual(['Second', 'First']);
    expect(actions(rowFor('First'))).toEqual(['open', 'edit', 'toggle-read', 'archive']);
    expect(badges(rowFor('First'))).toEqual([]);

    const markRead = action(rowFor('First'), 'toggle-read');
    expect(markRead.textContent).toBe('Mark read “First”');
    markRead.focus();
    markRead.click();
    await announced('Marked “First” as read.');

    expect(rowTitles()).toEqual(['Second', 'First']);
    expect(badges(rowFor('First'))).toEqual(['Read']);
    expect(badges(rowFor('Second'))).toEqual([]);
    const markUnread = action(rowFor('First'), 'toggle-read');
    expect(markUnread.textContent).toBe('Mark unread “First”');
    expect(markUnread).not.toBe(markRead);
    expect(document.activeElement).toBe(markUnread);
    expect(await stored('First')).toMatchObject({ read: true, archived: false });

    markUnread.click();
    await announced('Marked “First” as unread.');
    expect(rowTitles()).toEqual(['Second', 'First']);
    expect(badges(rowFor('First'))).toEqual([]);
    expect(await stored('First')).toMatchObject({ read: false, archived: false });
  });

  it('names the link in its buttons and announcements as text, by its URL when it has no title', async () => {
    await mountWith({ url: 'https://example.com/plain' }, { url: 'https://example.com/x', title: '<img src=x>' });

    const markup = rowFor('<img src=x>');
    expect(action(markup, 'archive').textContent).toBe('Archive “<img src=x>”');
    expect(root.querySelector('img')).toBeNull();

    const plain = rowFor('https://example.com/plain');
    expect(action(plain, 'toggle-read').textContent).toBe('Mark read “https://example.com/plain”');
    action(plain, 'archive').click();
    await announced('Archived “https://example.com/plain”.');
  });
});

describe('archive and restore', () => {
  it('archives a link out of Active without deleting it, and lists it under Archived with Restore', async () => {
    await mountWith({ url: 'https://example.com/1', title: 'First' }, { url: 'https://example.com/2', title: 'Second' });
    expect(chip('Active').getAttribute('aria-pressed')).toBe('true');
    expect(chip('Archived').getAttribute('aria-pressed')).toBe('false');
    expect(checked()).toEqual(['Active']);

    action(rowFor('First'), 'archive').click();
    await announced('Archived “First”.');
    expect(rowTitles()).toEqual(['Second']);
    expect(await stored('First')).toMatchObject({ read: false, archived: true });

    const archived = chip('Archived');
    archived.focus();
    archived.click();
    expect(archived.getAttribute('aria-pressed')).toBe('true');
    expect(chip('Active').getAttribute('aria-pressed')).toBe('false');
    expect(checked()).toEqual(['Archived']);
    expect(document.activeElement).toBe(archived);
    expect(rowTitles()).toEqual(['First']);
    expect(actions(rowFor('First'))).toEqual(['open', 'edit', 'toggle-read', 'restore']);
    expect(action(rowFor('First'), 'restore').textContent).toBe('Restore “First”');

    action(rowFor('First'), 'toggle-read').click();
    await announced('Marked “First” as read.');
    expect(rowTitles()).toEqual(['First']);
    expect(badges(rowFor('First'))).toEqual(['Read']);
    expect(await stored('First')).toMatchObject({ read: true, archived: true });

    chip('Active').click();
    expect(rowTitles()).toEqual(['Second']);
    action(rowFor('Second'), 'archive').click();
    await announced('Archived “Second”.');
    expect(emptyTitle()).toBe('No active links.');
    expect((await repository.list()).map((link) => link.title)).toEqual(['Second', 'First']);
  });

  it('restores read and unread links with their read state, tags, URL, title and place in the order', async () => {
    await mountWith(
      { url: 'https://example.com/oldest', title: 'Oldest', tags: ['later'] },
      { url: 'https://example.com/middle', title: 'Middle', tags: ['news', 'long read'] },
      { url: 'https://example.com/newest', title: 'Newest' },
    );
    action(rowFor('Middle'), 'toggle-read').click();
    await announced('Marked “Middle” as read.');
    const middle = await stored('Middle');
    const oldest = await stored('Oldest');
    expect(middle).toMatchObject({ read: true, archived: false, tags: ['news', 'long read'] });
    expect(oldest).toMatchObject({ read: false, archived: false, tags: ['later'] });

    action(rowFor('Middle'), 'archive').click();
    await announced('Archived “Middle”.');
    action(rowFor('Oldest'), 'archive').click();
    await announced('Archived “Oldest”.');
    expect(rowTitles()).toEqual(['Newest']);

    chip('Archived').click();
    expect(rowTitles()).toEqual(['Middle', 'Oldest']);
    expect(badges(rowFor('Middle'))).toEqual(['Read']);
    expect(badges(rowFor('Oldest'))).toEqual([]);

    action(rowFor('Middle'), 'restore').click();
    await announced('Restored “Middle” to Active.');
    action(rowFor('Oldest'), 'restore').click();
    await announced('Restored “Oldest” to Active.');
    expect(rowTitles()).toEqual([]);
    expect(emptyTitle()).toBe('No archived links.');

    chip('Active').click();
    expect(rowTitles()).toEqual(['Newest', 'Middle', 'Oldest']);
    expect(badges(rowFor('Middle'))).toEqual(['Read']);
    expect(badges(rowFor('Oldest'))).toEqual([]);
    expect(await stored('Middle')).toEqual(middle);
    expect(await stored('Oldest')).toEqual(oldest);
  });
});

describe('writes', () => {
  it('changes one field per write, so overlapping changes keep each other', async () => {
    await mountWith({ url: 'https://example.com/1', title: 'First' }, { url: 'https://example.com/2', title: 'Second' });
    // Another tab changes the tags; this page still shows the copy it drew before.
    const second = await stored('Second');
    await repository.update(second.id, { tags: ['changed'] });

    const row = rowFor('Second');
    action(row, 'toggle-read').click();
    action(row, 'archive').click();
    await announced('Archived “Second”.');

    expect(await stored('Second')).toEqual({ ...second, read: true, archived: true, tags: ['changed'] });
    expect(rowTitles()).toEqual(['First']);
  });

  it('keeps an archive made in another tab when this page marks its stale row read', async () => {
    await mountWith({ url: 'https://example.com/1', title: 'First' });
    const first = await stored('First');
    const otherTab = await openSavedLinkRepository({ factory });
    try {
      await otherTab.update(first.id, { archived: true });
    } finally {
      otherTab.close();
    }
    const update = vi.spyOn(repository, 'update');

    action(rowFor('First'), 'toggle-read').click();
    await announced('Marked “First” as read.');

    expect(update).toHaveBeenCalledExactlyOnceWith(first.id, { read: true });
    expect(await stored('First')).toEqual({ ...first, read: true, archived: true });
    expect(rowTitles()).toEqual([]);
    expect(emptyTitle()).toBe('No active links.');
  });

  it('writes once when a button is pressed again before its write finishes', async () => {
    await mountWith({ url: 'https://example.com/1', title: 'First' });
    const update = vi.spyOn(repository, 'update');

    const archive = action(rowFor('First'), 'archive');
    archive.click();
    archive.click();
    await announced('Archived “First”.');

    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith((await stored('First')).id, { archived: true });
  });

  it('leaves the link as it was and says why when a change fails', async () => {
    await mountWith({ url: 'https://example.com/1', title: 'First' });
    vi.spyOn(repository, 'update').mockRejectedValueOnce(new DOMException('full', 'QuotaExceededError'));

    action(rowFor('First'), 'archive').click();
    await vi.waitFor(() =>
      expect(saveAlert().textContent).toBe("The browser's storage is full, so the change was not saved."),
    );
    expect(saveAlert().hidden).toBe(false);
    expect(rowTitles()).toEqual(['First']);
    expect(announcement()).toBe('');
    expect(await stored('First')).toMatchObject({ read: false, archived: false });

    action(rowFor('First'), 'archive').click();
    await announced('Archived “First”.');
    expect(saveAlert().hidden).toBe(true);
    expect(emptyTitle()).toBe('No active links.');
  });
});
