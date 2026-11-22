#!/usr/bin/env node
// Applica (o solo mostra) il piano Access dello staging.
//
// Regole di sicurezza:
//   - default: DRY-RUN. Non scrive nulla.
//   - --apply richiede --confirm-access E identities.json con confirmed:true.
//   - nessuna regola bypass/everyone/service_token; nessun override pubblico.
//   - idempotente: se esiste già una risorsa equivalente la riusa; se esiste ma
//     differisce, si ferma senza modificarla (risorsa ambigua).
//   - registra gli ID creati in un file privato; --rollback elimina SOLO quelli.
//
// Uso:
//   node ops/staging/access/apply-access.mjs                 # dry-run
//   node ops/staging/access/apply-access.mjs --status        # sola lettura
//   node ops/staging/access/apply-access.mjs --apply --confirm-access
//   node ops/staging/access/apply-access.mjs --rollback --confirm-rollback [--state FILE]

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { accountAtteso, appEquivalente, pianificaRollback, policyEquivalente } from './guards.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '../../..') // root web
const PRIVATE = resolve(ROOT, 'ops/staging/private')
const PLAN = JSON.parse(readFileSync(resolve(HERE, 'plan.json'), 'utf8'))
const IDENTITA = resolve(HERE, 'identities.json')

const args = process.argv.slice(2)
const ha = (f) => args.includes(f)
const valore = (f) => { const i = args.indexOf(f); return i === -1 ? undefined : args[i + 1] }

const MODALITA = ha('--apply') ? 'apply' : ha('--rollback') ? 'rollback' : ha('--status') ? 'status' : 'dry-run'

class Errore extends Error {}
const stop = (m) => { throw new Errore(m) }
const log = (m) => console.log(m)

function cf(...a) {
  return JSON.parse(execFileSync('cf', a, { encoding: 'utf8', cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] }))
}
function cfMutable(...a) {
  return JSON.parse(execFileSync('cf', a, { encoding: 'utf8', cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] }))
}

// --- identità ---------------------------------------------------------------
function leggiIdentita() {
  if (!existsSync(IDENTITA)) return null
  const i = JSON.parse(readFileSync(IDENTITA, 'utf8'))
  if (i.confirmed !== true) return null
  if (!Array.isArray(i.emails) || i.emails.length === 0) stop('identities.json senza emails')
  if (!['onetimepin', 'cloudflare'].includes(i.idp)) stop(`idp non ammesso: ${i.idp}`)
  const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
  for (const e of i.emails) if (!emailRe.test(e)) stop(`email non valida: ${e}`)
  if (new Set(i.emails).size !== i.emails.length) stop('email duplicate')
  return i
}

function regoleInclude(emails) {
  return emails.map((email) => ({ email: { email } }))
}

// --- costruzione dei corpi --------------------------------------------------
function corpoPolicy(identita) {
  const t = JSON.parse(readFileSync(resolve(HERE, PLAN.policy.template), 'utf8'))
  t.include = regoleInclude(identita.emails)
  return t
}

function corpoApp(template, policyId, idpId) {
  const app = JSON.parse(readFileSync(resolve(HERE, template), 'utf8'))
  app.allowed_idps = [idpId]
  app.policies = [{ id: policyId, precedence: 1 }]
  return app
}

function valida(body, tipo) {
  const testo = JSON.stringify(body).toLowerCase()
  for (const vietato of ['"bypass"', '"everyone"', '"service_token"', '"any_valid_service_token"']) {
    if (testo.includes(vietato)) stop(`${tipo}: contiene ${vietato}`)
  }
  if (tipo === 'app') {
    for (const d of body.destinations || []) {
      if ((d.overrides || []).length) stop(`${tipo}: destination override non ammessi`)
      if (d.type !== 'public') stop(`${tipo}: destination non public`)
    }
    if (!Array.isArray(body.allowed_idps) || body.allowed_idps.length !== 1) stop(`${tipo}: allowed_idps deve avere un solo IdP`)
    if (!['self_hosted'].includes(body.type)) stop(`${tipo}: type inatteso`)
  }
}

// --- risorse esistenti ------------------------------------------------------
function statoRemoto() {
  const apps = cf('zero-trust', 'access', 'applications', 'list')
  const policies = cf('zero-trust', 'access', 'policies', 'list')
  const idps = cf('zero-trust', 'identity-providers', 'list')
  return { apps, policies, idps }
}

function trovaPolicy(remoto, corpo) {
  const stessa = (remoto.policies || []).filter((p) => p.name === corpo.name)
  if (stessa.length === 0) return null
  if (stessa.length > 1) stop(`più policy con nome "${corpo.name}": risorsa ambigua, intervento manuale`)
  // Confronto STRETTO: Include è in OR, quindi una regola in più allarga
  // l'accesso. require/exclude non vuoti o decision diversa non sono equivalenti.
  if (!policyEquivalente(stessa[0], corpo)) {
    stop(`policy "${corpo.name}" esiste ma differisce (regole Include/require/exclude, decision o reusable): non la modifico`)
  }
  return stessa[0]
}

