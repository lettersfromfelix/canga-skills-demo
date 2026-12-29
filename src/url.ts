export type UrlRejection = 'empty' | 'invalid' | 'unsupported-scheme' | 'credentials';

export type NormalizedUrl =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly reason: UrlRejection; readonly message: string };

const MESSAGES: Record<UrlRejection, string> = {
  empty: 'Enter a URL.',
  invalid: 'Enter a full URL that starts with http:// or https://.',
  'unsupported-scheme': 'Only http:// and https:// links can be saved.',
  credentials: 'Remove the user name and password from the URL.',
};

function reject(reason: UrlRejection): NormalizedUrl {
  return { ok: false, reason, message: MESSAGES[reason] };
}

/**
 * Checks that the input is an absolute http(s) URL and returns its normalized form, for storage and duplicate checks.
 * Render the result only through DOM properties such as `a.href` and `textContent`.
 */
export function normalizeHttpUrl(input: string): NormalizedUrl {
  const trimmed = input.trim();
  if (trimmed === '') {
    return reject('empty');
  }
  // The URL parser silently drops control characters and turns backslashes into slashes; refuse them instead.
  if (/\p{Cc}/u.test(trimmed) || trimmed.includes('\\')) {
    return reject('invalid');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return reject('invalid');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return reject('unsupported-scheme');
  }
  // The parser also repairs forms such as `https:example.com`; require the slashes and a host.
  if (!/^https?:\/\/[^/]/i.test(trimmed)) {
    return reject('invalid');
  }
  // The parser keeps a `%` that does not start an escape, which no server can decode reliably.
  if (/%(?![0-9a-f]{2})/i.test(trimmed)) {
    return reject('invalid');
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return reject('credentials');
  }

  return { ok: true, url: parsed.href };
}
