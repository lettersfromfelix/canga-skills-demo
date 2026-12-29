import { describe, expect, it } from 'vitest';

import type { SavedLink } from '../../saved-link';
import { normalizeHttpUrl } from '../../url';
import { matchesSearch, searchKey } from './match';

function link(fields: Partial<SavedLink> = {}): SavedLink {
  return {
    id: 'id-1',
    url: 'https://example.com/Docs/Guide',
    title: 'Reading Tips',
    createdAt: 1000,
    read: false,
    archived: false,
    tags: [],
    ...fields,
  };
}

function finds(saved: SavedLink, query: string): boolean {
  return matchesSearch(saved, searchKey(query));
}

describe('searchKey', () => {
  it('trims the query and keeps the spaces inside it', () => {
    expect(searchKey('  Reading  ')).toBe(searchKey('reading'));
    expect(searchKey('\t read ing \n')).toBe('read ing');
  });

  it.each(['', '   ', '\t\n'])('turns the blank query %j into the empty key', (query) => {
    expect(searchKey(query)).toBe('');
  });
});

describe('matchesSearch', () => {
  it.each(['tips', 'READING TIPS', 'ding ti', 'Reading'])('finds the title by %j', (query) => {
    expect(finds(link({ url: 'https://example.com/' }), query)).toBe(true);
  });

  it.each(['docs/guide', 'EXAMPLE.COM', 'https://', '/Docs/G'])('finds the URL by %j even with a title', (query) => {
    expect(finds(link(), query)).toBe(true);
  });

  it('searches the URL as stored and shown, not decoded', () => {
    const stored = normalizeHttpUrl('https://Café.example/Menü');
    if (!stored.ok) {
      throw new Error('the fixture URL should be valid');
    }
    const saved = link({ url: stored.url, title: null });
    expect(stored.url).toBe('https://xn--caf-dma.example/Men%C3%BC');
    expect(finds(saved, 'xn--caf')).toBe(true);
    expect(finds(saved, 'men%c3%bc')).toBe(true);
    expect(finds(saved, 'café')).toBe(false);
    expect(finds(saved, 'menü')).toBe(false);
  });

  it('finds a link without a title by its URL', () => {
    expect(finds(link({ title: null }), 'guide')).toBe(true);
    expect(finds(link({ title: null }), 'reading')).toBe(false);
  });

  it.each(['read ing', 'tipsy', 'guides'])('does not find the link by %j', (query) => {
    expect(finds(link(), query)).toBe(false);
  });

  it('does not search tag names', () => {
    expect(finds(link({ tags: ['typescript'] }), 'typescript')).toBe(false);
  });

  it('matches read and unread, active and archived links alike', () => {
    for (const fields of [{ read: true }, { archived: true }, { read: true, archived: true }]) {
      expect(finds(link(fields), 'tips')).toBe(true);
      expect(finds(link(fields), 'news')).toBe(false);
    }
  });

  it('treats the two Unicode spellings of an accented letter as the same text', () => {
    expect(finds(link({ title: 'Cafe\u0301 notes' }), 'CAFÉ')).toBe(true);
    expect(finds(link({ title: 'Café notes' }), 'CAFE\u0301')).toBe(true);
  });

  it('keeps an accented letter apart from its base letter', () => {
    expect(finds(link({ title: 'Café notes' }), 'cafe')).toBe(false);
    expect(finds(link({ title: 'Cafe\u0301 notes' }), 'cafe')).toBe(false);
  });

  it('folds letter case as tag names do', () => {
    expect(finds(link({ title: 'ΟΔΟΣ' }), 'οδοσ')).toBe(true);
    expect(finds(link({ title: 'Straße' }), 'STRASSE')).toBe(false);
  });

  it('matches every link with the empty key', () => {
    expect(matchesSearch(link(), '')).toBe(true);
    expect(matchesSearch(link({ title: null }), '')).toBe(true);
  });
});
