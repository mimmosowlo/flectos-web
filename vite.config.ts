import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite'
import { configDefaults } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { generaSitemap } from './functions/lib/sitemap.ts'
import { bloccoDeploy } from './src/lib/legal/titolare.ts'
import { newestSourceMtimeMs } from './scripts/lib/source-mtime.mjs'

// Imprime nella build un `buildId` univoco (meta tag nell'HTML).
//
// Qui NON si scrive la marcatura: `writeBundle`/`closeBundle` possono girare
// prima della fase finale della PWA (o anche in errore), lasciando una
// marcatura "fresca" su un bundle incompleto. La marcatura la scrive
// `scripts/build-staging.mjs` solo dopo che `build()` è ritornato, cioè a
// catena intera conclusa, dopo aver verificato gli artefatti.
function imprimeBuildId(buildId: string): Plugin {
  return {
    name: 'flectos:build-id',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '</head>',
        `  <meta name="flectos-build-id" content="${buildId}" />\n</head>`,
      )
    },
  }
}

// Dev-only: in `vite` (serve) il plugin React inietta script INLINE nell'HTML
// (preamble Fast Refresh + client HMR). Il meta CSP di index.html ha
// `script-src 'self'` senza 'unsafe-inline', quindi il browser blocca quegli
// script → $RefreshReg$ non viene definito → "can't detect preamble" → pagina
// bianca. Qui rilassiamo SOLO la CSP del meta tag, e SOLO col dev server
// (apply:'serve'): la build di produzione non passa da transformIndexHtml e
// resta con la CSP stretta. Niente impatto sulla sicurezza in prod.
function relaxCspForDev(): Plugin {
  return {
    name: 'flectos:relax-csp-dev',
    apply: 'serve',
    transformIndexHtml(html) {
      return html
        .replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")
        .replace("connect-src 'self' wss: https:", "connect-src 'self' ws: wss: https:")
    },
  }
}

/**
 * La data dell'ultimo commit, `YYYY-MM-DD`, per il `lastmod` della sitemap.
 *
 * Il commit e non `Date.now()`: `lastmod` dichiara quando è cambiato il
 * CONTENUTO, e una build ripetuta a parità di codice non lo cambia. Con la data
 * di build ogni deploy — anche un rollback, anche una rebuild a vuoto —
 * direbbe a Google «ripassa, è cambiato tutto», e dopo qualche bugia la
 * dichiarazione smette di essere creduta.
 *
 * `%cs` è la data del committer già nella forma breve che la specifica sitemap
 * vuole, quindi non c'è nessuna conversione di fuso da sbagliare.
 *
 * Senza git (tarball, sandbox) si ripiega su oggi: è impreciso ma è la
 * risposta meno sbagliata disponibile, e in quel caso sta comunque generando
 * una build che non viene da un commit.
 */
function dataUltimoCommit(): string {
  try {
    return execFileSync('git', ['log', '-1', '--format=%cs'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return new Date().toISOString().slice(0, 10)
  }
}

/**
 * Scrive `sitemap.xml` nella build, invece di copiarlo da `public/`.
 *
 * `generateBundle` e non una scrittura con `fs`: così il file passa dalla
 * pipeline di Rollup come ogni altro asset, e Vite lo tratta come suo (lo
 * conta nell'output, lo rimuove con `emptyOutDir`).
 *
 * `apply: 'build'` perché in `vite dev` non esiste un `dist` da scrivere: la
 * sitemap serve a un crawler, e un crawler non passa dal server di sviluppo.
 * La build del service worker (vite-plugin-pwa, `injectManifest`) ha i suoi
 * plugin e non esegue questo, quindi non c'è nessuna seconda scrittura.
 */
function generateSitemap(): Plugin {
  return {
    name: 'flectos:sitemap',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'sitemap.xml',
        source: generaSitemap(dataUltimoCommit()),
      })
    },
  }
}

