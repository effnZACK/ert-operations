import {createHash} from 'node:crypto'
import {Fault} from './domain.mjs'

const graph = 'https://graph.microsoft.com/v1.0'
const itemId = /^[a-z0-9_!.-]{4,200}$/i
const allowedSharePointHost = /^[a-z0-9-]+(?:-my)?\.sharepoint\.com$/i
const archiveFolderName = 'Annual Training Archives'
const maxPdfBytes = 10 * 1024 * 1024

// A separate archive writer may save to one pre-approved folder. The training reader is never passed here.
export function createArchiveDelivery({driveId,folderId,uploadHost}, token, request = fetch) {
  if (!itemId.test(driveId ?? '') || !itemId.test(folderId ?? '') || !allowedSharePointHost.test(uploadHost ?? '') ||
      typeof token !== 'function') throw new Error('Configure one approved archive drive, folder and tenant host')
  return async (year, pdf) => {
    if (!Number.isInteger(year) || year < 2000 || year > 2100 ||
        !Buffer.isBuffer(pdf) || !pdf.subarray(0,8).equals(Buffer.from('%PDF-1.4')) || pdf.length > maxPdfBytes) {
      throw new Fault(422,'Archive PDF is invalid')
    }
    const hash = createHash('sha256').update(pdf).digest('hex')
    const name = 'ert-training-' + year + '-' + hash + '.pdf'
    const folderPath = graph + '/drives/' + driveId + '/items/' + folderId
    const authorization = 'Bearer ' + await token()
    const destination = await request(folderPath + '?$select=id,name,folder,parentReference',{
      method:'GET',redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:authorization}
    })
    if (!destination.ok) throw new Fault(502,'Archive storage could not verify the destination')
    const folder = await destination.json()
    if (folder.id !== folderId || folder.name !== archiveFolderName || !folder.folder ||
        folder.parentReference?.driveId !== driveId) {
      throw new Fault(502,'Archive storage did not return the approved Annual Training Archives folder')
    }
    const path = folderPath + ':/' + name + ':/createUploadSession'
    const session = await request(path,{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{Authorization:authorization,'Content-Type':'application/json'},
      body:JSON.stringify({item:{name,'@microsoft.graph.conflictBehavior':'fail'}})
    })
    const conflict = () => new Fault(409,'This archive name already exists. Check the approved archive folder.')
    if (session.status === 409) throw conflict()
    if (!session.ok) throw new Fault(502,'Archive storage declined the upload session')
    let upload
    try { upload = new URL((await session.json()).uploadUrl) }
    catch { throw new Fault(502,'Archive storage returned an invalid session') }
    if (upload.protocol !== 'https:' || upload.hostname !== uploadHost.toLowerCase() ||
        upload.username || upload.password || upload.port) {
      throw new Fault(502,'Archive upload host does not match the approved tenant')
    }
    const result = await request(upload,{
      method:'PUT',redirect:'error',signal:AbortSignal.timeout(30000),
      headers:{'Content-Length':String(pdf.length),'Content-Range':'bytes 0-' + (pdf.length-1) + '/' + pdf.length},
      body:pdf
    })
    if (result.status === 409) throw conflict()
    if (result.status !== 201) throw new Fault(502,'Archive storage did not confirm creation')
    const saved = await result.json()
    if (!itemId.test(saved.id ?? '') || saved.name !== name || saved.size !== pdf.length) {
      throw new Fault(502,'Archive receipt does not match the uploaded file')
    }
    return {year,name,sha256:hash,itemId:saved.id}
  }
}
