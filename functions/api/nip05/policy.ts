import { NIP05_POLICY } from '../../../shared/nip05Policy'
/** Public versioned catalog. Reservation and settlement remain authoritative. */
export const onRequestGet: PagesFunction = async () => new Response(JSON.stringify(NIP05_POLICY), {
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
})
