import type { ListFeatureFactory } from '../../list-shell/feature';
import { matchesSearch, searchKey } from './match';
import './search.css';

/** A search box above the list that narrows it, as the person types, to links whose URL or title has the query. */
export const searchFeature: ListFeatureFactory = (host) => {
  const controls = document.createElement('div');
  controls.className = 'field search-control';
  controls.setAttribute('role', 'search');
  const label = document.createElement('label');
  label.htmlFor = 'search-query';
  label.textContent = 'Search titles and URLs';
  const input = document.createElement('input');
  input.id = 'search-query';
  input.type = 'search';
  input.autocomplete = 'off';
  input.spellcheck = false;
  controls.append(label, input);

  let queryKey = '';
  input.addEventListener('input', () => {
    const next = searchKey(input.value);
    // Spaces at either end, or retyping the same text, leave the shown links as they are.
    if (next !== queryKey) {
      queryKey = next;
      host.refresh();
    }
  });

  return {
    name: 'search',
    controls,
    isFiltering: () => queryKey !== '',
    matches: (link) => matchesSearch(link, queryKey),
  };
};