function trovaApp(remoto, corpo) {
  const host = corpo.domain
  const stessa = (remoto.apps || []).filter(
    (a) => a.domain === host || (a.destinations || []).some((d) => d.uri === host),
  )
  if (stessa.length === 0) return null
  if (stessa.length > 1) stop(`più app per ${host}: risorsa ambigua, intervento manuale`)
  // Confronto STRETTO: IdP esatto (non "uno qualsiasi"), una sola destinazione
  // senza override, una sola policy, sessione e redirect allineati.
  if (!appEquivalente(stessa[0], corpo)) {
    stop(`app per ${host} esiste ma differisce (IdP, destinazioni, override, policy o sessione): non la modifico`)
  }
  return stessa[0]
}

// --- stato locale ------------------------------------------------------------
function statoFile() {
  const esplicito = valore('--state')
  if (esplicito) return resolve(esplicito)
  // File unico: più esecuzioni non devono far perdere la memoria di cosa è
  // stato creato davvero (con file timestampati, il rollback leggeva l'ultimo,
  // dove tutto risultava "riusato", e non eliminava nulla).
  const canonico = resolve(PRIVATE, 'access-state.json')
  return existsSync(canonico) ? canonico : null
}

function percorsoStato() {
  mkdirSync(PRIVATE, { recursive: true, mode: 0o700 })
  return resolve(PRIVATE, 'access-state.json')
}

function salvaStato(dati, percorso) {
  writeFileSync(percorso, JSON.stringify(dati, null, 2) + '\n', { mode: 0o600 })
  return percorso
}

