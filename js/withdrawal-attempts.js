/* Keep the value and the lock in the same IndexedDB transaction across tabs. */
(() => {
  let database;
  function openDatabase() {
    if (!window.indexedDB) throw Error('storage_unavailable');
    if (database) return database;
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open('cubica-withdrawal-coordination', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('mutex');
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); database = null; };
        db.onclose = () => { database = null; };
        resolve(db);
      };
      request.onerror = () => { database = null; reject(request.error); };
    });
    return database;
  }

  async function transaction(key, mutate) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('mutex', mutate ? 'readwrite' : 'readonly');
      const store = tx.objectStore('mutex');
      const request = store.get(key);
      let result, failure;
      request.onsuccess = () => {
        try {
          const original = request.result ?? null;
          result = mutate ? mutate(original) : original;
          if (result !== null && typeof result !== 'string') throw Error('invalid_marker');
          if (result === original) return;
          if (result === null) store.delete(key);
          else store.put(result, key);
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
      // Never send a request until the reservation has actually committed.
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure || tx.error || Error('coordination_failed'));
    });
  }

  const read = key => transaction(key);
  const update = (key, fn) => transaction(key, fn);
  const removeIf = (key, value) => update(key, stored => stored === value ? null : stored);
  window.cubicaWithdrawalAttempts = Object.freeze({ read, update, removeIf });
})();
