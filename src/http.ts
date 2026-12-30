import { createHash } from 'node:crypto'

/** "gzip;q=0" means the client refuses gzip. */
export function acceptsGzip(header: string | undefined): boolean {
  return (header ?? '').split(',').some((part) => {
    const [name, ...settings] = part.toLowerCase().split(';').map((piece) => piece.trim())
    return name === 'gzip' && !settings.some((setting) => /^q=0(\.0*)?$/.test(setting))
  })
}

/** Weak, because the compressed and the plain answer share it. */
export const etagOf = (body: Buffer) => `W/"${createHash('sha1').update(body).digest('base64url')}"`

/** Whether the client already has this answer. */
export const alreadyHas = (ifNoneMatch: string | undefined, etag: string) =>
  ifNoneMatch !== undefined && ifNoneMatch.split(',').some((tag) => tag.trim() === '*' || tag.trim().replace(/^W\//, '') === etag.replace(/^W\//, ''))
