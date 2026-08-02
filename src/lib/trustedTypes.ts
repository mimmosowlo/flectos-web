// Default Trusted Types policy. La CSP di produzione forza
// `require-trusted-types-for 'script'`: i sink TrustedScriptURL — `new Worker()`
// (crypto worker), `navigator.serviceWorker.register()` (PWA), caricamento chunk
// — richiedono un valore "trusted", non una stringa. Senza una policy 'default'
// l'app crasha alla creazione del worker (setAuth).
//
// La policy 'default' viene applicata AUTOMATICAMENTE dal browser a quei sink.
// Qui consentiamo SOLO URL same-origin (i nostri worker/SW/moduli) e lasciamo
// INTENZIONALMENTE assenti createHTML/createScript → i sink innerHTML/eval
// restano vietati (la difesa in profondità contro l'iniezione XSS è preservata).
//
// Deve girare PRIMA di qualsiasi creazione di worker/SW → importato per primo in
// main.tsx (dopo silenceConsole). No-op sui browser senza Trusted Types
// (Firefox/Safari): lì la direttiva CSP è comunque ignorata.

interface TrustedTypesLike {
  createPolicy: (name: string, rules: { createScriptURL?: (input: string) => string }) => unknown
}

const tt = (globalThis as unknown as { trustedTypes?: TrustedTypesLike }).trustedTypes

if (tt && typeof tt.createPolicy === 'function') {
  try {
    tt.createPolicy('default', {
      createScriptURL: (input: string): string => {
        // Consentito solo se same-origin (worker crypto, service worker, chunk).
        const u = new URL(input, location.origin)
        if (u.origin === location.origin) return input
        throw new TypeError(`TrustedScriptURL cross-origin bloccato: ${input}`)
      },
    })
  } catch {
    // La policy 'default' è già registrata (es. doppio import in HMR): ignora.
  }
}
