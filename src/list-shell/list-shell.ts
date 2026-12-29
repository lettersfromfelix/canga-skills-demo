import type { SavedLink } from '../saved-link';
import type { SavedLinkChanges, SavedLinkRepository, UpdateResult } from '../saved-link-repository';
import type { ListFeature, ListFeatureFactory, ListShellHost, ListView } from './feature';

export interface StartOptions {
  readonly open: () => Promise<SavedLinkRepository>;
  readonly features: readonly ListFeatureFactory[];
}

const OPEN_FAILED =
  "This browser could not open the reading list's storage, so links cannot be saved here. " +
  'Private windows or strict privacy settings can block it.';
const LOAD_FAILED = 'The list could not be loaded. Reload the page to try again.';
const HIDDEN_CHARACTER =
  'That text would put a line break or another hidden character inside the URL, so it was not added. ' +
  'Copy the link as one line and try again.';

/** The message for a rejected repository call; a rejected write saved nothing. */
function failureMessage(error: unknown): string {
  const name = typeof error === 'object' && error !== null && 'name' in error ? error.name : undefined;
  if (name === 'InvalidStateError') {
    return 'The reading list was opened in a newer version in another tab. Reload this page to keep saving.';
  }
  if (name === 'QuotaExceededError') {
    return "The browser's storage is full, so the change was not saved.";
  }
  return 'The change was not saved. Try again.';
}

function displayName(link: SavedLink): string {
  return link.title ?? link.url;
}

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

/** Finds the descendant whose `data-action` equals `action`, comparing values rather than building a selector. */
function findAction(row: HTMLElement, action: string): HTMLElement | null {
  for (const candidate of row.querySelectorAll<HTMLElement>('[data-action]')) {
    if (candidate.dataset.action === action) {
      return candidate;
    }
  }
  return null;
}

/**
 * Starts the reading list in `root`: opens storage, then mounts the list. If storage cannot be opened, says so in
 * `root` instead.
 */
export async function startReadingList(root: HTMLElement, options: StartOptions): Promise<void> {
  root.replaceChildren(element('p', 'loading', 'Opening your reading list…'));
  let repository: SavedLinkRepository;
  try {
    repository = await options.open();
  } catch {
    const page = element('div', 'page');
    const header = element('header', 'page-header');
    header.append(element('h1', undefined, 'Reading list'));
    const alert = element('p', 'alert', OPEN_FAILED);
    alert.setAttribute('role', 'alert');
    page.append(header, alert);
    root.replaceChildren(page);
    return;
  }
  await mountReadingList(root, repository, options.features);
}

/**
 * Draws the add/edit form and the list of Saved Links in `root`, and plugs in `featureFactories` in order. Resolves
 * after the first load and render.
 */
