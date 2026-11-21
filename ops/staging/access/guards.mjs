// Guardie condivise da apply-access.mjs e verify-access.mjs.
//
// Perché un modulo: i confronti di sicurezza devono essere identici nei due
// script. Qui stanno le regole "strette", testabili senza rete.

/** L'account effettivo del CLI deve essere esattamente quello atteso, unico. */
export function accountAtteso(whoami, atteso) {
  if (!whoami || whoami.authenticated !== true) return false
  const accounts = Array.isArray(whoami.accounts) ? whoami.accounts : []
  // Più account = contesto ambiguo: non si sceglie da soli.
  return accounts.length === 1 && accounts[0].id === atteso
}

// Le regole Include sono in OR: ogni voce in più AMPLIA l'accesso. Per
// l'equivalenza si pretende l'insieme esatto di regole email, senza altri tipi.
function regoleEmail(include) {
  if (!Array.isArray(include)) return null
  const out = []
  for (const r of include) {
    if (!r || typeof r !== 'object') return null
    const chiavi = Object.keys(r)
    if (chiavi.length !== 1 || chiavi[0] !== 'email') return null // everyone, service_token, group, ip, ...
    const email = r.email && r.email.email
    if (typeof email !== 'string' || !email) return null
    out.push(email.toLowerCase())
  }
  return out.sort()
}

/** La policy esistente è esattamente quella attesa? */
export function policyEquivalente(policy, atteso) {
  if (!policy || !atteso) return false
  if (policy.name !== atteso.name) return false
  if (policy.decision !== 'allow' || atteso.decision !== 'allow') return false
  if (policy.reusable === false) return false
  if ((policy.exclude || []).length !== 0) return false
  if ((policy.require || []).length !== 0) return false
  const a = regoleEmail(policy.include)
  const b = regoleEmail(atteso.include)
  if (!a || !b) return false
  return a.length === b.length && a.every((e, i) => e === b[i])
}

/** L'app esistente è esattamente quella attesa? */
export function appEquivalente(app, atteso) {
  if (!app || !atteso) return false
  if (app.name !== atteso.name) return false
  if (app.domain !== atteso.domain) return false
  if (app.type !== atteso.type) return false
  if (app.session_duration !== atteso.session_duration) return false
  if (Boolean(app.auto_redirect_to_identity) !== Boolean(atteso.auto_redirect_to_identity)) return false

  // Destinazioni: una sola, esattamente l'host del piano, nessun override.
  const dest = Array.isArray(app.destinations) ? app.destinations : []
  if (dest.length !== 1) return false
  if (dest[0].type !== 'public' || dest[0].uri !== atteso.destinations[0].uri) return false
  if ((dest[0].overrides || []).length !== 0) return false

  // IdP: esattamente quello atteso (non basta "uno qualsiasi").
  const idps = Array.isArray(app.allowed_idps) ? app.allowed_idps : []
  if (idps.length !== 1 || idps[0] !== atteso.allowed_idps[0]) return false

  // Policy: esattamente quella attesa, senza altre collegate.
  const pol = Array.isArray(app.policies) ? app.policies : []
  if (pol.length !== 1 || pol[0].id !== atteso.policies[0].id) return false

  return true
}

const HOST_STAGING = 'flectos-staging.pages.dev'

/**
 * L'app è INTERAMENTE nel perimetro? Non basta che un host appartenga allo
 * staging: una destinazione esterna aggiunta all'app deve bloccare il rollback.
 * Regole: dominio nel piano, UNA sola destinazione public, uguale al dominio,
 * nessun override, ogni host (dominio e destinazioni) nel piano.
 */
export function appRientraNelPiano(app, hosts) {
  if (!app || !Array.isArray(hosts) || hosts.length === 0) return false
  const ammessi = new Set(hosts)
  if (!app.domain || !ammessi.has(app.domain)) return false
  const dest = Array.isArray(app.destinations) ? app.destinations : []
  if (dest.length !== 1) return false
  if (dest[0].type !== 'public') return false
  if (dest[0].uri !== app.domain) return false
  if ((dest[0].overrides || []).length !== 0) return false
  const host = [app.domain, ...dest.map((d) => d.uri)]
  return host.every((h) => Boolean(h) && ammessi.has(h))
}

