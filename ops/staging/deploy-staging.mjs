#!/usr/bin/env node
// Deploy staging con preflight obbligatorio, contesto Flectos imposto e
// configurazione materializzata in una directory priva di config antenate.
//
// Perché non si deploya da `ops/staging/deploy-staging`: Wrangler può risolvere
// un `wrangler.json` di una directory SUPERIORE e ignorare il TOML locale
// (verificato: parent con nome staging e UUID D1 di produzione, marcatore
// assente). Per questo la config viene copiata in una directory temporanea
// fuori dal repo, dove non esiste alcun `wrangler.*` negli antenati.
//
// Uso:
//   node ops/staging/deploy-staging.mjs            # preflight + istruzioni, NIENTE deploy
//   node ops/staging/deploy-staging.mjs --confirm  # preflight + deploy (solo con approvazione)
//   --keep  conserva la directory temporanea per ispezione
//
// Il token non viene mai stampato.

import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '../..')
const PREFLIGHT = resolve(HERE, 'preflight-deploy.mjs')
const TOML_SORGENTE = resolve(HERE, 'wrangler.staging.toml')
const WRANGLER = resolve(ROOT, 'node_modules/.bin/wrangler')

const ACCOUNT = 'e73728dbe06dbd9a0813e45e11a83b14'
const PROJECT = 'flectos-staging'
const CFRC = process.env.CLOUDFLARE_CONFIG ?? resolve(homedir(), '.config/cloudflare/config/default.json')

const log = (m) => console.log(m)
class ErroreDeploy extends Error {}
const fail = (m) => { throw new ErroreDeploy(m) }

function leggiConfig() {
  if (!existsSync(CFRC)) fail(`config del CLI cf assente: ${CFRC} (eseguire: cf auth login)`)
  return JSON.parse(readFileSync(CFRC, 'utf8'))
}

function tokenValido() {
  const c = leggiConfig()
  if (!c.oauth_token) return null
  const scad = Date.parse(c.expiration_time ?? '')
  if (!Number.isNaN(scad) && scad - Date.now() < 300_000) {
    // Il CLI rinnova e riscrive il file.
    try { execFileSync('cf', ['auth', 'whoami'], { stdio: 'ignore' }) } catch { /* valutato sotto */ }
    const dopo = leggiConfig()
    if (!dopo.oauth_token) return null
    if (Date.parse(dopo.expiration_time ?? '') <= Date.now()) return null
    return dopo.oauth_token
  }
  return c.oauth_token
}

function materializza() {
  if (!existsSync(TOML_SORGENTE)) fail(`manca ${TOML_SORGENTE}`)
  const dir = mkdtempSync(join(tmpdir(), 'flectos-staging-deploy-'))
  const toml = readFileSync(TOML_SORGENTE, 'utf8')
    .replace('pages_build_output_dir = "../../dist"', 'pages_build_output_dir = "dist"')
    .replace('migrations_dir = "../../migrations"', `migrations_dir = "${resolve(ROOT, 'migrations')}"`)
  writeFileSync(resolve(dir, 'wrangler.toml'), toml)
  writeFileSync(resolve(dir, 'package.json'), '{"name":"flectos-staging-deploy","private":true}\n')
  for (const nome of ['dist', 'functions', 'shared', 'node_modules']) {
    symlinkSync(resolve(ROOT, nome), resolve(dir, nome))
  }
  return dir
}

async function main() {
  const token = tokenValido()
  if (!token) fail('nessun token valido del CLI cf (eseguire: cf auth login)')
  // Contesto esplicito: preflight e Wrangler vedono SOLO questo account.
  const env = { ...process.env, CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: ACCOUNT }

  const deployDir = materializza()
  log(`▸ directory di deploy isolata: ${deployDir}`)
  try {
    log('▸ preflight (read-only)…')
    let esito
    try {
      esito = JSON.parse(execFileSync(process.execPath, [PREFLIGHT, '--dir', deployDir, '--json'], {
        cwd: ROOT, env, encoding: 'utf8',
      }))
    } catch (e) {
      try { esito = JSON.parse(e.stdout) } catch { fail(`preflight non eseguibile: ${String(e.message).slice(0, 300)}`) }
    }

    const falliti = (esito.checks ?? []).filter((c) => !c.ok)
    for (const c of esito.checks ?? []) {
      log(`  ${c.ok ? '✓' : '✘'} ${c.nome}${c.ok ? '' : ` — ${c.dettaglio}`}`)
    }
    if (!esito.go || falliti.length > 0) fail(`preflight NO-GO (${falliti.length} controlli falliti). Deploy non eseguito.`)
    log('  → preflight GO\n')

    if (!process.argv.includes('--confirm')) {
      log('Preflight superato. Deploy NON eseguito (manca --confirm).')
      log('Con approvazione esplicita: node ops/staging/deploy-staging.mjs --confirm')
      return
    }

    log(`▸ deploy su ${PROJECT} (account ${ACCOUNT})…`)
    const figlio = spawn(WRANGLER, ['pages', 'deploy', 'dist', '--project-name', PROJECT, '--branch', 'staging'], {
      cwd: deployDir, env, stdio: 'inherit',
    })
    const codice = await new Promise((ok) => figlio.on('exit', (c, s) => ok(c ?? (s ? 1 : 0))))
    if (codice !== 0) fail(`wrangler è uscito con codice ${codice}.`)

    log('\n▸ verifica del deployment…')
    const lista = JSON.parse(
      execFileSync('cf', ['pages', 'projects', 'deployments', 'list', '--project-name', PROJECT], {
        encoding: 'utf8', cwd: ROOT,
      }),
    )
    const ultimo = Array.isArray(lista) ? lista[0] : null
    if (!ultimo) fail('deploy terminato ma nessun deployment risulta sul progetto: indagare.')
    log(`  deployment ${ultimo.id ?? '?'} · ${ultimo.created_on ?? '?'} · ambiente ${ultimo.environment ?? '?'}`)
    log('\n✔ Deploy staging completato. Verificare ora: accesso Access, pausa 503, isolamento.')
  } finally {
    if (process.argv.includes('--keep')) log(`Directory conservata: ${deployDir}`)
    else rmSync(deployDir, { recursive: true, force: true })
  }
}

try {
  await main()
} catch (e) {
  if (e instanceof ErroreDeploy) {
    console.error(`\n✘ ${e.message}`)
    process.exitCode = 1
  } else {
    throw e
  }
}
