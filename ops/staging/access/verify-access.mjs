#!/usr/bin/env node
// Verifica del piano Access. Due modalità, entrambe esplicite.
//
//   --preflight (default)  sola lettura: le risorse corrispondono ESATTAMENTE al piano
//   --postdeploy <url>     richieste HTTP non autenticate al solo host di staging
//
// Confronti strict con le guardie condivise: regole Include in più (che in OR
// allargano l'accesso), IdP diverso, destinazioni/policy extra vengono rifiutati.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  accountAtteso,
  appEquivalente,
  baseStaging,
  policyEquivalente,
  redirectAccessValido,
} from './guards.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '../../..') // root web
const PLAN = JSON.parse(readFileSync(resolve(HERE, 'plan.json'), 'utf8'))
const IDENTITA = resolve(HERE, 'identities.json')

const args = process.argv.slice(2)
const ha = (f) => args.includes(f)
const valore = (f) => { const i = args.indexOf(f); return i === -1 ? undefined : args[i + 1] }
const log = (m) => console.log(m)
const cf = (...a) => JSON.parse(execFileSync('cf', a, { encoding: 'utf8', cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] }))

let problemi = 0
function esito(ok, nome, dettaglio = '') {
  if (!ok) problemi += 1
  log(`${ok ? '[ OK ]' : '[FAIL]'} ${nome.padEnd(42)} ${dettaglio}`)
}

function leggiIdentita() {
  if (!existsSync(IDENTITA)) return null
  const i = JSON.parse(readFileSync(IDENTITA, 'utf8'))
  return i.confirmed === true && Array.isArray(i.emails) && i.emails.length ? i : null
}

function corpoAttesoPolicy(identita) {
  return {
    name: PLAN.policy.name,
    decision: 'allow',
    include: identita.emails.map((email) => ({ email: { email } })),
    exclude: [],
    require: [],
  }
}

function corpoAttesoApp(template, policyId, idpId) {
  const app = JSON.parse(readFileSync(resolve(HERE, template), 'utf8'))
  app.allowed_idps = [idpId]
  app.policies = [{ id: policyId, precedence: 1 }]
  return app
}

function preflight() {
  const identita = leggiIdentita()
  esito(Boolean(identita), 'identità confermate', identita ? `${identita.emails.length} email` : 'identities.json assente')

  let who = null
  try {
    who = cf('auth', 'whoami')
  } catch { /* riportato come FAIL sotto */ }
  esito(accountAtteso(who, PLAN.account), 'account CLI', PLAN.account)

  const progetto = cf('pages', 'projects', 'get', PLAN.project.name)
  esito(progetto.id === PLAN.project.id, 'progetto Pages', `${progetto.name} ${progetto.id}`)
  const deploy = cf('pages', 'projects', 'deployments', 'list', '--project-name', PLAN.project.name)
  log(`[INFO] deployment esistenti: ${Array.isArray(deploy) ? deploy.length : 0}`)

  const apps = cf('zero-trust', 'access', 'applications', 'list')
  const policies = cf('zero-trust', 'access', 'policies', 'list')

  const policy = (policies || []).find((p) => p.name === PLAN.policy.name)
  esito(Boolean(policy), 'policy condivisa', policy ? policy.id : 'assente')

  if (identita && policy) {
    esito(policyEquivalente(policy, corpoAttesoPolicy(identita)), 'policy: corrisponde esattamente', 'Include/require/exclude/decision')
  }

  // IdP atteso dal tipo confermato.
  let idpId = null
  if (identita) {
    const idp = cf('zero-trust', 'identity-providers', 'list').find((i) => i.type === identita.idp)
    idpId = idp ? idp.id : null
    esito(Boolean(idpId), 'IdP atteso disponibile', identita.idp)
  }

  for (const a of PLAN.apps) {
    const app = (apps || []).find(
      (x) => x.domain === a.host || (x.destinations || []).some((d) => d.uri === a.host),
    )
    if (!app) {
      esito(false, `app ${a.host}`, 'assente')
      continue
    }
    if (!identita || !policy || !idpId) {
      esito(false, `app ${a.host}: confronto`, 'mancano identità/policy/IdP per il confronto')
      continue
    }
    const atteso = corpoAttesoApp(a.template, policy.id, idpId)
    esito(appEquivalente(app, atteso), `app ${a.host}: corrisponde esattamente`, 'nome, dominio, IdP, destinazioni, policy, sessione')
  }

  if (policy) {
    const estranee = (apps || []).filter(
      (x) => (x.policies || []).some((r) => r.id === policy.id) &&
        !PLAN.apps.some((a) => a.host === x.domain || (x.destinations || []).some((d) => d.uri === a.host)),
    )
    esito(estranee.length === 0, 'policy non collegata ad app estranee', estranee.map((x) => x.domain).join(', '))
  }

  const prod = (apps || []).filter(
    (x) => x.domain === 'flectos.com' || (x.domain || '').endsWith('.flectos.com'),
  )
  // openclaw.flectos.com è preesistente e non nostra: si segnala, non si tocca.
  const nostre = prod.filter((x) => (x.name || '').toLowerCase().includes('staging'))
  esito(nostre.length === 0, 'nessuna app staging su host di produzione', nostre.map((x) => x.domain).join(', '))

  log('\nMatrice manuale post-deploy (browser, da compilare):')
  log('  [ ] non autenticato su host principale → login Access, nessun contenuto')
  log('  [ ] non autenticato su host preview → login Access')
  log('  [ ] non autenticato su /api/* → login Access, nessun JSON')
  log('  [ ] identità autorizzata → app utilizzabile, fetch same-origin ok')
  log('  [ ] identità non autorizzata → blocco Access')
  log('  [ ] reserve/renew → 503 INVOICE_CREATION_PAUSED dopo il login')
  log('  [ ] nessuna richiesta a flectos.com / inbox.flectos.com dal client staging')

  log(`\n${problemi === 0 ? 'PREFLIGHT OK' : `PREFLIGHT: ${problemi} problemi`}`)
  process.exitCode = problemi === 0 ? 0 : 1
}

