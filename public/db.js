const storeName = 'training-drafts'

export async function localData(mode, run, name = storeName) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('ert-device', 2)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(storeName)) request.result.createObjectStore(storeName, {keyPath: 'key'})
      if (!request.result.objectStoreNames.contains('job-packs')) request.result.createObjectStore('job-packs', {keyPath: 'key'})
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(name, mode)
      const result = run(transaction.objectStore(name))
      transaction.oncomplete = () => resolve(result?.result)
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })
  } finally { db.close() }
}

export function draftsFor(actorId) {
  return localData('readonly', store => store.getAll()).then(rows => rows.filter(row => row.actorId === actorId))
}

export async function updateDraft(key, transform) {
  let result
  let problem
  await localData('readwrite', store => {
    const request = store.get(key)
    request.onsuccess = () => {
      try {
        result = transform(request.result)
        if (result) store.put(result)
      } catch (error) { problem = error }
    }
    return request
  })
  if (problem) throw problem
  return result
}

export async function deleteDraft(key, operationId) {
  await localData('readwrite', store => {
    const request = store.get(key)
    request.onsuccess = () => {
      if (request.result?.entry.operationId === operationId) store.delete(key)
    }
    return request
  })
}
