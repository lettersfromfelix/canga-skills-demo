import { describe, expect, it } from 'vitest';

import { normalizeHttpUrl, type UrlRejection } from './url';

describe('normalizeHttpUrl', () => {
  it.each([
    ['https://example.com', 'https://example.com/'],
    ['  HTTPS://Example.COM/Path?q=1#Frag  ', 'https://example.com/Path?q=1#Frag'],
    ['http://example.com:80/a/../b', 'http://example.com/b'],
    ['https://example.com:443/', 'https://example.com/'],
    ['https://example.com:8443/x', 'https://example.com:8443/x'],
    ['https://bücher.example/', 'https://xn--bcher-kva.example/'],
    ['http://[::1]:5173/', 'http://[::1]:5173/'],
    ['https://example.com/a%5Cb', 'https://example.com/a%5Cb'],
    ['https://example.com/100%25?q=%e2%82%ac', 'https://example.com/100%25?q=%e2%82%ac'],
  ])('accepts %j as %j', (input, url) => {
    expect(normalizeHttpUrl(input)).toEqual({ ok: true, url });
  });

  it.each<[string, UrlRejection]>([
    ['', 'empty'],
    ['   ', 'empty'],
    ['example.com', 'invalid'],
    ['/relative/path', 'invalid'],
    ['https://', 'invalid'],
    ['http://exa mple.com', 'invalid'],
    ['https:example.com', 'invalid'],
    ['https:/example.com', 'invalid'],
    ['https:///example.com', 'invalid'],
    ['https://exa\nmple.com', 'invalid'],
    ['https://example.com\\path', 'invalid'],
    ['https:\\\\example.com', 'invalid'],
    ['https://example.com/?q=a\\b', 'invalid'],
    ['https://example.com/%ZZ', 'invalid'],
    ['https://example.com/50%', 'invalid'],
    ['https://example.com/?q=%4', 'invalid'],
    ['\u0000javascript:alert(1)', 'invalid'],
    ['java\tscript:alert(1)', 'invalid'],
    ['javascript:alert(1)', 'unsupported-scheme'],
    ['JAVASCRIPT:alert(1)', 'unsupported-scheme'],
    ['vbscript:msgbox(1)', 'unsupported-scheme'],
    ['data:text/html,hi', 'unsupported-scheme'],
    ['blob:https://example.com/id', 'unsupported-scheme'],
    ['ftp://example.com/file', 'unsupported-scheme'],
    ['file:///etc/passwd', 'unsupported-scheme'],
    ['mailto:someone@example.com', 'unsupported-scheme'],
    ['https://user:secret@example.com/', 'credentials'],
    ['https://bank.example@evil.example/', 'credentials'],
  ])('rejects %j as %s', (input, reason) => {
    expect(normalizeHttpUrl(input)).toMatchObject({ ok: false, reason });
  });
});