// --- azioni ------------------------------------------------------------------
function crea(tipo, body) {
  const dir = mkdtempSync(join(tmpdir(), 'flectos-access-'))
  const f = resolve(dir, 'body.json')
  writeFileSync(f, JSON.stringify(body))
  try {
    const cmd = tipo === 'policy'
      ? ['zero-trust', 'access', 'policies', 'create', '--body', `@${f}`]
      : ['zero-trust', 'access', 'applications', 'create', '--body', `@${f}`]
    return cfMutable(...cmd)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// Verifica che il journal descriva SOLO risorse staging esistenti. Gira prima
// di ogni cancellazione: un journal di un'altra operazione (o con ID estranei,
// o un'app con destinazioni esterne) non deve poter cancellare nulla.
function verificaRollback(stato) {
  const remoto = statoRemoto()
  try {
    return pianificaRollback(stato, remoto, { account: PLAN.account, hosts: PLAN.apps.map((a) => a.host), policy: PLAN.policy })
  } catch (e) {
    stop(e instanceof Error ? e.message : String(e))
  }
}

function esegui() {
  // Vincolo di account PRIMA di qualsiasi lettura o scrittura: il CLI potrebbe
  // essere autenticato su un altro account.
  let who
  try {
    who = cf('auth', 'whoami')
  } catch (e) {
    stop(`impossibile leggere l'account del CLI cf (${String(e.message).split('\n')[0]}). Nessuna operazione eseguita.`)
  }
  if (!accountAtteso(who, PLAN.account)) {
    const ids = (who.accounts || []).map((a) => a.id).join(', ') || 'nessuno'
    stop(`account CLI non valido (atteso ${PLAN.account}, trovati ${ids}). Nessuna operazione eseguita.`)
  }
  const identita = leggiIdentita()
  const remoto = statoRemoto()

  if (MODALITA === 'status') {
    const noti = PLAN.apps.map((a) => a.host)
    for (const host of noti) {
      const a = (remoto.apps || []).find((x) => x.domain === host)
      log(`${host}: ${a ? `app ${a.id} (${a.name})` : 'nessuna app'}`)
      if (a) log(`   policy: ${(a.policies || []).map((p) => p.id).join(', ') || 'nessuna'}`)
    }
    const p = (remoto.policies || []).find((x) => x.name === PLAN.policy.name)
    log(`policy condivisa "${PLAN.policy.name}": ${p ? p.id : 'assente'}`)
    return
  }

  if (MODALITA === 'rollback') {
    const f = statoFile()
    if (!f || !existsSync(f)) stop('nessun file di stato trovato: niente da ripristinare')
    const stato = JSON.parse(readFileSync(f, 'utf8'))
    const piano = verificaRollback(stato)
    if (!ha('--confirm-rollback')) {
      log(`Stato: ${f}`)
      log('Rollback verificato in ANTEPRIMA (nessuna scrittura). Eliminerebbe:')
      for (const app of [...piano.apps].reverse()) log(`  app ${app.id} ${app.host}`)
      if (piano.policy) log(`  policy ${piano.policy.id} ${piano.policy.name}`)
      log('Per eseguire: --rollback --confirm-rollback')
      return
    }
    log(`Stato: ${f}`)
    for (const app of [...piano.apps].reverse()) {
      cfMutable('zero-trust', 'access', 'applications', 'delete', app.id)
      log(`eliminata app ${app.id} (${app.host})`)
    }
    if (piano.policy) {
      cfMutable('zero-trust', 'access', 'policies', 'delete', piano.policy.id)
      log(`eliminata policy ${piano.policy.id}`)
    } else {
      log('policy non creata da noi: salto')
    }
    log('Rollback completato (solo risorse registrate).')
    return
  }

  // dry-run / apply
  if (!identita) {
    log('Identità NON confermate: manca identities.json con confirmed:true.')
    log('Dry-run strutturale (senza email):')
    for (const a of PLAN.apps) {
      log(`- app ${a.host} → policy "${PLAN.policy.name}", IdP da identities.json`)
    }
    log('- policy riutilizzabile con le sole email confermate')
    log('\nNessuna chiamata di scrittura eseguita.')
    return
  }

  const idp = (remoto.idps || []).find((i) => i.type === identita.idp)
  if (!idp) stop(`IdP "${identita.idp}" non presente nell'account`)
  if (identita.idp === 'cloudflare') {
    // L'IdP "cloudflare" ha restrict_to_account_members: true.
    // Un 401 transitorio non deve far saltare il controllo: si ritenta una
    // volta, poi si interrompe senza scrivere nulla (fail-closed).
    let membri = null
    for (let tentativo = 1; tentativo <= 2 && membri === null; tentativo += 1) {
      try {
        membri = cf('accounts', 'members', 'list')
          .map((m) => (m.user && m.user.email ? m.user.email.toLowerCase() : ''))
          .filter(Boolean)
      } catch (e) {
        if (tentativo === 2) stop(`impossibile verificare i membri dell'account (${String(e.message).split('\n')[0]}). Nessuna scrittura eseguita.`)
        execFileSync('sleep', ['2'])
      }
    }
    const fuori = identita.emails.filter((e) => !membri.includes(e.toLowerCase()))
    if (fuori.length) stop(`IdP cloudflare accetta solo membri dell'account; non membri: ${fuori.join(', ')}`)
  }

  const policyBody = corpoPolicy(identita)
  valida(policyBody, 'policy')

  const esistente = trovaPolicy(remoto, policyBody)
  const piani = PLAN.apps.map((a) => {
    const body = corpoApp(a.template, esistente ? esistente.id : '__POLICY_ID__', idp.id)
    valida(body, 'app')
    return { ...a, body, esistente: trovaApp(remoto, body) }
  })

  if (MODALITA === 'dry-run') {
    log('DRY-RUN — nessuna scrittura.')
    log(`account: ${PLAN.account}`)
    log(`policy: ${esistente ? `riuso ${esistente.id}` : 'creazione'}`)
    log(JSON.stringify(policyBody, null, 2))
    for (const p of piani) {
      log(`\napp ${p.host}: ${p.esistente ? `riuso ${p.esistente.id}` : 'creazione'}`)
      log(JSON.stringify(p.body, null, 2))
    }
    return
  }

  if (!ha('--confirm-access')) stop('--apply richiede --confirm-access')

  const file = percorsoStato()
  const precedente = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
  const stato = { startedAt: new Date().toISOString(), account: PLAN.account, policy: null, apps: [] }
  // Lo stato è salvato dopo OGNI creazione: un fallimento parziale deve poter
  // essere ripristinato con --rollback, che conosce solo ciò che è registrato.
  // I flag `created` sopravvivono alle esecuzioni successive.

  const policy = esistente ?? crea('policy', policyBody)
  const policyCreataPrima = precedente?.policy?.id === policy.id && precedente.policy.created === true
  stato.policy = { id: policy.id, name: policy.name, created: policyCreataPrima || !esistente }
  salvaStato(stato, file)
  log(`policy ${policy.id} (${esistente ? 'riusata' : 'creata'})`)

  for (const p of piani) {
    const body = { ...p.body, policies: [{ id: policy.id, precedence: 1 }] }
    const app = p.esistente ?? crea('app', body)
    const appCreataPrima = (precedente?.apps || []).some((x) => x.id === app.id && x.created === true)
    stato.apps.push({ id: app.id, host: p.host, created: appCreataPrima || !p.esistente })
    salvaStato(stato, file)
    log(`app ${app.id} ${p.host} (${p.esistente ? 'riusata' : 'creata'})`)
  }

  log(`\nStato salvato in ${file}`)
  log('Verificare ora con: node ops/staging/access/verify-access.mjs')
}

try {
  esegui()
} catch (e) {
  if (e instanceof Errore) {
    console.error(`\n✘ ${e.message}`)
    process.exitCode = 1
  } else {
    throw e
  }
}
