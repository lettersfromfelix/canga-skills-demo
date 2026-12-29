import { describe, expect, it } from 'vitest';

import { tagKey } from './saved-link';

describe('tagKey', () => {
  it.each([
    [' Rust ', 'rust'],
    ['Σ', 'ς'],
    ['ſ', 'S'],
    ['ẞ', 'ß'],
    ['ﬅ', 'ﬆ'],
    ['Café', 'CAFE\u0301'],
    ['ǰ', 'J\u030C'],
    ['ῌ', 'ηι'],
  ])('treats %j and %j as the same tag', (a, b) => {
    expect(tagKey(a)).toBe(tagKey(b));
  });

  it.each([
    ['kir', 'kır'],
    ['i', 'İ'],
    ['ß', 'ss'],
    ['Rust', 'Rusty'],
  ])('keeps %j and %j apart', (a, b) => {
    expect(tagKey(a)).not.toBe(tagKey(b));
  });
});