/**
 * Adatta le opzioni di output della build del service worker all'API corrente di
 * Rolldown.
 *
 * Il warning è questo, una volta per build:
 *
 *   WARN  inlineDynamicImports option is deprecated, please use
 *         `codeSplitting: false` instead.
 *
 * Non è una svista nostra: `vite-plugin-pwa` 1.3.0 — l'ultima — scrive
 * `inlineDynamicImports: true` sull'output della build del SW, e quel ramo del
 * plugin SOSTITUISCE l'oggetto `output` invece di fondarlo, quindi un
 * `output.codeSplitting` messo da noi in `build.rollupOptions` verrebbe
 * scartato. E non si arriva nemmeno da lì: la build del SW gira con
 * `configFile: false` e `plugins: buildPlugins.vite`, cioè in una config che con
 * il progetto non condivide niente. Verificato: un plugin dichiarato nei
 * `plugins` normali non riceve nessun `configResolved` per quella build.
 *
 * L'aggancio previsto esiste però, ed è `buildPlugins.vite` del plugin PWA —
 * l'opzione documentata «per aggiungere plugin alla build del service worker».
 * Qui sotto è registrato lì, non fra i plugin dell'app.
 *
 * La sostituzione è quella che indica la deprecazione stessa: `codeSplitting:
 * false` fa esattamente ciò che faceva `inlineDynamicImports: true` — un file
 * solo, gli import dinamici inline. L'output non cambia: `dist/sw.js` resta byte
 * per byte lo stesso (verificato con sha256, precache a 45 voci), e se
 * `inlineDynamicImports` non c'è — cioè quando vite-plugin-pwa si sarà
 * aggiornato — questo plugin non tocca niente.
 */
function swCodeSplittingCompat(): Plugin {
  return {
    name: 'flectos:sw-codesplitting',
    config(config) {
      const out = config.build?.rollupOptions?.output
      if (!out || Array.isArray(out)) return
      if (out.inlineDynamicImports === undefined) return
      delete out.inlineDynamicImports
      out.codeSplitting = false
    },
  }
}

/**
 * Ferma la build di PRODUZIONE finché il titolare del trattamento non è
 * dichiarato.
 *
 * `buildStart` e non `closeBundle`: fallire all'inizio costa due secondi,
 * fallire alla fine costa l'intera build e sembra un guasto invece di un
 * cancello.
 *
 * Il criterio e il messaggio stanno in `src/lib/legal/titolare.ts`, che è il
 * file da modificare per sbloccare: qui c'è solo l'aggancio, così il test può
 * provare la regola senza far girare Vite.
 */
function bloccaSenzaTitolare(): Plugin {
  return {
    name: 'flectos:titolare',
    apply: 'build',
    buildStart() {
      const messaggio = bloccoDeploy(process.env)
      if (messaggio !== null) this.error(messaggio)
    },
  }
}

