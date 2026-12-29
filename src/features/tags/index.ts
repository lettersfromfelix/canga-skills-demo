import type { ListFeatureFactory, ListRow } from '../../list-shell/feature';
import { tagKey, type SavedLink } from '../../saved-link';
import { addTag, collectTags, hasAllTags, removeTag, sortTags } from './tags';
import './tags.css';

// Only one editor exists at a time, so its element ids are constants and never built from link data.
const FILTER_LABEL_ID = 'tags-filter-label';
const INPUT_ID = 'tags-new-tag';
const SUGGESTIONS_ID = 'tags-suggestions';
const MESSAGE_ID = 'tags-editor-message';
const REMOVE_ACTION = 'remove-tag:';

/** The open tag editor. A new object each time an editor opens, so later code can tell whether it is still open. */
interface Editor {
  readonly id: string;
  draft: string;
  message: string;
}

/** Turns a link's newest tags into the list to save, or null when there is nothing to change. */
type TagChange = (tags: readonly string[]) => readonly string[] | null;

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== undefined) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function sameTags(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((tag, index) => tag === b[index]);
}

/**
 * Tags on Saved Links, shared across links, with filter chips that narrow the current view to links carrying every
 * selected tag.
 */
export const tagsFeature: ListFeatureFactory = (host) => {
  let loaded = new Map<string, SavedLink>();
  // Tags a write saved that the last load does not show (its reload failed). Rows, chips, the filter and the next
  // write use these until the next load, so nothing removed comes back and nothing added disappears.
  const committed = new Map<string, readonly string[]>();
  let known = new Map<string, string>();
  const selected = new Set<string>();
  // `update` replaces the whole tag list, so tag writes run one at a time, each from the newest tags.
  let queue: Promise<unknown> = Promise.resolve();
  let editor: Editor | null = null;
  let focusNext: { readonly id: string; readonly action: string } | null = null;
  let focusTarget: HTMLElement | null = null;

  const filterLabel = element('span', 'tag-filter-label', 'Filter by tag');
  filterLabel.id = FILTER_LABEL_ID;
  const controls = element('div', 'control-group tag-filter');
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-labelledby', FILTER_LABEL_ID);
  controls.hidden = true;
  let chips = new Map<string, HTMLButtonElement>();

  const tagsOf = (link: SavedLink): readonly string[] => committed.get(link.id) ?? link.tags;

  function renderChips(): void {
    const focused = document.activeElement;
    const next = new Map<string, HTMLButtonElement>();
    for (const { key, name } of sortTags(known)) {
      let chip = chips.get(key);
      if (chip === undefined) {
        chip = element('button', 'chip');
        chip.type = 'button';
        chip.addEventListener('click', () => toggle(key));
      }
      chip.textContent = name;
      chip.setAttribute('aria-pressed', String(selected.has(key)));
      next.set(key, chip);
    }
    chips = next;
    controls.replaceChildren(filterLabel, ...next.values());
    controls.hidden = next.size === 0;
    // Moving a focused chip within the group drops its focus; give it back.
    if (focused instanceof HTMLElement && focused.isConnected && document.activeElement !== focused) {
      focused.focus();
    }
  }

  function toggle(key: string): void {
    if (!selected.delete(key)) {
      selected.add(key);
    }
    chips.get(key)?.setAttribute('aria-pressed', String(selected.has(key)));
    host.refresh();
  }

  function recompute(): void {
    known = collectTags(Array.from(loaded.values(), tagsOf));
    for (const key of selected) {
      if (!known.has(key)) {
        selected.delete(key);
      }
    }
    if (editor !== null && !loaded.has(editor.id)) {
      editor = null;
    }
    renderChips();
  }

  /** Records the tags a write saved, keeping them only while the last load does not show them. */
  function reconcile(saved: SavedLink): void {
    const link = loaded.get(saved.id);
    if (link === undefined) {
      return;
    }
    const before = tagsOf(link);
    if (sameTags(link.tags, saved.tags)) {
      committed.delete(saved.id);
    } else {
      committed.set(saved.id, saved.tags);
    }
    if (!sameTags(before, tagsOf(link))) {
      recompute();
      host.refresh();
    }
  }

  /**
   * Queues a tag write. `change` gets the link's newest tags when the write starts and returns the new list, or null
   * when there is nothing to change. Resolves to the saved link, or to null when the write failed.
   */
  function writeTags(id: string, change: TagChange): Promise<SavedLink | null> {
    const step = queue.then(async () => {
      const link = loaded.get(id);
      if (link === undefined) {
        return null;
      }
      const tags = change(tagsOf(link));
      if (tags === null) {
        return link;
      }
      const saved = await host.update(id, { tags });
      if (saved !== null) {
        reconcile(saved);
      }
      return saved;
    });
    queue = step.catch(() => undefined);
    return step;
  }

  /** Re-renders now and focuses the control `action` in the row of link `id`, if that row is shown. */
  function refreshAndFocus(id: string, action: string): void {
    focusNext = { id, action };
    focusTarget = null;
    host.refresh();
    const target = focusTarget as HTMLElement | null;
    focusNext = null;
    focusTarget = null;
    target?.focus();
  }

  function wantsFocus(link: SavedLink, action: string, control: HTMLElement): void {
    if (focusNext !== null && focusNext.id === link.id && focusNext.action === action) {
      focusTarget = control;
    }
  }

  function openEditor(id: string): void {
    editor = { id, draft: '', message: '' };
    refreshAndFocus(id, 'tag-input');
  }

  function closeEditor(id: string): void {
    editor = null;
    refreshAndFocus(id, 'add-tag');
  }

  /**
   * The position, among the old row's remove buttons, of the focused one when its tag is no longer on the link; -1
   * otherwise. Called while the shell builds the new row, so the old row and its focus are still in the page.
   */
  function vanishedRemoveButton(link: SavedLink, tags: readonly string[]): number {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || active.dataset.action?.startsWith(REMOVE_ACTION) !== true) {
      return -1;
    }
    const oldRow = active.closest<HTMLElement>('[data-link-id]');
    if (oldRow === null || oldRow.dataset.linkId !== link.id) {
      return -1;
    }
    if (tags.some((tag) => REMOVE_ACTION + tagKey(tag) === active.dataset.action)) {
      return -1;
    }
    return Array.from(oldRow.querySelectorAll('.tag-remove')).indexOf(active);
  }

  function submitTag(id: string, open: Editor, input: HTMLInputElement, message: HTMLElement): void {
    const link = loaded.get(id);
    if (link === undefined) {
      return;
    }
    const typed = input.value;
    open.draft = typed;
    const result = addTag(tagsOf(link), typed, known);
    if (!result.ok) {
      open.message = result.reason === 'empty' ? 'Enter a tag name.' : `Already tagged “${result.name}”.`;
      message.textContent = open.message;
      input.setAttribute('aria-invalid', 'true');
      return;
    }
    open.draft = '';
    open.message = '';
    input.value = '';
    message.textContent = '';
    input.removeAttribute('aria-invalid');
    void writeTags(id, (tags) => {
      // Decided again when the write starts: an earlier queued write may have added this tag or its spelling.
      const queued = addTag(tags, typed, known);
      return queued.ok ? queued.tags : null;
    }).then((saved) => {
      // The shell has shown why the write failed; give the text back if this editor is still open and empty.
      if (saved === null && editor === open && open.draft === '') {
        open.draft = typed;
        host.refresh();
      }
    });
  }

  function buildEditor(link: SavedLink, open: Editor, tags: readonly string[], title: string): HTMLFormElement {
    const form = element('form', 'tag-editor');
    form.noValidate = true;

    const label = element('label', undefined, 'New tag');
    label.htmlFor = INPUT_ID;
    label.append(element('span', 'visually-hidden', ` for “${title}”`));

    const input = element('input');
    input.id = INPUT_ID;
    input.type = 'text';
    input.autocomplete = 'off';
    input.dataset.action = 'tag-input';
    input.setAttribute('list', SUGGESTIONS_ID);
    input.setAttribute('aria-describedby', MESSAGE_ID);
    input.value = open.draft;
    if (open.message !== '') {
      input.setAttribute('aria-invalid', 'true');
    }
    wantsFocus(link, 'tag-input', input);

    const suggestions = element('datalist');
    suggestions.id = SUGGESTIONS_ID;
    const onLink = new Set(tags.map(tagKey));
    for (const { key, name } of sortTags(known)) {
      if (!onLink.has(key)) {
        const option = element('option');
        option.value = name;
        suggestions.append(option);
      }
    }

    const add = element('button', 'button', 'Add');
    add.type = 'submit';
    add.dataset.action = 'tag-add';
    const done = element('button', 'button', 'Done');
    done.type = 'button';
    done.dataset.action = 'tag-done';

    const message = element('p', 'tag-message', open.message);
    message.id = MESSAGE_ID;
    message.setAttribute('aria-live', 'polite');

    input.addEventListener('input', () => {
      open.draft = input.value;
      if (open.message !== '') {
        open.message = '';
        message.textContent = '';
        input.removeAttribute('aria-invalid');
      }
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (editor === open) {
        submitTag(link.id, open, input, message);
      }
    });
    form.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && editor === open) {
        event.preventDefault();
        closeEditor(link.id);
      }
    });
    done.addEventListener('click', () => {
      if (editor === open) {
        closeEditor(link.id);
      }
    });

    const field = element('div', 'tag-field');
    field.append(label, input, suggestions);
    const buttons = element('div', 'tag-editor-actions');
    buttons.append(add, done);
    form.append(field, buttons, message);
    return form;
  }

  function renderRow(link: SavedLink, row: ListRow): void {
    const tags = tagsOf(link);
    const title = link.title ?? link.url;
    const vanished = vanishedRemoveButton(link, tags);

    const removeButtons: HTMLButtonElement[] = [];
    if (tags.length > 0) {
      const list = element('ul', 'tag-list');
      list.setAttribute('aria-label', 'Tags');
      for (const tag of tags) {
        const remove = element('button', 'tag-remove');
        remove.type = 'button';
        remove.dataset.action = REMOVE_ACTION + tagKey(tag);
        const mark = element('span', undefined, '×');
        mark.setAttribute('aria-hidden', 'true');
        remove.append(mark, element('span', 'visually-hidden', `Remove tag “${tag}” from “${title}”`));
        remove.addEventListener('click', () => {
          void writeTags(link.id, (current) => {
            const next = removeTag(current, tag);
            return next.length === current.length ? null : next;
          });
        });
        removeButtons.push(remove);

        const item = element('li', 'tag');
        item.append(element('span', 'tag-name', tag), remove);
        list.append(item);
      }
      row.details.append(list);
    }

    const open = editor !== null && editor.id === link.id ? editor : null;
    const addButton = element('button', 'button', 'Add tag');
    addButton.type = 'button';
    addButton.dataset.action = 'add-tag';
    addButton.setAttribute('aria-expanded', String(open !== null));
    addButton.append(element('span', 'visually-hidden', ` to “${title}”`));
    addButton.addEventListener('click', () => {
      if (editor !== null && editor.id === link.id) {
        closeEditor(link.id);
      } else {
        openEditor(link.id);
      }
    });
    wantsFocus(link, 'add-tag', addButton);
    row.actions.append(addButton);

    if (open !== null) {
      row.details.append(buildEditor(link, open, tags, title));
    }

    if (vanished >= 0) {
      // The shell is about to fall back to this row's Edit button because the focused × is gone. Right after that
      // render, before any input can arrive, move focus to the × now in its place, or to "Add tag" if none is left.
      const target = removeButtons[Math.min(vanished, removeButtons.length - 1)] ?? addButton;
      const rowElement = row.element;
      queueMicrotask(() => {
        const focused = document.activeElement;
        if (
          target.isConnected &&
          focused instanceof HTMLElement &&
          focused.dataset.action === 'edit' &&
          rowElement.contains(focused)
        ) {
          target.focus();
        }
      });
    }
  }

  return {
    name: 'tags',
    controls,
    isFiltering: () => selected.size > 0,
    matches: (link) => hasAllTags(tagsOf(link), selected),
    onLinks(links) {
      loaded = new Map(links.map((link) => [link.id, link]));
      committed.clear();
      recompute();
    },
    renderRow,
  };
};
