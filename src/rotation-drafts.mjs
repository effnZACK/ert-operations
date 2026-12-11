import {Fault} from './domain.mjs'

const vesselIdPattern = /^[A-Za-z0-9_-]{1,100}$/
const year = 2027

function dateInYear(value) {
  return typeof value === 'string' && /^2027-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value
}

export function draftWindows(windows) {
  if (!windows || typeof windows !== 'object' || Array.isArray(windows) ||
      Object.keys(windows).length !== 2 || !Object.hasOwn(windows,'A') || !Object.hasOwn(windows,'B')) {
    throw new Fault(422,'Enter a date window or leave both dates blank for each crew')
  }
  return Object.fromEntries(['A','B'].map(crew => {
    const dates = windows[crew]
    if (dates === null) return [crew,null]
    if (!dates || typeof dates !== 'object' || Object.keys(dates).length !== 2 ||
        !dateInYear(dates.startsOn) || !dateInYear(dates.endsOn) || dates.startsOn > dates.endsOn) {
      throw new Fault(422,'Enter valid Crew ' + crew + ' dates in order within ' + year)
    }
    return [crew,{startsOn:dates.startsOn,endsOn:dates.endsOn}]
  }))
}

const unavailable = () => new Fault(503,'Shared rotation draft storage is unavailable')

export function createRotationDraftStore(rawUrl, request = fetch) {
  let blob
  try { blob = new URL(rawUrl) } catch { throw new Error('Invalid rotation draft storage URL') }
  const sas = blob.searchParams
  if (blob.protocol !== 'https:' || !/^[a-z0-9]{3,24}\.blob\.core\.windows\.net$/.test(blob.host) ||
      blob.username || blob.password || blob.hash || blob.pathname !== '/ert-staging-planning/rotation-drafts-2027.json' ||
      ['sr','sp','spr','se','sig'].some(key => sas.getAll(key).length !== 1) ||
      sas.get('sr') !== 'b' || sas.get('sp') !== 'rw' || sas.get('spr') !== 'https' ||
      !sas.get('sig') || sas.has('ss') || sas.has('srt') || !Number.isFinite(Date.parse(sas.get('se')))) {
    throw new Error('Rotation draft storage requires an HTTPS read/write SAS scoped to the dedicated staging blob')
  }
  async function call(method, headers = {}, data) {
    try {
      return await request(blob.href,{method,redirect:'error',signal:AbortSignal.timeout(8000),
        headers:{'x-ms-version':'2023-11-03',...headers},body:data})
    } catch {
      throw unavailable()
    }
  }

  async function open(profile) {
    const response = await call('GET')
    if (response.status === 404 && response.headers.get('x-ms-error-code') === 'BlobNotFound') {
      return {state:{schema:1,year,profile,records:[]},etag:null}
    }
    const etag = response.headers.get('etag')
    if (!response.ok || !etag || !/^"[^"\r\n]+"$/.test(etag)) throw unavailable()
    try {
      const length = Number(response.headers.get('content-length'))
      if (!Number.isSafeInteger(length) || length < 1 || length > 128000) throw unavailable()
      const state = await response.json()
      const availableSeed = state?.profile === null && state.records?.length === 0 && !state.practice && !state.portalRequests
      if (state?.schema !== 1 || state.year !== year || (!availableSeed && state.profile !== profile) ||
          !Array.isArray(state.records) || state.records.length > 256 ||
          new Set(state.records.map(row=>row.vesselId)).size !== state.records.length) throw unavailable()
      const records = state.records.map(row => {
        if (!row || !vesselIdPattern.test(row.vesselId ?? '') || !Number.isSafeInteger(row.version) ||
            row.version < 1) throw unavailable()
        return {vesselId:row.vesselId,version:row.version,windows:draftWindows(row.windows)}
      })
      return {state:{schema:1,year,profile,records,practice:state.practice,portalRequests:state.portalRequests},etag}
    } catch {
      throw unavailable()
    }
  }

  async function write(state,etag) {
    const content = JSON.stringify(state)
    if (Buffer.byteLength(content) > 128000) throw new Fault(409,'The isolated staging file reached its capacity')
    const headers = etag ? {'If-Match':etag} : {'If-None-Match':'*'}
    const response = await call('PUT',{...headers,'Content-Type':'application/json','x-ms-blob-type':'BlockBlob'},content)
    if (response.status === 201) return true
    if (response.status === 412 || (response.status === 409 &&
        response.headers.get('x-ms-error-code') === 'BlobAlreadyExists')) return false
    throw unavailable()
  }

  return {
    async readPortalSamples(profile) {
      return (await open(profile)).state.portalRequests ?? []
    },
    async submitPortalSample(profile,submit) {
      for (let attempt = 0; attempt < 4; attempt++) {
        const {state,etag} = await open(profile)
        const {result,records} = submit(state.portalRequests ?? [])
        if (result.replayed) return result
        state.portalRequests = records
        if (await write(state,etag)) return result
      }
      throw new Fault(409,'Practice requests changed while saving. Try again.')
    },
    async readPractice(profile) {
      return (await open(profile)).state.practice
    },
    async updatePractice(profile,update) {
      for (let attempt = 0; attempt < 4; attempt++) {
        const {state,etag} = await open(profile)
        const {result,snapshot} = update(state.practice)
        if (result.replayed) return result
        state.practice = snapshot
        if (await write(state,etag)) return result
      }
      throw new Fault(409,'Practice schedule changed while saving. Reload and try again.')
    },
    async read(profile) {
      return (await open(profile)).state.records
    },
    async save(profile,vesselId,version,input,{preserveB = false} = {}) {
      const proposed = draftWindows(input)
      if (!vesselIdPattern.test(vesselId ?? '') || !Number.isSafeInteger(version) || version < 0 ||
          version >= Number.MAX_SAFE_INTEGER) throw new Fault(422,'Invalid vessel or draft revision')
      for (let attempt = 0; attempt < 4; attempt++) {
        const {state,etag} = await open(profile)
        const index = state.records.findIndex(row=>row.vesselId === vesselId)
        const prior = state.records[index]
        const windows = preserveB ? {...proposed,B:prior?.windows?.B ?? null} : proposed
        const priorVersion = prior?.version ?? 0
        const unchanged = JSON.stringify(prior?.windows ?? {A:null,B:null}) === JSON.stringify(windows)
        if (unchanged && (priorVersion === version || priorVersion === version + 1)) {
          return prior ?? {vesselId,version:0,windows}
        }
        if (priorVersion !== version) throw new Fault(409,'This vessel draft changed. Reload it and review the saved dates.')
        const row = {vesselId,version:version+1,windows}
        if (index >= 0) state.records[index] = row
        else {
          if (state.records.length >= 256) throw unavailable()
          state.records.push(row)
        }
        if (await write(state,etag)) return row
      }
      throw new Fault(409,'The draft changed while saving. Reload it and try again.')
    }
  }
}
