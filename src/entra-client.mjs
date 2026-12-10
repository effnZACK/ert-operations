import {constants,createHash,createPrivateKey,createPublicKey,randomUUID,sign,X509Certificate} from 'node:crypto'

const serialize = value => Buffer.from(JSON.stringify(value)).toString('base64url')

export function entraClientFields(clientId, tokenUrl, credentials) {
  if (typeof credentials === 'string' && credentials.length) {
    return () => ({client_id:clientId,client_secret:credentials})
  }
  if (!credentials?.certificate || !credentials?.privateKey) {
    throw new Error('Configure an Entra client secret or a matching certificate and private key')
  }
  const certificate = new X509Certificate(credentials.certificate)
  const key = createPrivateKey(credentials.privateKey)
  const publicKey = createPublicKey(key)
  if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength < 2048 ||
      !certificate.publicKey.equals(publicKey)) throw new Error('Configure a matching RSA client certificate')
  const thumbprint = createHash('sha256').update(certificate.raw).digest('base64url')
  const header = serialize({alg:'PS256',typ:'JWT','x5t#S256':thumbprint})
  return () => {
    const now = Math.floor(Date.now()/1000)
    if (now < Date.parse(certificate.validFrom)/1000 || now + 120 >= Date.parse(certificate.validTo)/1000) {
      throw new Error('Entra client certificate must be current')
    }
    const payload = serialize({iss:clientId,sub:clientId,aud:tokenUrl,jti:randomUUID(),iat:now,nbf:now,exp:now+120})
    const unsigned = header + '.' + payload
    const signature = sign('sha256',Buffer.from(unsigned),{
      key,padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:constants.RSA_PSS_SALTLEN_DIGEST
    })
    return {client_id:clientId,client_assertion_type:'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      client_assertion:unsigned + '.' + signature.toString('base64url')}
  }
}

export function configuredCredential({secret,certificate,privateKey}) {
  if (certificate || privateKey) {
    if (secret) throw new Error('Choose one credential type per Entra application')
    return {certificate,privateKey}
  }
  return secret
}
