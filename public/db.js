const storeName = 'training-drafts'

export async function localData(mode, run) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('ert-device', 1)
    request.onupgradeneeded = () => request.result.createObjectStore(storeName, {keyPath: 'key'})
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, mode)
      const result = run(transaction.objectStore(storeName))
      transaction.oncomplete = () => resolve(result?.result)
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })
  } finally { db.close() }
}

export function draftsFor(actorId) {
  return localData('readonly', store => store.getAll()).then(rows => rows.filter(row => row.actorId === actorId))
}
