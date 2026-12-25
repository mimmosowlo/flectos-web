# Flectos

> Encrypted messaging, voice & video calls, and encrypted Drive — built on Nostr.  
> Messaggistica cifrata, chiamate vocali e video e Drive cifrato — costruiti su Nostr.

[![Status](https://img.shields.io/badge/status-beta-orange)](https://flectos.com)
[![Web app](https://img.shields.io/badge/web-flectos.com-brightgreen)](https://flectos.com)
[![License](https://img.shields.io/badge/license-MIT-lightgrey)](LICENSE)

---

Flectos is an open-source communication client (Web/PWA, Desktop for Linux,
Windows & macOS, and native Android app) that gives you full ownership of your
keys, conversations, calls, and files. No central server to trust. No account
to register. Just your cryptographic keys and the relays you choose.

Flectos è un client di comunicazione open-source (Web/PWA, Desktop per Linux,
Windows e macOS, e app Android nativa) che ti restituisce il controllo completo
su chiavi, conversazioni, chiamate e file. Nessun server centrale da cui
dipendere, nessun account da registrare. Solo le tue chiavi crittografiche e i
relay che scegli tu.

---

## Features / Funzionalità

**English**

- **End-to-end encrypted messaging (DMs & groups)**  
  One-to-one chats and encrypted groups (small and large, with key rotation and
  explicit consent for group invites) sealed with NIP-17 / NIP-59 / NIP-44.
  Includes replies, emoji reactions (`kind:7`), best-effort delete for everyone
  (`kind:5`), disappearing messages (NIP-40), pinned messages, forwarding,
  multi-select, encrypted drafts, voice notes, encrypted attachments (`kind:15`),
  location sharing, media gallery, Markdown rendering, global and in-chat
  search, Saved Messages (self-DM), Message Requests for unknown senders,
  pin/mute/archive/mark-unread, and safety number verification.
- **Voice & video calls**  
  One-to-one WebRTC calls with NIP-AC signaling (draft spec, `kind:21059`) and
  optional TURN relay routing (via entitlement or custom TURN server) so your
  IP address does not have to be exposed. Includes a dedicated **Calls** tab
  (All / Missed filter, search, quick voice/video callback, New call modal),
  full integration in the Chat list (sorted by latest message or call, call
  preview, missed-call unread badge), cross-device call history sync via
  self-encrypted NIP-78 (`kind:30078`, `d="flectos/calls"`), and encrypted
  offline missed-call traces (`kind:25056` inside `kind:1059`).
- **Encrypted Drive & file sharing**  
  Client-side AES-GCM encrypted file storage on Blossom / NIP-96 servers, with
  folders, previews, automatic indexing of chat attachments, and shareable
  links that keep the decryption key in the URL fragment (never sent to the
  server).
- **Cryptographic identity, Passkeys & multi-account**  
  Generate new Nostr keys or import an existing `nsec`, sign in with
  **Passkeys** (WebAuthn PRF, interoperable with Android), or connect external
  signers via **NIP-07** (browser extensions) and **NIP-46** (Nostr Connect).
  Supports multi-account with isolated local databases per identity, NIP-05
  verification and registration, QR code sharing/scanning, and opt-in encrypted
  sync of contacts, nicknames, and block lists (NIP-51).
- **Cross-device encrypted backup & notifications**  
  Encrypted Backup v2 (messages, groups, keys, and call history) stored on
  Blossom with guided restore. Installable PWA with Web Push notifications,
  optional dedicated inbox relay, Share Target integration, Quick Switcher
  (`Ctrl/Cmd+K`), Light / Dark / AMOLED themes, and English / Italian UI.
- **Encrypted local storage**  
  Local history is stored in IndexedDB (Dexie) partitioned per identity, with
  optional/configured AES-GCM at-rest encryption. At-rest encryption protects
  stored data when idle — not a compromised browser or an unlocked session.
- **Decentralized & open source**  
  Built on [Nostr](https://nostr.com). Every line of code is public and
  auditable.

**Italiano**

- **Messaggistica cifrata end-to-end (DM e gruppi)**  
  Chat 1:1 e gruppi cifrati (piccoli e grandi, con rotazione delle chiavi e
  consenso esplicito agli inviti) sigillati con NIP-17 / NIP-59 / NIP-44.
  Include risposte, reazioni emoji (`kind:7`), elimina per tutti best-effort
  (`kind:5`), messaggi effimeri a scadenza (NIP-40), messaggi fissati, inoltro,
  selezione multipla, bozze cifrate, note vocali, allegati cifrati (`kind:15`),
  condivisione della posizione, galleria media, Markdown, ricerca globale e in
  chat, Messaggi salvati (self-DM), Richieste di messaggio per sconosciuti,
  fissa/silenzia/archivia/segna come non letto e verifica del safety number.
- **Chiamate vocali e video**  
  Chiamate 1:1 WebRTC con segnalazione NIP-AC (spec in draft, `kind:21059`) e
  routing TURN opzionale (entitlement o server TURN personalizzato) per evitare
  di esporre l’indirizzo IP. Include una sezione dedicata **Chiamate** (filtro
  Tutte / Perse, ricerca, richiama rapido voce/video, modale Nuova chiamata),
  integrazione nella lista Chat (ordinamento per ultimo messaggio o chiamata,
  anteprima chiamata, badge chiamate perse), sincronizzazione dello storico
  cross-device via NIP-78 auto-cifrato (`kind:30078`, `d="flectos/calls"`) e
  traccia cifrata per le chiamate perse offline (`kind:25056` in `kind:1059`).
- **Drive cifrato e condivisione file**  
  Archiviazione cifrata lato client (AES-GCM) su server Blossom / NIP-96, con
  cartelle, anteprime, indicizzazione degli allegati delle chat e link di
  condivisione con la chiave di decifratura nel frammento dell’URL (mai inviata
  al server).
- **Identità crittografica, Passkey e multi-account**  
  Genera nuove chiavi Nostr o importa una `nsec` esistente, accedi con
  **Passkey** (WebAuthn PRF, interoperabile con Android) oppure collega signer
  esterni **NIP-07** (estensioni browser) e **NIP-46** (Nostr Connect).
  Supporta il multi-account con database locali partizionati per identità,
  verifica e registrazione NIP-05, condivisione e scansione QR, e
  sincronizzazione opt-in cifrata di rubrica, soprannomi e lista blocchi
  (NIP-51).
- **Backup cifrato cross-device e notifiche**  
  Backup v2 cifrato (messaggi, gruppi, chiavi e storico chiamate) su Blossom
  con ripristino guidato. PWA installabile con notifiche Web Push, relay inbox
  dedicata opzionale, Share Target, Quick Switcher (`Ctrl/Cmd+K`), temi
  Chiaro / Scuro / AMOLED e interfaccia in italiano e inglese.
- **Archiviazione locale cifrata**  
  Lo storico locale è salvato in IndexedDB (Dexie) partizionato per identità,
  con cifratura AES-GCM at-rest. La cifratura at-rest protegge i dati a riposo,
  non un browser compromesso o una sessione sbloccata.
- **Decentralizzato e open source**  
  Costruito su [Nostr](https://nostr.com). Ogni riga di codice è pubblica e
  verificabile.

---

## Try it / Prova subito

**Web:** [flectos.com](https://flectos.com)  
**Desktop:** [flectos-desktop](https://github.com/mimmosowlo/flectos-desktop) ([GitHub Releases](https://github.com/mimmosowlo/flectos-desktop/releases/latest) — Linux `AppImage`, Windows `.exe`, macOS Apple Silicon & Intel `.dmg`)  
**Android:** [flectos-android](https://github.com/mimmosowlo/flectos-android) (Obtainium / GitHub Releases, Android 8.0+ `arm64-v8a`)

---

## Getting started / Come iniziare

**English**

1. Open [flectos.com](https://flectos.com) or self-host it (see below).
2. Generate a new key pair, import your existing `nsec`, sign in with a
   Passkey, or connect a NIP-07 / NIP-46 signer.
3. Pick your relays (the defaults work out of the box).
4. Start chatting, making calls, and storing encrypted files in Drive.

**Italiano**

1. Apri [flectos.com](https://flectos.com) oppure fai il self-hosting (vedi
   sotto).
2. Genera una nuova coppia di chiavi, importa la tua `nsec`, accedi con una
   Passkey oppure collega un signer NIP-07 / NIP-46.
3. Scegli i tuoi relay (i default funzionano subito).
4. Inizia a scrivere, chiamare e archiviare file cifrati nel Drive.

---

## Self-hosting

```bash
git clone https://github.com/mimmosowlo/flectos-web.git
cd flectos-web
npm install
npm run dev        # development server at http://localhost:5173
npm run build      # production build → dist/
npm test           # run unit and guardrail test suite
```

The output in `dist/` is a static PWA that can be served with any web server
(Nginx, Caddy, Cloudflare Pages, GitHub Pages, Vercel, etc.). Optional backend
services (dedicated inbox relay, Web Push, NIP-05 service, managed Blossom
storage, and TURN entitlements) live under `functions/` (Cloudflare Pages /
Workers) and are not required to use the pure client against standard Nostr
relays.

---

## Protocol / Protocollo

Flectos implements the following Nostr Improvement Proposals and companion specs:

| Spec / NIP | Purpose |
|------------|---------|
| NIP-01 | Base protocol, profiles, event kinds |
| NIP-05 | DNS-based identity verification and registration |
| NIP-07 | Browser extension signers |
| NIP-09 | Best-effort delete for everyone (`kind:5` rumor) |
| NIP-17 / NIP-59 / NIP-44 | Sealed-sender DMs (`kind:14`), encrypted attachments (`kind:15`), and offline missed-call traces (`kind:25056` inside `kind:1059`) |
| NIP-19 | `npub` / `nsec` / bech32 entity encoding |
| NIP-25 | Emoji reactions (`kind:7` rumor) |
| NIP-40 | Message expiration / disappearing messages (outer `expiration` tag) |
| NIP-42 | Relay authentication (`AUTH`) |
| NIP-46 | Remote signing (Nostr Connect) |
| NIP-51 | Opt-in encrypted sync for contacts, nicknames, and mute/block lists |
| NIP-65 / `kind:10050` | Relay discovery and DM inbox relay lists |
| NIP-78 | Self-encrypted app data (`kind:30078`, including `flectos/calls` history sync and backup pointer) |
| NIP-96 / NIP-98 & Blossom (BUD-01/02) | Authenticated encrypted file uploads and Drive storage |
| NIP-AC (draft) | P2P WebRTC voice and video call signaling (`kind:21059`) |

Interoperability details and wire formats shared with Android are documented in
[`docs/wire-format.md`](docs/wire-format.md) and
[`docs/nip-ac-pin.md`](docs/nip-ac-pin.md).

---

## Built with

- [React 18](https://react.dev) + [TypeScript](https://www.typescriptlang.org)
- [Vite 8](https://vitejs.dev) + [vite-plugin-pwa](https://vite-pwa-org.netlify.app/) + [Tailwind CSS](https://tailwindcss.com)
- [nostr-tools](https://github.com/nbd-wtf/nostr-tools) + [`@noble/curves`](https://github.com/paulmillr/noble-curves) / [`@noble/hashes`](https://github.com/paulmillr/noble-hashes)
- [Zustand](https://zustand-demo.pmnd.rs) (state management)
- [Dexie](https://dexie.org) (partitioned IndexedDB storage)
- WebRTC (voice & video calls)
- [Vitest](https://vitest.dev) + [Playwright](https://playwright.dev) (unit, guardrail, and E2E tests)

---

## What this does NOT protect / Cosa NON protegge

Encryption is specific: it protects some things and not others. These are the
limits, stated the same way in both languages.

- **Metadata.** Relays see that an event was published, when, and how big it
  is, and the optional inbox relay learns which pubkey is being fetched (the
  pubkey is in the URL path). Flectos does not hide the social graph: default
  discovery relays are used, and hiding your network address during calls
  requires a TURN server/entitlement.
- **A compromised browser or unlocked session.** At-rest encryption protects
  stored data when idle, not the running app: malware, a malicious browser
  extension, or anyone using an unlocked device can read what the app reads.
- **Decrypted media in memory and session cache.** Files and images you open or
  preview (chat media, Drive previews) are decrypted in the browser to be
  displayed.
- **Notification previews.** Push and local notification titles may show the
  resolved sender name on the lock screen unless notifications are restricted
  in your browser or OS settings.

**Italiano**

La cifratura è specifica: protegge alcune cose e non altre. Questi sono i
limiti, negli stessi termini.

- **Metadati.** I relay vedono che un evento è stato pubblicato, quando e
  quanto è grande, e il relay inbox opzionale apprende quale pubkey viene
  richiesta (la pubkey sta nel percorso dell’URL). Flectos non nasconde il
  grafo sociale: vengono usati relay di discovery predefiniti e nascondere
  l’indirizzo di rete durante le chiamate richiede un server/entitlement TURN.
- **Browser compromesso o sessione sbloccata.** La cifratura at-rest protegge
  i dati archiviati a riposo, non l’app in esecuzione: malware, un’estensione
  malevola o chiunque usi il dispositivo sbloccato legge ciò che legge l’app.
- **Media decifrati in memoria e nella cache di sessione.** I file e le
  immagini che apri o vedi in anteprima (media delle chat, anteprime del Drive)
  vengono decifrati nel browser per poter essere mostrati.
- **Anteprime delle notifiche.** Il titolo delle notifiche push e locali può
  mostrare il nome risolto del mittente nella schermata di blocco, a meno che
  non limiti le notifiche dalle impostazioni del browser o del sistema.

---

## Contributing / Contribuire

All contributions are welcome — bug reports, feature suggestions, translations,
and code.

Ogni contributo è benvenuto: segnalazioni di bug, idee, traduzioni e codice.

1. Fork the repository.
2. Create a branch: `git checkout -b feature/my-feature`
3. Commit your changes and open a Pull Request.

---

## Security / Sicurezza

Found a vulnerability? Please report it privately before opening a public
issue.

Hai trovato una vulnerabilità? Segnalala in privato prima di aprire una
issue pubblica.

---

## License / Licenza

[MIT](LICENSE) — free to use, fork, and build upon.
