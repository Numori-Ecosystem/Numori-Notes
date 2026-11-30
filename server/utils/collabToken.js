/**
 * Collaboration capability tokens.
 *
 * A collab token is a short-lived JWT (HS256, signed with CRDT_SIGNING_KEY)
 * that grants a peer access to ONE collaborative document (room). It is minted
 * by the Nitro API when a user or permitted guest opens a collaborative share,
 * and verified by the numori-crdt sync service on the WebSocket upgrade. The
 * sync service holds the same key (it is the app's signing key there), so it can
 * authorize peers without talking to this API or the database.
 *
 * The key is deliberately NOT JWT_SECRET. JWT_SECRET signs this app's login
 * sessions; sharing it with the sync service would let anyone holding the sync
 * service's copy forge a login, and rotating it there would sign every user out.
 * CRDT_SIGNING_KEY can only open sync connections, and can be rotated from the
 * numori-crdt admin UI without touching sessions.
 *
 * Payload:
 *   documentId  the Automerge documentId this token grants access to (room)
 *   access      'write' (editor) | 'read' (viewer, read-only relay)
 *   kind        'user' | 'guest'
 *   name        display name used for presence/cursors
 *   userId      account id (accounts only) — used for targeted revocation
 *   sid         random guest session id (guests only) — used for targeted kick
 *   purpose     always 'collab' (guards against token confusion)
 */
import { signJwt, verifyJwt } from './auth.js'

const DEFAULT_TTL_SECONDS = 12 * 3600 // 12h — a generous editing session

/** Strip the `automerge:` scheme from a url to get the bare documentId. */
export function toDocumentId(automergeUrl) {
  if (!automergeUrl) return null
  return automergeUrl.startsWith('automerge:')
    ? automergeUrl.slice('automerge:'.length)
    : automergeUrl
}

/** The key collab tokens are signed with (the app's signing key in numori-crdt). */
function signingKey() {
  const key = process.env.CRDT_SIGNING_KEY?.trim()
  if (!key) throw new Error('CRDT_SIGNING_KEY is not configured')
  return key
}

export async function signCollabToken(
  { documentId, access = 'write', kind = 'user', name = '', userId = null, sid = null },
  ttlSeconds = DEFAULT_TTL_SECONDS,
) {
  const secret = signingKey()
  if (!documentId) throw new Error('documentId is required')
  return signJwt(
    { documentId, access, kind, name, userId, sid, purpose: 'collab' },
    secret,
    ttlSeconds,
  )
}

export async function verifyCollabToken(token) {
  const payload = await verifyJwt(token, signingKey())
  if (payload.purpose !== 'collab') throw new Error('Not a collab token')
  return payload
}
