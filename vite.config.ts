import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig(({ command }) => ({
  // Fix SEC-10: rimuove console.* e debugger dal bundle di produzione
  // per evitare il leak di URL relay, pubkey e challenge NIP-42 nelle DevTools.
  // Vite 8: oxc sostituisce esbuild per i transform JS.
  oxc: {
    transform: {
      drop: command === 'build' ? (['console', 'debugger'] as const) : [],
    },
  },
  server: {
    headers: {
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      // In produzione questi header vanno replicati a livello server (nginx/Caddy/Cloudflare).
      // img-src: https: per avatar NIP-01 e media NIP-96; data:/blob: per QR e preview locali.
      // media-src: https: per audio/video NIP-96; blob: per la VoiceRecorder.
      // connect-src: wss: per i relay Nostr; https: per NIP-05 e NIP-96 upload.
      // worker-src blob: richiesto da Workbox per registrare il service worker da bundle Vite.
      'Content-Security-Policy': [
        "default-src 'self'",
        "connect-src 'self' wss: https:",
        "img-src 'self' data: blob: https:",
        "media-src 'self' https: blob:",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "font-src 'self'",
        "worker-src 'self' blob:",
        "manifest-src 'self'",
        "frame-ancestors 'none'",
      ].join('; '),
    },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      // Usiamo public/manifest.json statico — più controllo, zero duplicazione
      manifest: false,
      workbox: {
        // Pre-cache: shell dell'app + tutti gli asset statici
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        // SPA fallback: path ASSOLUTO con leading slash (richiesto da Workbox)
        navigateFallback: '/index.html',
        // Escludi rotte interne Vite e API
        navigateFallbackDenylist: [/^\/__.*$/, /\/api\//],
        // Pulizia cache SW vecchi al primo activate (evita SW "fantasma" post-deploy)
        cleanupOutdatedCaches: true,
        // Attiva immediatamente il nuovo SW senza aspettare reload utente
        skipWaiting: true,
        clientsClaim: true,
        // Runtime cache per risorse esterne
        runtimeCaching: [
          {
            // WebSocket relay Nostr — non cacheable, sempre network
            urlPattern: /^wss?:\/\/.*/i,
            handler: 'NetworkOnly',
          },
          {
            // Fetch profili NIP-01 via HTTP (se usati)
            urlPattern: /^https:\/\/.*\/profile/,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'nostr-profiles',
              expiration: {
                maxEntries: 200,
                maxAgeSeconds: 60 * 60 * 24, // 24h
              },
            },
          },
        ],
      },
      // Asset extra da includere nel pre-cache manifest di Workbox
      includeAssets: ['icons/*.png', 'icons/*.svg', 'favicon.ico'],
      // devOptions DISABILITATO: in produzione causa generazione SW di tipo 'module'
      // incompatibile con Chrome mobile e Safari. Abilitare solo per test dev locali.
      devOptions: {
        enabled: false,
      },
    }),
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react':    ['react', 'react-dom', 'react-router-dom'],
          'vendor-nostr':    ['nostr-tools', '@noble/curves', '@noble/hashes'],
          'vendor-db':       ['dexie', 'dexie-react-hooks'],
          'vendor-markdown': ['react-markdown', 'remark-gfm'],
          'vendor-utils':    ['date-fns', 'zustand', 'qrcode'],
        },
      },
    },
  },
  define: {
    global: 'globalThis', // richiesto da alcune dipendenze crypto
  },
}))
