import { NIP05_POLICY, parseNip05Policy, type Nip05Policy } from '../../../shared/nip05Policy'
import { backendFetch, getBackendOrigin } from '../desktop/bridge'

export interface Nip05PolicyState { policy: Nip05Policy; source: 'network' | 'cache' | 'embedded' }
const CACHE_KEY = 'flectos.nip05.policy.v1'
let cached: Nip05Policy | null = null
let generation = 0

export async function loadNip05Policy(
  fetcher: (input: string, init?: RequestInit) => Promise<Response> = backendFetch,
): Promise<Nip05PolicyState> {
  const request = ++generation
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 5000)
  try {
    const response = await fetcher(`${getBackendOrigin()}/api/nip05/policy`, { headers: { Accept: 'application/json' }, signal: controller.signal })
    if (!response.ok) throw new Error(`policy ${response.status}`)
    const policy = parseNip05Policy(await response.json())
    if (!policy) throw new Error('Unsupported NIP-05 policy')
    if (request === generation) {
      cached = policy
      try { localStorage.setItem(CACHE_KEY, JSON.stringify(policy)) } catch { /* storage is optional */ }
    }
    return { policy, source: 'network' }
  } catch {
    if (!cached) {
      try { cached = parseNip05Policy(JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null')) } catch { /* private mode / old cache */ }
    }
    return { policy: cached ?? NIP05_POLICY, source: cached ? 'cache' : 'embedded' }
  } finally { clearTimeout(timeout) }
}