export async function mountReadingList(
  root: HTMLElement,
  repository: SavedLinkRepository,
  featureFactories: readonly ListFeatureFactory[],
): Promise<void> {
  let links: readonly SavedLink[] = [];
  let view: ListView = 'active';
  let editingId: string | null = null;
  let editStart = { url: '', title: '' };
  // The saved link a refused duplicate points to; `confirmed` once a read after the refusal has succeeded.
  let surfaced: { link: SavedLink; confirmed: boolean } | null = null;
  let saving = false;
  let loadSeq = 0;
  let features: readonly ListFeature[] = [];

  const page = element('div', 'page');
  const header = element('header', 'page-header');
  header.append(element('h1', undefined, 'Reading list'));
  const main = element('main');

  const formSection = element('section', 'panel');
  formSection.setAttribute('aria-labelledby', 'link-form-heading');
  const formHeading = element('h2', undefined, 'Save a link');
  formHeading.id = 'link-form-heading';
  const form = element('form', 'link-form');
  form.noValidate = true;

  const urlField = element('div', 'field');
  const urlLabel = element('label', undefined, 'URL');
  urlLabel.htmlFor = 'link-url';
  const urlInput = element('input');
  urlInput.id = 'link-url';
  urlInput.name = 'url';
  urlInput.type = 'url';
  urlInput.required = true;
  urlInput.autocomplete = 'off';
  urlInput.spellcheck = false;
  urlInput.setAttribute('aria-describedby', 'link-url-message');
  // Stays in the accessibility tree while empty, so a message is announced even when focus is already in the field.
  const fieldMessage = element('p', 'field-message');
  fieldMessage.id = 'link-url-message';
  fieldMessage.setAttribute('aria-live', 'polite');
  const showExisting = element('button', 'button', 'Show saved link');
  showExisting.type = 'button';
  showExisting.hidden = true;
  urlField.append(urlLabel, urlInput, fieldMessage, showExisting);

  const titleField = element('div', 'field');
  const titleLabel = element('label', undefined, 'Title ');
  titleLabel.htmlFor = 'link-title';
  titleLabel.append(element('span', 'optional', '(optional)'));
  const titleInput = element('input');
  titleInput.id = 'link-title';
  titleInput.name = 'title';
  titleInput.type = 'text';
  titleInput.autocomplete = 'off';
  titleField.append(titleLabel, titleInput);

  const formActions = element('div', 'form-actions');
  const submitButton = element('button', 'button button-primary', 'Save');
  submitButton.type = 'submit';
  const cancelButton = element('button', 'button', 'Cancel');
  cancelButton.type = 'button';
  cancelButton.hidden = true;
  formActions.append(submitButton, cancelButton);
  form.append(urlField, titleField, formActions);
  formSection.append(formHeading, form);

  const listSection = element('section', 'panel');
  listSection.setAttribute('aria-labelledby', 'list-heading');
  const listHeading = element('h2', undefined, 'Saved links');
  listHeading.id = 'list-heading';
  listHeading.tabIndex = -1;
  const controls = element('div', 'list-controls');
  const status = element('p', 'status');
  status.setAttribute('role', 'status');
  // A failed read stays reported until a read succeeds; a failed write is replaced by the next attempt.
  const loadAlert = element('p', 'alert');
  loadAlert.id = 'load-alert';
  loadAlert.setAttribute('role', 'alert');
  loadAlert.hidden = true;
  const alert = element('p', 'alert');
  alert.id = 'save-alert';
  alert.setAttribute('role', 'alert');
  alert.hidden = true;
  const list = element('ul', 'link-list');
  const emptyState = element('div', 'empty-state');
  emptyState.hidden = true;
  const emptyTitle = element('p', 'empty-title');
  const emptyHint = element('p', 'empty-hint');
  emptyState.append(emptyTitle, emptyHint);
  listSection.append(listHeading, controls, status, loadAlert, alert, list, emptyState);

  main.append(formSection, listSection);
  page.append(header, main);
  root.replaceChildren(page);

  function announce(message: string): void {
    status.textContent = message;
  }

  function showAlert(message: string): void {
    alert.textContent = message;
    alert.hidden = false;
  }

  function clearAlert(): void {
    alert.textContent = '';
    alert.hidden = true;
  }

  function setLoadFailed(failed: boolean): void {
    loadAlert.textContent = failed ? LOAD_FAILED : '';
    loadAlert.hidden = !failed;
  }

  function showFieldMessage(message: string, markInvalid = true): void {
    clearSurfaced();
    fieldMessage.textContent = message;
    if (markInvalid) {
      urlInput.setAttribute('aria-invalid', 'true');
    }
  }

  function clearFieldMessage(): void {
    clearSurfaced();
    fieldMessage.textContent = '';
    urlInput.removeAttribute('aria-invalid');
  }

  function clearSurfaced(): void {
    surfaced = null;
    showExisting.hidden = true;
    for (const row of rows()) {
      row.classList.remove('is-surfaced');
    }
  }

  /** Keeps the duplicate message and its "Show saved link" action true to the rows shown now. */
  function syncSurfaced(): void {
    if (surfaced === null) {
      return;
    }
    const { id } = surfaced.link;
    const row = findRow(id);
    row?.classList.add('is-surfaced');
    let message = `This link is already saved as “${displayName(surfaced.link)}”.`;
    if (row === null && surfaced.confirmed && links.some((link) => link.id === id)) {
      message += ' It is hidden by the current view or filters.';
    }
    // Writing the same text again could announce it again on every render.
    if (fieldMessage.textContent !== message) {
      fieldMessage.textContent = message;
    }
    // Focus stays in the URL field so the person can fix it; this button takes them to the highlighted row.
    if (row === null && document.activeElement === showExisting) {
      urlInput.focus();
    }
    showExisting.hidden = row === null;
  }

  function rows(): HTMLLIElement[] {
    return Array.from(list.children).filter((child) => child instanceof HTMLLIElement);
  }

  function findRow(id: string): HTMLLIElement | null {
    return rows().find((row) => row.dataset.linkId === id) ?? null;
  }

  function focusEditButton(id: string): void {
    const row = findRow(id);
    const button = row === null ? null : findAction(row, 'edit');
    (button ?? urlInput).focus();
  }

  function setBusy(busy: boolean): void {
    saving = busy;
    urlInput.readOnly = busy;
    titleInput.readOnly = busy;
    if (busy) {
      form.setAttribute('aria-busy', 'true');
    } else {
      form.removeAttribute('aria-busy');
    }
  }

  function startEdit(link: SavedLink): void {
    if (saving) {
      return;
    }
    editingId = link.id;
    editStart = { url: link.url, title: link.title ?? '' };
    urlInput.value = editStart.url;
    titleInput.value = editStart.title;
    clearFieldMessage();
    formHeading.textContent = 'Edit link';
    submitButton.textContent = 'Save changes';
    cancelButton.hidden = false;
    urlInput.focus();
  }

  function leaveEditMode(): void {
    editingId = null;
    urlInput.value = '';
    titleInput.value = '';
    clearFieldMessage();
    formHeading.textContent = 'Save a link';
    submitButton.textContent = 'Save';
    cancelButton.hidden = true;
  }

  function cancelEdit(): void {
    const id = editingId;
    if (saving || id === null) {
      return;
    }
    leaveEditMode();
    focusEditButton(id);
  }

  function buildRow(link: SavedLink): HTMLLIElement {
    const row = element('li', 'link-row');
    row.dataset.linkId = link.id;
    if (link.id === surfaced?.link.id) {
      row.classList.add('is-surfaced');
    }
    const body = element('div', 'link-main');
    const anchor = element('a', 'link-title', displayName(link));
    anchor.href = link.url;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.dataset.action = 'open';
    body.append(anchor);
    if (link.title !== null) {
      body.append(element('p', 'link-url', link.url));
    }
    const details = element('div', 'link-details');
    body.append(details);

    const actions = element('div', 'link-actions');
    const edit = element('button', 'button', 'Edit');
    edit.type = 'button';
    edit.dataset.action = 'edit';
    edit.append(element('span', 'visually-hidden', ` “${displayName(link)}”`));
    edit.addEventListener('click', () => startEdit(link));
    actions.append(edit);
    row.append(body, actions);

    for (const feature of features) {
      feature.renderRow?.(link, { element: row, details, actions });
    }
    return row;
  }

  function render(): void {
    const active = document.activeElement;
    let focusMemo: { linkId: string | undefined; index: number; action: string | undefined } | null = null;
    if (active instanceof HTMLElement && list.contains(active)) {
      const focusedRow = rows().find((row) => row.contains(active));
      if (focusedRow !== undefined) {
        focusMemo = {
          linkId: focusedRow.dataset.linkId,
          index: rows().indexOf(focusedRow),
          action: active.dataset.action,
        };
      }
    }

    const inView = links.filter((link) => link.archived === (view === 'archived'));
    const filters = features.filter((feature) => feature.matches !== undefined && (feature.isFiltering?.() ?? true));
    const shown = inView.filter((link) => filters.every((feature) => feature.matches?.(link) ?? true));

    list.replaceChildren(...shown.map(buildRow));
    list.hidden = shown.length === 0;

    let empty: readonly [string, string] | null = null;
    if (inView.length === 0 && view === 'archived') {
      empty = ['No archived links.', 'Links you archive appear here.'];
    } else if (inView.length === 0 && links.length === 0) {
      empty = ['Your reading list is empty.', 'Save a link above to start it.'];
    } else if (inView.length === 0) {
      empty = ['No active links.', 'Everything you saved is archived.'];
    } else if (shown.length === 0) {
      empty = ['No links match.', 'Clear the search or tag filters to see more.'];
    }
    emptyState.hidden = empty === null;
    emptyTitle.textContent = empty?.[0] ?? '';
    emptyHint.textContent = empty?.[1] ?? '';
    syncSurfaced();

    if (focusMemo !== null) {
      const { linkId, index, action } = focusMemo;
      const current = rows();
      const sameRow = current.find((row) => row.dataset.linkId === linkId);
      const nearbyRow = current[Math.min(index, current.length - 1)];
      const target =
        (sameRow !== undefined && action !== undefined ? findAction(sameRow, action) : null) ??
        (sameRow !== undefined ? findAction(sameRow, 'edit') : null) ??
        (nearbyRow !== undefined ? findAction(nearbyRow, 'edit') : null) ??
        listHeading;
      target.focus();
    }
  }

  /**
   * Reads every link and renders them. Only the newest read may change the page. Resolves to true when this read was
   * applied, and to false when it failed or a newer read superseded it. Never rejects.
   */
  async function reload(): Promise<boolean> {
    loadSeq += 1;
    const seq = loadSeq;
    try {
      const loaded = await repository.list();
      if (seq !== loadSeq) {
        return false;
      }
      setLoadFailed(false);
      links = loaded;
      if (surfaced !== null) {
        surfaced.confirmed = true;
      }
      for (const feature of features) {
        feature.onLinks?.(links);
      }
      render();
      return true;
    } catch {
      if (seq === loadSeq) {
        setLoadFailed(true);
      }
      return false;
    }
  }

  function goToSurfaced(): void {
    const row = surfaced === null ? null : findRow(surfaced.link.id);
    const anchor = row === null ? null : findAction(row, 'open');
    if (anchor === null) {
      showExisting.hidden = true;
      urlInput.focus();
      return;
    }
    anchor.focus();
  }

  async function save(): Promise<void> {
    const url = urlInput.value;
    const title = titleInput.value;
    const editing = editingId;
    let changes: SavedLinkChanges | null = null;
    if (editing !== null) {
      changes = {
        ...(url !== editStart.url ? { url } : {}),
        ...(title !== editStart.title ? { title } : {}),
      };
      if (Object.keys(changes).length === 0) {
        leaveEditMode();
        announce('No changes to save.');
        focusEditButton(editing);
        return;
      }
    }

    setBusy(true);
    announce('');
    clearAlert();
    clearFieldMessage();

    let focusAfter: () => void = () => urlInput.focus();
    try {
      const result: UpdateResult =
        editing === null || changes === null
          ? await repository.add({ url, title })
          : await repository.update(editing, changes);
      if (result.ok) {
        if (editing === null) {
          urlInput.value = '';
          titleInput.value = '';
          announce(`Saved “${displayName(result.link)}”.`);
        } else {
          leaveEditMode();
          announce('Changes saved.');
          focusAfter = () => focusEditButton(editing);
        }
        await reload();
      } else if (result.reason === 'duplicate') {
        surfaced = { link: result.existing, confirmed: false };
        urlInput.setAttribute('aria-invalid', 'true');
        await reload();
        syncSurfaced();
      } else if (result.reason === 'not-found') {
        leaveEditMode();
        showAlert(result.message);
        await reload();
      } else {
        showFieldMessage(result.message);
      }
    } catch (error) {
      showAlert(failureMessage(error));
    } finally {
      setBusy(false);
    }
    // If the person moved on while the save was pending, leave their focus where it is.
    const focused = document.activeElement;
    if (focused === null || focused === document.body || form.contains(focused)) {
      focusAfter();
    }
  }

  /** Whether inserting `text` would leave a control character inside the URL, not just at its ends. */
  function putsHiddenCharacterInside(text: string, atCaret: boolean): boolean {
    const { value, selectionStart, selectionEnd } = urlInput;
    if (atCaret && selectionStart !== null && selectionEnd !== null) {
      return /\p{Cc}/u.test((value.slice(0, selectionStart) + text + value.slice(selectionEnd)).trim());
    }
    // A drop lands under the pointer, which is not known yet; any control character could end up inside.
    return /\p{Cc}/u.test(value === '' ? text.trim() : text);
  }

  /**
   * Single-line fields drop or replace line breaks before script sees the value, but `normalizeHttpUrl` refuses
   * control characters rather than silently change a URL; refuse pasted or dropped text that would put them inside it.
   */
  function refuseHiddenCharacters(event: Event, text: string | undefined, atCaret: boolean): void {
    if (!saving && text !== undefined && putsHiddenCharacterInside(text, atCaret)) {
      event.preventDefault();
      showFieldMessage(HIDDEN_CHARACTER, false);
    }
  }

  urlInput.addEventListener('paste', (event) => {
    refuseHiddenCharacters(event, event.clipboardData?.getData('text/plain'), true);
  });
  urlInput.addEventListener('drop', (event) => {
    refuseHiddenCharacters(event, event.dataTransfer?.getData('text/plain'), false);
  });
  showExisting.addEventListener('click', goToSurfaced);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!saving) {
      void save();
    }
  });
  cancelButton.addEventListener('click', cancelEdit);
  form.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && editingId !== null) {
      event.preventDefault();
      cancelEdit();
    }
  });

  const host: ListShellHost = {
    get view() {
      return view;
    },
    setView(next) {
      view = next;
      render();
    },
    refresh() {
      render();
    },
    async update(id, update) {
      clearAlert();
      try {
        const result = await repository.update(id, update);
        if (result.ok) {
          await reload();
          return result.link;
        }
        showAlert(result.message);
        if (result.reason === 'not-found') {
          await reload();
        }
        return null;
      } catch (error) {
        showAlert(failureMessage(error));
        return null;
      }
    },
  };

  features = featureFactories.map((factory) => factory(host));
  for (const feature of features) {
    if (feature.controls !== undefined) {
      controls.append(feature.controls);
    }
  }
  controls.hidden = controls.childElementCount === 0;

  await reload();
}
