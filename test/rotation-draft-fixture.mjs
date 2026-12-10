import assert from 'node:assert/strict'

export const fixtureBlob = 'https://stagefixture.blob.core.windows.net/ert-staging-planning/rotation-drafts-2027.json' +
  '?sr=b&sp=rw&spr=https&se=2028-01-01T00%3A00%3A00Z&sig=fixture-only'

export function blobFixture() {
  let etag
  let content
  let writes = 0
  return {
    writes:()=>writes,
    async request(url,options) {
      assert.equal(url,fixtureBlob)
      assert.equal(options.redirect,'error')
      if (options.method === 'GET') {
        if (!etag) return new Response(null,{status:404,headers:{'x-ms-error-code':'BlobNotFound'}})
        return new Response(content,{headers:{etag,'Content-Length':Buffer.byteLength(content)}})
      }
      assert.equal(options.method,'PUT')
      assert.equal(options.headers['x-ms-blob-type'],'BlockBlob')
      if (etag ? options.headers['If-Match'] !== etag : options.headers['If-None-Match'] !== '*') {
        return new Response(null,{status:412})
      }
      content = options.body
      etag = '"' + (++writes) + '"'
      return new Response(null,{status:201,headers:{etag}})
    }
  }
}
