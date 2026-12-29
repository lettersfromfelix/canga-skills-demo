import type { SavedLink } from '../saved-link';
import type { SavedLinkChanges } from '../saved-link-repository';

/**
 * The seam between the list shell and the features that plug into it (read/archive, search, tags). Each feature lives
 * in its own folder under `src/features/` and is listed once in `src/features/index.ts`; see `src/features/README.md`.
 */

/** Which Saved Links the list shows: Active (not archived) or Archived. */
export type ListView = 'active' | 'archived';

/** The parts of one list row that a feature may add to. The shell rebuilds every row on each render. */
export interface ListRow {
  /** The row; carries `data-link-id`. */
  readonly element: HTMLLIElement;
  /** Empty, under the title and URL; for badges and tags. */
  readonly details: HTMLElement;
  /**
   * Holds the shell's Edit button; append buttons after it. Give each a `data-action` unique within the row; the shell
   * uses `open` and `edit`.
   */
  readonly actions: HTMLElement;
}

/** What the shell gives each feature. */
export interface ListShellHost {
  /** The current view; starts as `'active'`. */
  readonly view: ListView;
  /** Switches the view and re-renders. */
  setView(view: ListView): void;
  /** Re-renders from the links already loaded, without reading storage; for example after a search query changed. */
  refresh(): void;
  /**
   * Saves `changes` to one link, then reloads the list. Resolves to the saved link, or to `null` after showing why
   * the change failed. Never rejects.
   */
  update(id: string, changes: SavedLinkChanges): Promise<SavedLink | null>;
}

/** A feature plugged into the list shell. Only `name` is required. */
export interface ListFeature {
  readonly name: string;
  /** Placed above the list, in registry order. */
  readonly controls?: HTMLElement;
  /** Whether a link in the current view is shown. The shell shows a link only if every feature's `matches` agrees. */
  matches?(link: SavedLink): boolean;
  /**
   * True while `matches` can return false. The shell asks `matches` only while this returns true (or when it is
   * absent), and then explains an empty list as "no matches".
   */
  isFiltering?(): boolean;
  /** Called after each load with every link, Active and Archived, newest first. */
  onLinks?(links: readonly SavedLink[]): void;
  /** Called for each shown row, in registry order, after the shell built it. */
  renderRow?(link: SavedLink, row: ListRow): void;
}

export type ListFeatureFactory = (host: ListShellHost) => ListFeature;
