import type { ListFeatureFactory, ListView } from '../../list-shell/feature';
import type { SavedLink } from '../../saved-link';
import type { SavedLinkChanges } from '../../saved-link-repository';

const VIEWS: readonly { readonly view: ListView; readonly label: string }[] = [
  { view: 'active', label: 'Active' },
  { view: 'archived', label: 'Archived' },
];

function displayName(link: SavedLink): string {
  return link.title ?? link.url;
}

/**
 * Read and unread, Archive and Restore, and the Active/Archived switch. Read status and archive status are
 * independent: each write changes one of them and keeps every other field of the link.
 */
export const readArchiveFeature: ListFeatureFactory = (host) => {
  const controls = document.createElement('div');

  const group = document.createElement('div');
  group.className = 'control-group';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-labelledby', 'read-archive-view-label');
  const groupLabel = document.createElement('span');
  groupLabel.id = 'read-archive-view-label';
  groupLabel.textContent = 'View';
  group.append(groupLabel);

  const chips = VIEWS.map(({ view, label }) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    // aria-pressed tells assistive technology which view is shown. The check mark shows it to everyone else without
    // relying on color, which forced-colors mode replaces.
    const mark = document.createElement('span');
    mark.setAttribute('aria-hidden', 'true');
    mark.textContent = '✓ ';
    chip.append(mark, label);
    chip.addEventListener('click', () => {
      if (host.view !== view) {
        host.setView(view);
      }
      syncChips();
    });
    group.append(chip);
    return { view, chip, mark };
  });

  // The shell's status line is not part of the seam, so the feature announces its own changes. A row that is archived
  // or restored leaves the view and takes focus with it; this is how a screen reader user learns what happened.
  const status = document.createElement('p');
  status.className = 'visually-hidden';
  status.setAttribute('role', 'status');
  controls.append(group, status);

  function syncChips(): void {
    for (const { view, chip, mark } of chips) {
      const shown = host.view === view;
      chip.setAttribute('aria-pressed', String(shown));
      mark.hidden = !shown;
    }
  }
  syncChips();

  // One pending write per link and field: a double click writes once, while Mark read and Archive may overlap.
  const pending = new Set<string>();

  async function write(
    link: SavedLink,
    field: 'read' | 'archived',
    changes: SavedLinkChanges,
    message: (saved: SavedLink) => string,
  ): Promise<void> {
    const key = `${link.id}:${field}`;
    if (pending.has(key)) {
      return;
    }
    pending.add(key);
    status.textContent = '';
    try {
      const saved = await host.update(link.id, changes);
      if (saved !== null) {
        status.textContent = message(saved);
      }
    } finally {
      pending.delete(key);
    }
  }

  function actionButton(link: SavedLink, action: string, label: string, onClick: () => void): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button';
    button.dataset.action = action;
    button.textContent = label;
    const name = document.createElement('span');
    name.className = 'visually-hidden';
    name.textContent = ` “${displayName(link)}”`;
    button.append(name);
    button.addEventListener('click', onClick);
    return button;
  }

  return {
    name: 'read-archive',
    controls,
    renderRow(link, row) {
      if (link.read) {
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = 'Read';
        row.details.append(badge);
      }

      const read = !link.read;
      row.actions.append(
        actionButton(link, 'toggle-read', read ? 'Mark read' : 'Mark unread', () => {
          void write(link, 'read', { read }, (saved) =>
            read ? `Marked “${displayName(saved)}” as read.` : `Marked “${displayName(saved)}” as unread.`,
          );
        }),
        link.archived
          ? actionButton(link, 'restore', 'Restore', () => {
              void write(link, 'archived', { archived: false }, (saved) => `Restored “${displayName(saved)}” to Active.`);
            })
          : actionButton(link, 'archive', 'Archive', () => {
              void write(link, 'archived', { archived: true }, (saved) => `Archived “${displayName(saved)}”.`);
            }),
      );
    },
  };
};
