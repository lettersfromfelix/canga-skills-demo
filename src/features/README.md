# List features

The list shell (`src/list-shell/`) draws the add/edit form, the list, the empty states and the messages. Everything
else the list does comes from a feature in this folder. The seam is `src/list-shell/feature.ts`; read its comments
first.

| Folder          | Feature                                               | Issue |
| --------------- | ----------------------------------------------------- | ----- |
| `read-archive/` | Read and unread, Archive, the Active/Archived switch  | #14   |
| `search/`       | Search titles and URLs                                | #16   |
| `tags/`         | Add and remove tags, filter by tag                    | #15   |

Each folder already holds a placeholder `index.ts`, and `index.ts` here already registers all three in the order their
controls appear: read-archive, search, tags. Build a feature by replacing its placeholder. Keep the export name.

## Rules

- **Stay in your folder.** Put the feature's code, tests (`*.test.ts`) and any CSS file in its own folder. Import that
  CSS from the feature's `index.ts`. Don't edit the shell, this README, the registry or another feature's folder. If the
  seam is missing something, say so in your PR instead.
- **The shell owns the view.** It starts on Active and shows only links whose `archived` matches the view. Switch it
  with `host.setView('archived')` and read it with `host.view`.
- **Filters combine with AND.** The shell shows a link in the current view only if every feature's `matches` returns
  true. Return `isFiltering() === true` whenever `matches` can return false. After your filter state changes, call
  `host.refresh()`; it re-renders without reading storage.
- **The shell picks the empty state.** "Your reading list is empty.", "No active links.", "No archived links." or "No
  links match." Don't add your own.
- **Write through `host.update`.** It saves, reloads the list, and shows any failure itself. It resolves to the saved
  link, or to `null` after a failure, and it never rejects.
- **Rows are rebuilt on every render.** Add to `row.details` (badges, tags) and `row.actions` (buttons after Edit) in
  `renderRow`, and keep no references to row elements between renders.
- **Give every focusable control in a row a `data-action`** that is unique within that row, for example
  `toggle-read`, `archive`, or `remove-tag:<name>`. The shell's own are `open` (the title link) and `edit`. After a
  re-render, the shell puts focus back on the control with the same `data-action` in the same row. If that control is
  gone, focus goes to the row's Edit button, then a nearby row, then the list heading.
- **Never build HTML or CSS selectors from link data.** Set text with `textContent` and attributes with properties or
  `setAttribute`. Find elements by comparing values in a loop, not with a selector built from an ID, URL, title or tag.
- **Add nothing that loads anything.** No images, favicons, previews, iframes or web fonts. The page makes no network
  requests.
- **Tags (#15):** `update(id, { tags })` replaces the whole tag list. Compute each change from the newest copy of the
  link, the one `renderRow` received or `host.update` resolved to. Run one tag write at a time per link, so two quick
  removals can't each start from the same old list.

## Shared styles

These classes are in `src/styles.css`, so a feature may not need any CSS of its own:

- `.button` and `.button-primary`
- `.control-group` (a labelled group of controls)
- `.chip` (a small toggle or tag pill; use `aria-pressed` on toggles)
- `.badge` (a small label such as "Read")
- `.visually-hidden` (text for screen readers only)
