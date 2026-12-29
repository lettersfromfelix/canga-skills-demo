import { describe, expect, it } from 'vitest';

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

describe('test environment', () => {
  it('provides a DOM', () => {
    const root = document.createElement('div');
    root.textContent = 'hello';
    document.body.append(root);
    expect(document.body.textContent).toContain('hello');
  });

  it('provides an IndexedDB that stores and returns records', async () => {
    const open = indexedDB.open('test-environment', 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore('items', { keyPath: 'id' });
    };
    const db = await request(open);
    try {
      const record = { id: 'a', createdAt: new Date(0), tags: ['x'] };
      await request(db.transaction('items', 'readwrite').objectStore('items').put(record));
      const stored: unknown = await request(db.transaction('items').objectStore('items').get('a'));
      expect(stored).toEqual(record);
    } finally {
      db.close();
    }
  });
});
