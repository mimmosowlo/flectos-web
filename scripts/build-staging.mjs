#!/usr/bin/env node
// Build di staging con marcatura prodotta SOLO a catena conclusa.
//
// Perché non un hook di Vite: `writeBundle`/`closeBundle` possono girare prima
// della fase finale della PWA, o anche in errore. In quel caso restava una
// marcatura fresca su un `dist/` incompleto (service worker con
// `self.__WB_MANIFEST` non sostituito) e il preflight dava GO.
//
// Qui invece:
//   1. la marcatura precedente viene CANCELLATA subito;
//   2. `build()` viene atteso: risolve solo quando tutte le fasi, PWA inclusa,
//      sono terminate;
//   3. gli artefatti vengono verificati (build id, service worker compilato);
//   4. solo allora si scrive la marcatura.
//
// Uso: npm run build:staging   (che esegue prima i controlli TypeScript)

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { newestSourceMtimeMs } from './lib/source-mtime.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DIST = resolve(ROOT, 'dist')
const MARCATURA = resolve(DIST, 'staging-build.json')

// 1. Invalida subito: una build che fallisce non deve lasciare una marcatura valida.
try {
  rmSync(MARCATURA, { force: true })
} catch (e) {
  console.error(`✘ impossibile invalidare la marcatura precedente (${String(e.message).slice(0, 200)}).`)
  process.exit(1)
}

// 2. Typecheck DENTRO l'orchestratore, dopo l'invalidazione: se `tsc` fallisse
// prima (com'era nella catena npm), la marcatura precedente resterebbe valida
// e il preflight darebbe GO su un albero che non compila.
function typecheck(args, etichetta) {
  try {
    execFileSync(resolve(ROOT, 'node_modules/.bin/tsc'), args, { cwd: ROOT, stdio: 'inherit' })
  } catch {
    console.error(`\n✘ typecheck fallito (${etichetta}): nessuna marcatura scritta.`)
    process.exit(1)
  }
}
typecheck(['--noEmit'], 'tsconfig.json')
typecheck(['-p', 'tsconfig.functions.json', '--noEmit'], 'tsconfig.functions.json')

// 3. Build completa. Se una fase (PWA compresa) lancia, non si prosegue.
try {
  await build({ mode: 'staging', root: ROOT })
} catch (e) {
  console.error('\n✘ build di staging fallita: nessuna marcatura scritta.')
  console.error(String(e instanceof Error ? e.message : e).slice(0, 500))
  process.exit(1)
}

// 4. Verifica degli artefatti: senza queste prove la marcatura non si scrive.
const htmlPath = resolve(DIST, 'index.html')
if (!existsSync(htmlPath)) {
  console.error('✘ dist/index.html assente.')
  process.exit(1)
}
const html = readFileSync(htmlPath, 'utf8')
const buildId = html.match(/<meta name="flectos-build-id" content="([^"]+)"/)?.[1]
if (!buildId) {
  console.error('✘ build id assente in index.html: build non staging.')
  process.exit(1)
}

const swPath = resolve(DIST, 'sw.js')
if (!existsSync(swPath)) {
  console.error('✘ dist/sw.js assente: service worker non generato.')
  process.exit(1)
}
const sw = readFileSync(swPath, 'utf8')
if (sw.includes('self.__WB_MANIFEST')) {
  console.error('✘ service worker incompleto: placeholder self.__WB_MANIFEST non sostituito.')
  process.exit(1)
}
if (sw.length < 1000) {
  console.error(`✘ service worker sospettosamente piccolo (${sw.length} byte).`)
  process.exit(1)
}

for (const rel of ['manifest.json', 'sw.mjs']) {
  if (!existsSync(resolve(DIST, rel))) console.warn(`⚠ dist/${rel} assente (non bloccante).`)
}

// 5. Marcatura: descrive gli artefatti appena verificati.
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim()
const newest = newestSourceMtimeMs(ROOT, [
  'src', 'functions', 'shared', 'index.html', 'vite.config.ts', 'package.json',
  'tsconfig.json', 'tsconfig.functions.json',
])
const marcatura = {
  format: 'flectos-staging-build-v3',
  staging: true,
  mode: 'staging',
  buildId,
  builtAt: new Date().toISOString(),
  builtAtMs: Date.now(),
  newestSourceMtimeMs: newest,
  commit,
  swBytes: sw.length,
}
writeFileSync(MARCATURA, JSON.stringify(marcatura, null, 2) + '\n')
console.log(`dist/staging-build.json scritto: buildId ${buildId}, sw ${sw.length} byte, commit ${commit.slice(0, 12)}`)
