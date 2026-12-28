import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'

const HEX64 = /^[0-9a-f]{64}$/i
export const MAX_MANIFEST_BYTES = 16 * 1024 * 1024

export async function readBytesBounded(res: Response, maxBytes: number): Promise<Uint8Array | null> {
  const rawLen = res.headers?.get?.('content-length')?.trim()
  if (rawLen && /^\d+$/.test(rawLen) && Number(rawLen) > maxBytes) {
    await res.body?.cancel?.().catch(() => {})
    return null
  }
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue
        total += value.byteLength
        if (total > maxBytes) {
          await reader.cancel().catch(() => {})
          return null
        }
        chunks.push(value)
      }
    } finally {
      reader.releaseLock()
    }
    const out = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      out.set(chunk, offset)
      offset += chunk.byteLength
    }
    return out
  }
  const buf = await res.arrayBuffer()
  if (buf.byteLength > maxBytes) return null
  return new Uint8Array(buf)
}

export async function fetchVerifiedManifestBytes(
  server: string,
  expectedSha: string,
  maxBytes = MAX_MANIFEST_BYTES,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; reason: 'unreachable' | 'invalid' }> {
  if (!HEX64.test(expectedSha)) return { ok: false, reason: 'invalid' }
  let originUrl: URL
  try {
    originUrl = new URL(server)
  } catch {
    return { ok: false, reason: 'invalid' }
  }
  if (originUrl.protocol !== 'https:') return { ok: false, reason: 'invalid' }

  let res: Response
  try {
    res = await fetch(`${server.replace(/\/+$/, '')}/${expectedSha.toLowerCase()}`, {
      referrerPolicy: 'no-referrer',
    })
  } catch {
    return { ok: false, reason: 'unreachable' }
  }
  if (!res.ok) return { ok: false, reason: 'unreachable' }

  let bytes: Uint8Array | null
  try {
    bytes = await readBytesBounded(res, maxBytes)
  } catch {
    return { ok: false, reason: 'unreachable' }
  }
  if (!bytes) return { ok: false, reason: 'invalid' }
  if (bytesToHex(sha256(bytes)) !== expectedSha.toLowerCase()) {
    return { ok: false, reason: 'invalid' }
  }
  return { ok: true, bytes }
}