export default defineConfig(({ mode }) => ({
  // SEC-10: la soppressione di console.debug/log avviene runtime nel main.tsx
  // (monkey-patch in import.meta.env.PROD). Vite 8/oxc al momento non offre
  // un equivalente affidabile di esbuild.pure / oxc.drop per console.*.
  server: {
    headers: {
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Opener-Policy': 'same-origin',
      // In produzione questi header vanno replicati a livello server (nginx/Caddy/Cloudflare).
      // img-src: https: per avatar NIP-01 e media NIP-96; data:/blob: per QR e preview locali.
      // media-src: https: per audio/video NIP-96; blob: per la VoiceRecorder.
      // connect-src: wss: per i relay Nostr; https: per NIP-05 e NIP-96 upload.
      // worker-src blob: richiesto da Workbox per registrare il service worker da bundle Vite.
      // NB: dev server only. script-src include 'unsafe-inline' e connect-src
      // include ws: SOLTANTO perché Vite in dev usa script inline + WebSocket HMR.
      // In produzione la CSP (Cloudflare/nginx + meta tag) resta stretta: 'self'.
      'Content-Security-Policy': [
        "default-src 'self'",
        "connect-src 'self' ws: wss: https:",
        "img-src 'self' data: blob: https:",
        "media-src 'self' https: blob:",
        "script-src 'self' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline'",
        "font-src 'self'",
        "worker-src 'self' blob:",
        "manifest-src 'self'",
        "frame-src 'self' blob:", // anteprima PDF (iframe da object URL)
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ].join('; '),
    },
  },
  plugins: [
    relaxCspForDev(),
    bloccaSenzaTitolare(),
    generateSitemap(),
    // Solo in `--mode staging`: scrive dist/staging-build.json a build conclusa.
    ...(mode === 'staging' ? [imprimeBuildId(`${Date.now()}-${Math.random().toString(36).slice(2, 10)}`)] : []),
    react(),
    VitePWA({
      // 'prompt' (non 'autoUpdate', #15): a un nuovo deploy il SW resta in
      // waiting e la pagina mostra un avviso "Nuova versione · Ricarica" invece
      // di ricaricare di nascosto perdendo il contesto di una conversazione.
      // L'attivazione parte da updateSW(true) → messaggio SKIP_WAITING al SW.
      registerType: 'prompt',
      // Usiamo public/manifest.json statico, più controllo, zero duplicazione
      manifest: false,
      // injectManifest: il SW è scritto da noi in src/sw.ts e ha controllo totale
      // del lifecycle (skipWaiting, clientsClaim, routing). generateSW forzava
      // clientsClaim anche con clientsClaim:false, causando race condition su iOS 18
      // (nuovo SW prendeva controllo delle pagine vecchie prima del reload → asset
      // vecchi non in cache → server serviva HTML come JS → SyntaxError: Unexpected EOF).
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      injectManifest: {
        // Il SW si costruisce in una config a parte, che non vede né questa
        // config né i plugin del progetto: `buildPlugins` è l'unico aggancio, e
        // sta QUI dentro, non al livello di sopra (`injectManifest:
        // Partial<CustomInjectManifestOptions>`).
        buildPlugins: {
          vite: [swCodeSplittingCompat()],
        },
        // Stessa lista di generateSW: pre-cача shell + tutti gli asset statici
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        // `og-cover.png` fuori dal precache: è l'anteprima del link condiviso, la
        // leggono WhatsApp, Telegram e i crawler dall'esterno. L'app non la mostra
        // mai, quindi nel precache era 82 KiB scaricati da ogni installazione e
        // mai usati. Misurato il 16/09/2026: 2046,29 KiB con la vecchia cover,
        // 2164,41 KiB con quella nuova (1200×630, 200 KiB) senza questa riga,
        // 1962 KiB con essa. Toglierla non rompe nulla offline: nessun percorso
        // dell'app la richiede, e resta raggiungibile via rete quando serve.
        globIgnores: [
          'og-cover.png',
          // Le illustrazioni 3D della landing pubblica non vengono usate dalla
          // Web App installata: tenerle fuori dal precache evita di appesantire
          // il download offline di chi usa la chat.
          'landing/**',
          // Il gruppo `-resto` (cirillico, greco, vietnamita…) NON entra nel
          // precache: si scarica su richiesta quando un messaggio lo richiede e
          // resta nella cache HTTP (immutable). Costo: se un messaggio in quelle
          // scritture viene RILETTO offline, cade sul font di sistema. In cambio il
          // precache non porta 329 KiB di font che l'interfaccia non usa.
          '**/Inter-*-resto.*.woff2',
        ],
        // Quali file NON vanno cache-bustati: hanno già l'hash del contenuto nel
        // nome, quindi chiedergli `?__WB_REVISION__=…` vuol dire scavalcare la
        // cache HTTP e riscaricarli subito dopo che la pagina li ha presi.
        //
        // Il default di vite-plugin-pwa è `/^assets\//` — il suo stesso assunto è
        // che gli asset di Vite abbiano l'hash nel nome. Questa opzione SOSTITUISCE
        // quel default invece di integrarlo: la prima versione di questa riga
        // indicava solo i font, e gli asset hanno ripreso una revisione, cioè il
        // service worker ha ripreso a riscaricare tutti i chunk a ogni prima
        // visita (22 voci, ~1,6 MiB raw). Il default è quindi RIPORTATO qui
        // dentro, e solo esteso ai font.
        //
        // Se il pattern non combacia l'errore è SILENZIOSO: nessun avviso, solo un
        // download doppio. Va verificato con psi-flectos/verify-sw-cache.js, che
        // pretende ZERO revisioni su ogni voce con l'hash nel nome E una revisione
        // su ogni voce senza hash (altrimenti un file che cambia resta stantio).
        dontCacheBustURLsMatching: /(^assets\/)|(\.[0-9a-f]{8}\.woff2$)/,
        // Non chiamiamo cleanupOutdatedCaches nel SW: le cache delle versioni precedenti
        // sopravvivono deliberatamente. Il route /assets/ le interroga con caches.match()
        // per servire chunk vecchi a pagine vecchie appena reclamate da clientsClaim().
      },
      // Icons/favicon are already matched by globPatterns. The static manifest
      // is JSON, so enumerate it here once for offline access as well.
      includeAssets: ['manifest.json'],
      // devOptions DISABILITATO: abilitare solo per test dev locali.
      devOptions: {
        enabled: false,
      },
    }),
  ],
  build: {
    target: ['es2020', 'safari14'],
    rollupOptions: {
      onwarn(warning) {
        // Guardrail: qualsiasi warning reale del bundler (import dinamici inefficaci,
        // dipendenze circolari, export mancanti) ferma subito la build invece di
        // accumularsi silenziosamente nei log CI. Escludiamo solo PLUGIN_TIMINGS,
        // avviso diagnostico non deterministico di Rolldown/Vite 8 che scatta sui
        // container condivisi di Cloudflare Pages sotto carico CPU.
        if (warning.code === 'PLUGIN_TIMINGS') return
        throw new Error(`[vite build warning] ${warning.code ?? 'WARN'}: ${warning.message}`)
      },
      output: {
        // Rolldown (Vite 8) richiede manualChunks come funzione, non oggetto.
        manualChunks: (id: string) => {
          if (!id.includes('node_modules')) return
          // QUI NON C'E' UN GRUPPO PER IL MARKDOWN, ed e' voluto.
          //
          // C'era, con una lista larghissima di pattern (react-markdown,
          // remark-*, rehype-*, unified, micromark, mdast-*, hast-*, vfile,
          // unist-*, property-information, *-tokens, character-entities). Un
          // gruppo manuale cattura la CLOSURE delle proprie dipendenze, e
          // react-markdown dipende da react: React core finiva dentro il chunk
          // del markdown. Da li' l'entry lo importava — non per il markdown, ma
          // per React — quindi la landing scaricava 157 KiB di parser markdown
          // (46,6 KiB gzip) che non usa.
          //
          // Non e' l'ordine dei check a contare: scambiare i due rami non sposta
          // React e non cambia nemmeno l'hash dei chunk (provato). E' l'esistenza
          // del gruppo. Senza, Rolldown mette React core in vendor-react e il
          // codice markdown nel chunk dinamico di MarkdownMessage, raggiungibile
          // solo da ChatLayout.
          if (id.includes('/react-dom/') || id.includes('/react-router') ||
              id.includes('/react/') || id.includes('/scheduler/'))
            return 'vendor-react'
          if (id.includes('/nostr-tools/') || id.includes('/@noble/'))
            return 'vendor-nostr'
          if (id.includes('/dexie'))
            return 'vendor-db'
          if (id.includes('/date-fns/') || id.includes('/zustand/'))
            return 'vendor-utils'
          // qrcode NON va in vendor-utils: viene importato dinamicamente
          // (LoginScreen nostrconnect, IdentityPanel) e così ottiene un suo
          // chunk lazy, fuori dal bundle iniziale (#12). vendor-utils invece
          // è eager perché contiene zustand, usato all'avvio.
        },
      },
    },
  },
  test: {
    // `ops/staging/deploy-staging/` contiene link simbolici a `functions/` e
    // `shared/` per il deploy Pages. Vitest li segue e scopre gli stessi test
    // due volte (236 percorsi su 179 file). Si escludono SOLO le copie sotto
    // ops/: i test originali in src/ e functions/ restano tutti scoperti.
    exclude: [...configDefaults.exclude, '**/ops/staging/**'],
  },
  define: {
    // Flag di compilazione (non un file .env, che sarebbe ignorato da Git):
    // `npm run build:staging` passa `--mode staging` e questo diventa true.
    // In build di produzione e nei test vale false.
    __FLECTOS_STAGING__: JSON.stringify(mode === 'staging'),
    global: 'globalThis', // richiesto da alcune dipendenze crypto
  },
}))
