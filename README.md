# Flectos

> Private, encrypted messaging — built on Nostr.  
> Messaggistica privata e cifrata — costruita su Nostr.

[![Status](https://img.shields.io/badge/status-beta-orange)](https://flectos.com)
[![Web app](https://img.shields.io/badge/web-flectos.com-brightgreen)](https://flectos.com)
[![License](https://img.shields.io/badge/license-MIT-lightgrey)](LICENSE)

---

Flectos is an open-source messaging client that gives you full ownership of
your conversations. No central server to trust. No account to create. Just
your cryptographic keys, your messages, and the relays you choose.

Flectos è un client di messaggistica open-source che ti restituisce il
controllo completo sulle tue conversazioni. Nessun server da cui dipendere,
nessun account da registrare. Solo le tue chiavi crittografiche, i tuoi
messaggi e i relay che scegli tu.

---

## Features / Funzionalità

**End-to-end encrypted DMs**  
Private messages are sealed with NIP-17 — only you and the recipient can
read them. Not even the relay operators can.

**Cryptographic identity**  
Your identity is a key pair. No email, no password, no company in between.
Bring your existing Nostr keys or generate new ones in seconds.

**Decentralized by design**  
Built on [Nostr](https://nostr.com). No single point of failure, no central
authority that can shut you out.

**Open source & auditable**  
Every line of code is public. Trust the math, not the company.

---

## Try it / Prova subito

**Web:** [flectos.com](https://flectos.com)  
**Android:** coming soon

---

## Getting started / Come iniziare

**English**

1. Open [flectos.com](https://flectos.com) or self-host it (see below).
2. Generate a new key pair — or import your existing Nostr keys (`nsec...`).
3. Pick your relays (the defaults work out of the box).
4. Start messaging.

**Italiano**

1. Apri [flectos.com](https://flectos.com) oppure fai il self-hosting (vedi
   sotto).
2. Genera una nuova coppia di chiavi — o importa le chiavi Nostr che hai già
   (`nsec...`).
3. Scegli i tuoi relay (i default funzionano subito).
4. Inizia a scrivere.

---

## Self-hosting

```bash
git clone https://github.com/mimmosowlo/flectos-web.git
cd flectos-web
npm install
npm run dev        # development server at http://localhost:5173
npm run build      # production build → dist/
```

The output in `dist/` is a static site — serve it with any web server
(Nginx, Caddy, GitHub Pages, Vercel, etc.).

---

## Protocol / Protocollo

Flectos implements the following Nostr Improvement Proposals:

| NIP    | Purpose                                              |
|--------|------------------------------------------------------|
| NIP-01 | Base protocol, profiles, event kinds                 |
| NIP-17 | Sealed-sender private direct messages                |
| NIP-17 | kind:15 — end-to-end encrypted file messages (media) |
| NIP-05 | DNS-based identity verification                      |

---

## Built with

- [React 18](https://react.dev) + [TypeScript](https://www.typescriptlang.org)
- [Vite](https://vitejs.dev) + [Tailwind CSS](https://tailwindcss.com)
- [nostr-tools](https://github.com/nbd-wtf/nostr-tools)
- [Zustand](https://zustand-demo.pmnd.rs) (state management)
- [Dexie](https://dexie.org) (local IndexedDB storage)

---

## Contributing / Contribuire

All contributions are welcome — bug reports, feature suggestions,
translations, and code.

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
