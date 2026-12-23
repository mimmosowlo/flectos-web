import type { LoginMethod } from '../../store/authStore'
import type * as EntitlementApi from '../nostr/entitlementClient'
import { pendingTierFromError } from './errori'
import { daErrore, type Messaggio } from '../../i18n/messaggio'

type PurchaseApi = Pick<typeof EntitlementApi,
  'fetchCatalog' | 'reserveEntitlement' | 'renewEntitlement' | 'getEntitlementStatus'>

export interface EntitlementPurchaseState {
  tiers: EntitlementApi.TierCatalogEntry[] | null
  loadErr: boolean
  busy: boolean
  pendingTier: string | null
  error: Messaggio | null
  flow: { res: EntitlementApi.ReserveEntitlementResult; tier: string } | null
  activated: boolean
  expired: boolean
}

const initialState = (): EntitlementPurchaseState => ({
  tiers: null, loadErr: false, busy: false, pendingTier: null, error: null,
  flow: null, activated: false, expired: false,
})

/** One lifecycle per modal/identity. Polls finish before the next delay begins. */
export function createEntitlementPurchase(options: {
  service: 'calls' | 'inbox'
  loginMethod: LoginMethod
  api: PurchaseApi
  isCurrent: () => boolean
  onActivated: () => void
}) {
  const { service, loginMethod, api } = options
  let state = initialState()
  let generation = 0
  let stopped = true
  let abort: AbortController | null = null
  let pollTimer: ReturnType<typeof setTimeout> | undefined
  let expiryTimer: ReturnType<typeof setTimeout> | undefined
  const listeners = new Set<() => void>()
  const live = (token: number) => !stopped && token === generation && options.isCurrent()
  const update = (patch: Partial<EntitlementPurchaseState>) => {
    state = { ...state, ...patch }
    for (const listener of listeners) listener()
  }
  function stop() {
    stopped = true
    generation++
    clearTimeout(pollTimer)
    clearTimeout(expiryTimer)
    abort?.abort()
  }
  function activate(token: number) {
    if (!live(token) || state.activated) return
    clearTimeout(pollTimer)
    clearTimeout(expiryTimer)
    update({ activated: true })
    options.onActivated()
  }
  function startPolling(token: number, signal: AbortSignal) {
    const flow = state.flow!
    // Current servers provide the provider invoice deadline for both operations.
    // Bound an old/malformed response too, rather than leaving an invoice waiting
    // forever during a rolling deployment. The fallback starts at receipt.
    const suppliedDeadline = flow.res.reserved_until
    const deadline = typeof suppliedDeadline === 'number' && Number.isFinite(suppliedDeadline)
      ? suppliedDeadline : Math.floor(Date.now() / 1000) + 15 * 60
    const expired = () => Date.now() >= deadline * 1000
    const current = () => live(token) && state.flow === flow && !state.activated && !state.expired
    function expire() {
      if (!current()) return
      clearTimeout(pollTimer)
      update({ expired: true })
      abort?.abort()
    }
    if (expired()) { expire(); return }
    function scheduleExpiry() {
      if (!current()) return
      if (expired()) { expire(); return }
      expiryTimer = setTimeout(scheduleExpiry, Math.min(deadline * 1000 - Date.now(), 2_147_483_647))
    }
    scheduleExpiry()
    async function poll() {
      if (!current()) return
      if (expired()) { expire(); return }
      try {
        const status = await api.getEntitlementStatus({ service, loginMethod, signal })
        if (!current()) return
        if (expired()) { expire(); return }
        // A renewal can already be active in the same tier before it is paid.
        // The server target distinguishes the new credit from that old term.
        const target = flow.res.would_paid_until
        const credited = target == null || (status.paid_until != null && status.paid_until >= target)
        if (status.active && status.tier === flow.tier && credited) {
          activate(token)
          return
        }
      } catch {
        // Transient status/signing failures retry while this lifecycle is live.
      }
      if (current()) pollTimer = setTimeout(() => { void poll() }, 3000)
    }
    void poll()
  }
  function start() {
    stop()
    stopped = false
    const token = generation
    abort = new AbortController()
    const signal = abort.signal
    update(initialState())
    void api.fetchCatalog(service, signal).then(({ tiers }) => {
      if (live(token)) update(tiers.length ? { tiers } : { loadErr: true })
    }).catch(() => { if (live(token)) update({ loadErr: true }) })
  }
  async function buy(tier: string, consent: boolean) {
    const token = generation
    if (!consent || !live(token) || state.busy || state.activated || state.flow) return
    const signal = abort!.signal
    update({ busy: true, pendingTier: null, error: null })
    try {
      let res: EntitlementApi.ReserveEntitlementResult
      try {
        res = await api.reserveEntitlement({ service, tier, loginMethod, signal })
      } catch (error) {
        if (!live(token)) return
        if ((error as { status?: number } | null)?.status !== 409) throw error
        res = await api.renewEntitlement({ service, tier, loginMethod, signal })
      }
      if (!live(token)) return
      if (res.payment?.bolt11) {
        update({ flow: { res, tier } })
        startPolling(token, signal)
      } else if (res.payment) update({ error: { chiave: 'upgrade.errStub' } })
      else if (res.status === 'active') activate(token)
      else update({ error: { chiave: 'upgrade.errPayment' } })
    } catch (error) {
      if (live(token)) update({ pendingTier: pendingTierFromError(error), error: daErrore(error, 'upgrade.errGeneric') })
    } finally {
      if (live(token)) update({ busy: false })
    }
  }
  return {
    start, stop, buy,
    getSnapshot: () => state,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
}
