import { describe, expect, it } from 'vitest';
import { tagKey } from '../../saved-link';
import { addTag, collectTags, hasAllTags, removeTag, sortTags } from './tags';

describe('collectTags', () => {
  it('keeps the first spelling met for each tag and skips blank names', () => {
    const known = collectTags([['Rust', 'web'], ['RUST', ' ', 'Go'], ['WEB']]);

    expect([...known]).toEqual([
      [tagKey('Rust'), 'Rust'],
      [tagKey('web'), 'web'],
      [tagKey('Go'), 'Go'],
    ]);
  });

  it('treats names that differ only in case or Unicode composition as one tag', () => {
    const known = collectTags([['Café'], ['CAFE\u0301']]);

    expect([...known.values()]).toEqual(['Café']);
  });
});

describe('sortTags', () => {
  it('sorts alphabetically, ignoring case and accents', () => {
    const sorted = sortTags(collectTags([['zebra', 'Éclair', 'apple', 'Banana']]));

    expect(sorted.map((entry) => entry.name)).toEqual(['apple', 'Banana', 'Éclair', 'zebra']);
  });

  it('breaks ties by key so the order does not depend on insertion', () => {
    const forward = sortTags(new Map([['b', 'a'], ['a', 'A']]));
    const backward = sortTags(new Map([['a', 'A'], ['b', 'a']]));

    expect(forward).toEqual(backward);
    expect(forward.map((entry) => entry.key)).toEqual(['a', 'b']);
  });
});

describe('addTag', () => {
  const none = new Map<string, string>();

  it('adds the trimmed name at the end', () => {
    expect(addTag(['Go'], '  Rust  ', none)).toEqual({ ok: true, name: 'Rust', tags: ['Go', 'Rust'] });
  });

  it('reuses the spelling of a tag already in use', () => {
    const known = collectTags([['Rust']]);

    expect(addTag([], 'rUsT', known)).toEqual({ ok: true, name: 'Rust', tags: ['Rust'] });
  });

  it('rejects a blank name', () => {
    expect(addTag([], ' \t ', none)).toEqual({ ok: false, reason: 'empty' });
  });

  it('rejects a name the link already has, reporting its spelling', () => {
    expect(addTag(['Rust'], 'RUST', none)).toEqual({ ok: false, reason: 'already-tagged', name: 'Rust' });
  });
});

describe('removeTag', () => {
  it('removes the matching tag and keeps the order of the rest', () => {
    expect(removeTag(['a', 'Rust', 'b'], 'rust')).toEqual(['a', 'b']);
  });

  it('leaves the tags alone when none matches', () => {
    expect(removeTag(['a', 'b'], 'c')).toEqual(['a', 'b']);
  });
});

describe('hasAllTags', () => {
  const tags = ['Rust', 'Go'];

  it('matches anything when nothing is selected', () => {
    expect(hasAllTags([], new Set())).toBe(true);
  });

  it('requires every selected tag', () => {
    expect(hasAllTags(tags, new Set([tagKey('rust')]))).toBe(true);
    expect(hasAllTags(tags, new Set([tagKey('rust'), tagKey('GO')]))).toBe(true);
    expect(hasAllTags(tags, new Set([tagKey('rust'), tagKey('web')]))).toBe(false);
  });
});