/** Solo hostname https dello staging; qualunque host di produzione è rifiutato. */
export function hostConsentito(raw) {
  let u
  try {
    u = new URL(raw)
  } catch {
    return false
  }
  if (u.protocol !== 'https:') return false
  const host = u.hostname.toLowerCase()
  // Qualsiasi host di produzione (flectos.com e sottodomini) è fuori perimetro.
  if (host === 'flectos.com' || host.endsWith('.flectos.com')) return false
  return host === HOST_STAGING || host.endsWith(`.${HOST_STAGING}`)
}

/**
 * Normalizza la base di verifica: solo origine dello staging, senza path,
 * query o frammento. `https://host/#/chat` non è una base valida: costruendo
 * `base + '/api/...'` il frammento assorbirebbe il percorso e la richiesta
 * finirebbe sulla home, dichiarando "verificata" una rotta mai chiamata.
 */
export function baseStaging(raw) {
  let u
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  if (u.protocol !== 'https:') return null
  if (u.username || u.password) return null
  if (u.search || u.hash) return null
  if (u.pathname !== '/' && u.pathname !== '') return null
  const host = u.hostname.toLowerCase()
  if (host === 'flectos.com' || host.endsWith('.flectos.com')) return null
  if (!(host === HOST_STAGING || host.endsWith(`.${HOST_STAGING}`))) return null
  return u.origin
}

/**
 * Il redirect punta ESATTAMENTE al team domain Access? Un "contiene
 * cloudflareaccess.com" accetterebbe anche https://evil.test/?x=cloudflareaccess.com.
 */
export function redirectAccessValido(location, authDomain) {
  if (!location || !authDomain) return false
  let u
  try {
    u = new URL(location)
  } catch {
    return false
  }
  return u.protocol === 'https:' && u.hostname.toLowerCase() === authDomain.toLowerCase()
}

/**
 * Pianifica il rollback verificando che il journal descriva SOLO risorse
 * staging esistenti. Lancia un errore (prima di qualsiasi cancellazione) se
 * anche una sola voce è fuori perimetro. Funzione pura: testabile con un
 * `remoto` simulato, senza toccare risorse reali.
 */
export function pianificaRollback(stato, remoto, piano) {
  if (!stato || !piano || stato.account !== piano.account) {
    throw new Error(`journal di un altro account (${stato && stato.account})`)
  }
  const hostPiano = new Set(piano.hosts)
  const appRemote = new Map(((remoto && remoto.apps) || []).map((a) => [a.id, a]))
  const polRemote = new Map(((remoto && remoto.policies) || []).map((p) => [p.id, p]))

  const apps = []
  for (const voce of stato.apps || []) {
    if (voce.created !== true) continue
    const reale = appRemote.get(voce.id)
    if (!reale) throw new Error(`app ${voce.id} non presente nell'account: journal non coerente, rollback rifiutato`)
    if (voce.host && voce.host !== reale.domain) {
      throw new Error(`journal incoerente per ${voce.id}: host ${voce.host} != ${reale.domain}`)
    }
    if (!appRientraNelPiano(reale, [...hostPiano])) {
      const esterni = [...new Set(
        [reale.domain, ...((reale.destinations || []).map((d) => d.uri))].filter((h) => !hostPiano.has(h)),
      )]
      throw new Error(
        `app ${voce.id} (${reale.domain}) non è interamente nel perimetro staging` +
        `${esterni.length ? ` — host esterni: ${esterni.join(', ')}` : ' — destinazioni/override non ammessi'}: rollback rifiutato`,
      )
    }
    apps.push({ id: reale.id, host: reale.domain })
  }

  let policy = null
  if (stato.policy?.created === true) {
    const p = polRemote.get(stato.policy.id)
    if (!p) throw new Error(`policy ${stato.policy.id} non presente nell'account: journal non coerente, rollback rifiutato`)
    if (p.name !== piano.policy.name) {
      throw new Error(`policy ${p.id} ("${p.name}") non è quella dello staging: rollback rifiutato`)
    }
    const estranee = ((remoto && remoto.apps) || []).filter(
      (a) => (a.policies || []).some((r) => r.id === p.id) && !apps.some((x) => x.id === a.id),
    )
    if (estranee.length) {
      throw new Error(
        `policy collegata ad app fuori perimetro (${estranee.map((a) => a.domain).join(', ')}): rollback rifiutato`,
      )
    }
    policy = { id: p.id, name: p.name }
  }
  return { apps, policy }
}
