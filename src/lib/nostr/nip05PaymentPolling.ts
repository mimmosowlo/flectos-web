import type { LoginMethod } from '../../store/authStore'
import { getNameStatus, listMyNames, type MyName, type StatusResult } from './nip05Register'

export interface NamePaymentTarget {
  kind: 'reserve' | 'renew'
  name: string
  deadline: number
  wouldExpireAt?: number | null
}

/** A public active status is only a hint; the signed list proves ownership. */
export function pollNamePayment(options: {
  flow: NamePaymentTarget
  owner: string
  loginMethod: LoginMethod
  isCurrent: () => boolean
  onActivated: () => void
  onExpired: () => void
  onOwnershipChecked?: (owned: boolean) => void
  api?: {
    getNameStatus: (name: string, signal?: AbortSignal) => Promise<StatusResult>
    listMyNames: (method: LoginMethod, options: { signal: AbortSignal; expectedPubkey: string }) => Promise<MyName[]>
  }
}) {
  const { flow, owner, loginMethod } = options
  const api = options.api ?? { getNameStatus, listMyNames }
  const abort = new AbortController()
  let stopped = false
  let pollStopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let expiry: ReturnType<typeof setTimeout> | undefined
  let ownershipMisses = 0
  let transientFailures = 0
  const target = flow.wouldExpireAt
  const current = () => !stopped && !abort.signal.aborted && options.isCurrent()
  const expired = () => !Number.isFinite(flow.deadline) || Date.now() >= flow.deadline * 1000
  function stop() {
    stopped = true
    pollStopped = true
    clearTimeout(timer)
    clearTimeout(expiry)
    abort.abort()
  }
  function stopPolling() {
    pollStopped = true
    clearTimeout(timer)
    timer = undefined
  }
  function expire() {
    if (!current()) return
    stop()
    options.onExpired()
  }
  function scheduleExpiry() {
    if (!current()) return
    if (expired()) { expire(); return }
    expiry = setTimeout(scheduleExpiry, Math.min(flow.deadline * 1000 - Date.now(), 2_147_483_647))
  }
  // A public active status can be old (renewal) or belong to another owner.
  // Only ask the signer for the signed owner list once the public expiry shows
  // the promised term; for a lifetime target that means expires_at=NULL.
  const publicReached = (status: StatusResult) => flow.kind === 'reserve'
    || (target == null ? status.expires_at == null : status.expires_at == null || status.expires_at >= target)
  const ownReached = (own: MyName) => flow.kind === 'reserve'
    || (target == null ? own.expires_at == null : own.expires_at == null || own.expires_at >= target)
  async function poll() {
    if (!current() || pollStopped) return
    if (expired()) { expire(); return }
    try {
      const status = await api.getNameStatus(flow.name, abort.signal)
      if (!current()) return
      if (expired()) { expire(); return }
      if (status.status === 'active' && publicReached(status)) {
        const names = await api.listMyNames(loginMethod, { signal: abort.signal, expectedPubkey: owner })
        if (!current()) return
        if (expired()) { expire(); return }
        // A successful signed response breaks the transport-error streak.
        transientFailures = 0
        const own = names.find(entry => entry.name === flow.name && entry.status === 'active')
        options.onOwnershipChecked?.(!!own)
        if (!own) {
          // Three signed checks are enough to show that the public name belongs
          // to someone else. Stop polling but keep the expiry timer alive: the
          // UI must still transition out of the invoice when the deadline hits.
          ownershipMisses++
          if (ownershipMisses >= 3) { stopPolling(); return }
        } else {
          ownershipMisses = 0
          if (ownReached(own)) { stop(); options.onActivated(); return }
        }
      } else {
        // A successful public status is a successful transport round-trip,
        // even when the renewal target has not been reached yet. Do not let
        // isolated signer/list errors accumulate across healthy polls.
        ownershipMisses = 0
        transientFailures = 0
      }
    } catch {
      // A signer that rejects immediately must not turn into a signed-request
      // loop. Back off, then stop polling after a bounded number of failures;
      // the independent expiry timer still reports the invoice deadline.
      transientFailures++
      if (transientFailures >= 4) { stopPolling(); return }
    }
    if (current() && !pollStopped) {
      const retryDelay = transientFailures > 0
        ? Math.min(3_000 * 2 ** (transientFailures - 1), 60_000)
        : ownershipMisses > 0 ? Math.min(3_000 * ownershipMisses, 15_000) : 3_000
      timer = setTimeout(() => { void poll() }, retryDelay)
    }
  }
  scheduleExpiry()
  void poll()
  return stop
}
