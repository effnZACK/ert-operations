const storeName = 'training-drafts'
const planningStore = 'rotation-plans'

export async function localData(mode, run, name = storeName) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('ert-device', 3)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(storeName)) request.result.createObjectStore(storeName, {keyPath: 'key'})
      if (!request.result.objectStoreNames.contains(planningStore)) request.result.createObjectStore(planningStore, {keyPath: 'key'})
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

export function rotationPlans(profile, year) {
  return localData('readonly', store => store.getAll(), planningStore).then(rows =>
    rows.filter(row => row.profile === profile && row.year === year && row.windows))
}

export async function saveRotationPlan(profile, year, vesselId, version, windows) {
  const key = JSON.stringify([profile,year,vesselId])
  let changed
  await localData('readwrite', store => {
    const request = store.get(key)
    request.onsuccess = () => {
      const prior = request.result
      if ((prior?.version ?? 0) !== version) return
      const row = {key,profile,year,vesselId,version:version+1}
      // A cleared record keeps its version so a stale tab cannot restore deleted dates.
      if (Object.values(windows).some(Boolean)) row.windows = windows
      store.put(row)
      changed = row
    }
    return request
  }, planningStore)
  if (!changed) throw new Error('These drafts changed in another tab. Reload the vessel and try again.')
  return changed
}

export function rotationPlan(profile, year, vesselId) {
  return localData('readonly',store => store.get(JSON.stringify([profile,year,vesselId])),planningStore)
}
