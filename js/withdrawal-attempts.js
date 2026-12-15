/* Serialize short synchronous compare-and-set sections, never a network request. */
(() => {
  let database;
  function openDatabase() {
    if (database) return database;
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open('cubica-withdrawal-coordination', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('mutex');
      request.onsuccess = () => {
        request.result.onversionchange = () => { request.result.close(); database = null; };
        resolve(request.result);
      };
      request.onerror = () => { database = null; reject(request.error); };
    });
    return database;
  }

  async function exclusive(key, mutate) {
    // No dependency on Web Locks. IndexedDB serializes readwrite transactions on the store.
    if (typeof indexedDB === 'undefined') {
      if (navigator.locks) return navigator.locks.request('cubica-withdrawal:' + key, mutate);
      throw Error('coordination_unavailable');
    }
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('mutex', 'readwrite');
      let result, failure;
      tx.objectStore('mutex').get(key).onsuccess = () => {
        try { result = mutate(); }
        catch (error) { failure = error; tx.abort(); }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure || tx.error || Error('coordination_failed'));
    });
  }
  const read = key => localStorage.getItem(key);
  const update = (key, fn) => exclusive(key, () => {
    const original = read(key);
    const next = fn(original);
    if (next !== null && typeof next !== 'string') throw Error('invalid_marker');
    if (next !== original) {
      if (next === null) localStorage.removeItem(key);
      else localStorage.setItem(key, next);
    }
    if (read(key) !== next) throw Error('storage_unavailable');
    return next;
  });
  const removeIf = (key, value) => update(key, stored => stored === value ? null : stored);
  window.cubicaWithdrawalAttempts = Object.freeze({ read, update, removeIf });
})();
