import {createHash, createPublicKey, randomBytes, verify} from 'node:crypto'
import {entraClientFields} from './entra-client.mjs'
import {Fault} from './domain.mjs'

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
export const newToken = () => randomBytes(32).toString('base64url')
const challenge = value => createHash('sha256').update(value).digest('base64url')
const decode = value => JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))

export function verifyIdToken(raw, keys, {tenant, clientId, nonce}, now = Date.now() / 1000) {
  try {
    const parts = raw.split('.')
    if (parts.length !== 3) throw new Error('token segments')
    const [header, payload, signature] = parts
    const h = decode(header)
    const c = decode(payload)
    const key = keys.find(key => key.kid === h.kid && key.kty === 'RSA' && (!key.use || key.use === 'sig'))
    if (h.alg !== 'RS256' || !key || !verify('RSA-SHA256', Buffer.from(header + '.' + payload),
      createPublicKey({key, format: 'jwk'}), Buffer.from(signature, 'base64url'))) throw new Error('signature')
    if (c.iss !== 'https://login.microsoftonline.com/' + tenant + '/v2.0' ||
        c.tid !== tenant || c.aud !== clientId || c.nonce !== nonce || !uuid.test(c.oid ?? '') ||
        typeof c.sub !== 'string' || !c.sub || !Number.isFinite(c.exp) || c.exp <= now ||
        !Number.isFinite(c.nbf) || c.nbf > now + 30) throw new Error('claims')
    return c.oid
  } catch {
    throw new Fault(401, 'Microsoft returned an invalid sign-in')
  }
}

export function createEntra(config, request = fetch) {
  const {tenant, clientId, clientSecret, credential = clientSecret, origin, mapping} = config
  if (!uuid.test(tenant ?? '') || !uuid.test(clientId ?? '') || !credential ||
      !origin.startsWith('https://') || !mapping || typeof mapping !== 'object') {
    throw new Error('Entra sign-in configuration is incomplete')
  }
  const platform = 'https://login.microsoftonline.com/' + tenant
  const callback = origin + '/auth/callback'
  const tokenUrl = platform + '/oauth2/v2.0/token'
  const clientFields = entraClientFields(clientId,tokenUrl,credential)
  return {
    begin() {
      const transaction = {state: newToken(), nonce: newToken(), verifier: newToken()}
      const url = new URL(platform + '/oauth2/v2.0/authorize')
      url.search = new URLSearchParams({
        client_id: clientId, redirect_uri: callback, response_type: 'code',
        response_mode: 'query', scope: 'openid profile', state: transaction.state,
        nonce: transaction.nonce, code_challenge: challenge(transaction.verifier),
        code_challenge_method: 'S256'
      })
      return {transaction, url: url.href}
    },
    async finish(code, transaction) {
      if (!code) throw new Fault(401, 'Microsoft sign-in was not completed')
      const response = await request(tokenUrl, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
        body: new URLSearchParams({...clientFields(),
          code, code_verifier: transaction.verifier, redirect_uri: callback, grant_type: 'authorization_code'})
      })
      if (!response.ok) throw new Fault(401, 'Microsoft sign-in could not be verified')
      const token = (await response.json()).id_token
      const keysResponse = await request(platform + '/discovery/v2.0/keys',
        {redirect: 'error', signal: AbortSignal.timeout(8000)})
      if (!keysResponse.ok) throw new Fault(502, 'Microsoft signing keys unavailable')
      const oid = verifyIdToken(token, (await keysResponse.json()).keys, {...config, nonce: transaction.nonce})
      const actor = Object.hasOwn(mapping, oid) ? mapping[oid] : null
      if (!actor?.id || !['owner', 'instructor'].includes(actor.role) || !Array.isArray(actor.scopes)) {
        throw new Fault(403, 'This account is not assigned to ERT Operations')
      }
      return actor.role === 'owner'
        ? {...actor,planningProfile:challenge(JSON.stringify([tenant,clientId,oid]))}
        : actor
    }
  }
}
