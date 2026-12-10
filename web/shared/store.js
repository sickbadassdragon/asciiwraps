// Saved work in the visitor's own browser (IndexedDB): survives a refresh and
// closing the tab, never leaves the machine. Values may be anything
// structured-clonable, Blobs and Files included.

export function openStore(dbName, storeName = 'kv') {
  const ready = new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(storeName);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const run = (mode, fn) => ready.then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const req = fn(tx.objectStore(storeName));
    tx.oncomplete = () => resolve(req && req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  }));
  return {
    get: key => run('readonly', s => s.get(key)),
    set: (key, value) => run('readwrite', s => s.put(value, key)),
    del: key => run('readwrite', s => s.delete(key)),
    keys: () => run('readonly', s => s.getAllKeys()),
    clear: () => run('readwrite', s => s.clear()),
  };
}

// Calls save() at most once per `ms`, and once more after the last change.
export function debounce(save, ms = 400) {
  let timer = 0;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => save(...args), ms); };
}