async function postdeploy(base) {
  if (!ha('--confirm-network')) {
    log('Richieste di rete non eseguite: aggiungere --confirm-network.')
    process.exitCode = 2
    return
  }
  // Solo staging e solo origine: path, query e frammento sono rifiutati prima
  // di ogni richiesta (un frammento farebbe collassare i percorsi sulla home).
  const origin = baseStaging(base)
  if (!origin) {
    log(`URL rifiutato: ${base}. Ammessa solo l'origine https di flectos-staging.pages.dev (niente path, query o frammento).`)
    process.exitCode = 2
    return
  }
  const deploy = cf('pages', 'projects', 'deployments', 'list', '--project-name', PLAN.project.name)
  if (!Array.isArray(deploy) || deploy.length === 0) {
    log('Nessun deployment pubblicato: verifica post-deploy non applicabile.')
    process.exitCode = 2
    return
  }
  const org = cf('zero-trust', 'organizations', 'list')
  const authDomain = org.auth_domain
  if (!authDomain) {
    log('Team domain non disponibile: impossibile validare il redirect.')
    process.exitCode = 2
    return
  }

  for (const [nome, percorso, init] of [
    ['home', '/', { redirect: 'manual' }],
    ['api reserve', '/api/nip05/reserve', { method: 'POST', body: 'not-json', redirect: 'manual' }],
  ]) {
    const richiesta = new URL(percorso, origin).href
    const r = await fetch(richiesta, init)
    const location = r.headers.get('location') || ''
    const protetto = r.status >= 300 && r.status < 400 && redirectAccessValido(location, authDomain)
    let dove = location.slice(0, 60)
    try { dove = new URL(location).hostname } catch { /* resta il troncato */ }
    esito(protetto, `${nome}: protetto da Access`, `${r.status} → ${dove} [${richiesta}]`)
  }
  log(`\n${problemi === 0 ? 'POST-DEPLOY OK (solo richieste non autenticate)' : 'POST-DEPLOY: problemi'}`)
  process.exitCode = problemi === 0 ? 0 : 1
}

if (ha('--postdeploy')) {
  await postdeploy(valore('--postdeploy') ?? '')
} else {
  preflight()
}
