export const technicalEn = {
  'tech.nav.backHome': 'Back to home',
  'tech.nav.openApp': 'Open Web App',
  'tech.nav.beta': 'Beta',
  'tech.nav.aria': 'Technical documentation navigation',
  'tech.nav.tocAria': 'Page sections',

  'tech.hero.eyebrow': 'Technical overview',
  'tech.hero.title': 'How Flectos actually works',
  'tech.hero.sub':
    'Everything on this page is verified directly in the three public repositories (flectos-web, flectos-android, and flectos-desktop). No roadmap promises, no marketing claims: architecture, protocols, limits, and known Beta trade-offs.',
  'tech.hero.statusNote':
    'All three clients (Web/PWA, Android, and Desktop) are in active Beta. Implemented features, Flectos-specific wire formats, and unmerged drafts are explicitly separated below.',

  'tech.toc.arch': 'Architecture',
  'tech.toc.protocols': 'Protocols & crypto',
  'tech.toc.clients': 'Client matrix',
  'tech.toc.limits': 'File & storage limits',
  'tech.toc.threat': 'Limits & threat model',
  'tech.toc.verify': 'Verify & source code',

  'tech.badge.implemented': 'Implemented',
  'tech.badge.flectosV1': 'Flectos wire v1',
  'tech.badge.draft': 'Draft / experimental',
  'tech.badge.pending': 'Pending',

  // Section 1: Architecture
  'tech.arch.title': '1. Architecture and operator perimeter',
  'tech.arch.sub':
    'Flectos clients are static or native local apps that talk directly to Nostr relays over wss://. No central server is required to create an identity, exchange messages, or join groups.',
  'tech.arch.col.layer': 'Layer',
  'tech.arch.col.detail': 'What runs there',
  'tech.arch.col.trust': 'What the operator sees',
  'tech.arch.row.client.name': 'Client apps (Web/PWA, Desktop, Android)',
  'tech.arch.row.client.detail':
    'Key generation, BIP-340 Schnorr signing, NIP-44 v2 / AES-256-GCM encryption, EXIF/GPS/XMP stripping, local encrypted databases, and WebRTC media pipelines run locally on your device. Desktop bundles the static web build inside app.asar via app://flectos (zero remote app code).',
  'tech.arch.row.client.trust': 'Nothing. Zero analytics, zero tracking cookies, zero third-party CDNs.',
  'tech.arch.row.relays.name': 'Public Nostr relays (user-configurable)',
  'tech.arch.row.relays.detail':
    'Clients connect to standard wss:// relays you choose. You can add, remove, or replace them with self-hosted relays in Settings.',
  'tech.arch.row.relays.trust':
    'Relay operators see event timestamps, sizes, recipient #p tags (for gift wraps), group #g tags (Type B), and connecting IP addresses — never message plaintext.',
  'tech.arch.row.optional.name': 'Optional Flectos backend services',
  'tech.arch.row.optional.detail':
    'Cloudflare Pages Functions, R2, D1, and a Durable Object Worker provide only optional add-ons: personal Inbox Relay (wss://inbox.flectos.com/<pubkey>), managed Blossom storage (/blossom), empty push wake gateways (/api/push/*), ephemeral Cloudflare Realtime TURN credentials (/api/turn/credentials), and @flectos.com NIP-05 names. Optional paid services use Bitcoin Lightning (bolt11) with NIP-98 auth and no mandatory subscription.',
  'tech.arch.row.optional.trust':
    'No decryption function exists in the backend. The operator can see operational metadata (pubkey, blob sizes/hashes, storage allowance/payment state, inbox URL pubkey, or push endpoint tokens if opted in).',
  'tech.arch.relays.title': 'Default startup relays',
  'tech.arch.relays.sub':
    'All clients start with the same four public relays (editable in Settings). Android also queries six discovery relays disclosed in the app UI (damus.io, nos.lol, relay.nostr.band, relay.primal.net, purplepag.es, nostr.mom) when NIP-65 target discovery is enabled.',
  'tech.arch.relays.selfhost':
    'Self-hosting: flectos-web builds to a static dist/ bundle servable from any static host (Nginx, Caddy, Cloudflare Pages). Optional services under functions/ and workers/inbox/ are not needed to chat over standard Nostr relays.',
  'tech.arch.diagram.aria':
    'End-to-end encrypted data flow between your device, Nostr relays, Blossom storage, and the recipient device',
  'tech.arch.diagram.senderTitle': 'Your device',
  'tech.arch.diagram.senderSub': 'NIP-44 v2 · AES-256-GCM · EXIF strip',
  'tech.arch.diagram.relaysTitle': 'Nostr relays (wss://)',
  'tech.arch.diagram.relaysSub': 'NIP-17 gift wrap · opaque events',
  'tech.arch.diagram.blossomTitle': 'Blossom storage',
  'tech.arch.diagram.blossomSub': 'Encrypted file.bin blobs',
  'tech.arch.diagram.recipientTitle': 'Recipient device',
  'tech.arch.diagram.recipientSub': 'Local decrypt · SHA-256 check',
  'tech.arch.diagram.boundary': 'Network and storage see ciphertext only',

  // Section 2: Protocols & Crypto
  'tech.proto.title': '2. Protocols, cryptography, and status',
  'tech.proto.sub':
    'Distinguishing standard Nostr NIPs, Flectos v1 interoperability formats shared across Web/Desktop and Android, and draft or beta-in-progress components.',

  'tech.proto.standard.title': 'Implemented standards',
  'tech.proto.col.spec': 'Spec / primitive',
  'tech.proto.col.status': 'Status',
  'tech.proto.col.purpose': 'Implementation details',

  'tech.proto.nip01': 'NIP-01',
  'tech.proto.nip01.desc': 'Base protocol, kind:0 profiles, event verification (Schnorr BIP-340 on secp256k1).',
  'tech.proto.nip05': 'NIP-05',
  'tech.proto.nip05.desc': 'DNS identity verification (.well-known/nostr.json) and optional @flectos.com registration/renewal.',
  'tech.proto.nip07': 'NIP-07',
  'tech.proto.nip07.desc': 'Browser extension signing on Web (no local private key required).',
  'tech.proto.nip09': 'NIP-09',
  'tech.proto.nip09.desc': 'Best-effort delete-for-everyone (kind:5 rumor inside NIP-59 wrap), author-enforced with persistent tombstones. Relays and peers cannot be forced to erase already delivered copies.',
  'tech.proto.nip17': 'NIP-17 / NIP-59 / NIP-44 v2',
  'tech.proto.nip17.desc': 'Sealed-sender 1:1 DMs and Type A groups: gift wrap (kind:1059, ephemeral key) -> signed seal (kind:13) -> unsigned rumor (kind:14 text, kind:15 file, kind:7 reaction, kind:5 delete). Legacy NIP-04 is not supported.',
  'tech.proto.nip19': 'NIP-19 / NIP-25',
  'tech.proto.nip19.desc': 'Bech32 encoding (npub, nsec, nprofile) and emoji reactions (kind:7 rumor in DMs / Type A).',
  'tech.proto.nip40': 'NIP-40',
  'tech.proto.nip40.desc': 'Disappearing messages via outer expiration tag (1h / 1d / 1w) plus client-side purge (relays are not guaranteed to honor expiration).',
  'tech.proto.nip42': 'NIP-42',
  'tech.proto.nip42.desc': 'Relay authentication (AUTH kind:22242), required to read from the personal Inbox Relay (writes accept kind:1059 for the owner from any sender).',
  'tech.proto.nip46': 'NIP-46',
  'tech.proto.nip46.desc': 'Nostr Connect remote signing (bunker:// and nostrconnect:// QR pairing, kind:24133 NIP-44 encrypted, strict response binding and HTTPS-only auth_url).',
  'tech.proto.nip51': 'NIP-51 / NIP-78',
  'tech.proto.nip51.desc': 'Opt-in NIP-44 self-encrypted sync for contacts (kind:30000), mute/block lists (kind:10000), nicknames, and app pointers (kind:30078: flectos/drive, flectos/backup, flectos/dbkey, flectos/calls, flectos-passkey-backup-v1).',
  'tech.proto.nip55': 'NIP-55 (Android)',
  'tech.proto.nip55.desc': 'Amber signer integration on Android with explicit package allowlist, pinned SHA-256 signing certificate check, and response binding.',
  'tech.proto.nip65': 'NIP-65 / kind:10050',
  'tech.proto.nip65.desc': 'Relay discovery and DM inbox relay list publishing (capped at 8 relays, merged across clients so devices do not overwrite each other).',
  'tech.proto.blossom': 'Blossom (BUD-01/02/11) & NIP-96/98',
  'tech.proto.blossom.desc': 'Content-addressed encrypted blob uploads (kind:24242 auth with BUD-11 server binding; NIP-98 kind:27235 single-use nonce for API endpoints; NIP-96 used for public avatars/group photos).',
  'tech.proto.mediaCrypto': 'AES-256-GCM + SHA-256 + Metadata strip',
  'tech.proto.mediaCrypto.desc': 'Every chat attachment and Drive chunk is encrypted client-side with a fresh random key and 12-byte nonce, uploaded as neutral file.bin (application/octet-stream), and integrity-verified by SHA-256 on download. EXIF/GPS/XMP metadata is stripped automatically (fail-closed) on JPEG, PNG, and WebP photos in chat and Drive (unless original metadata is opted in); video, audio, PDF, and HEIC metadata stripping is not yet implemented.',
  'tech.proto.passkey': 'WebAuthn PRF + HKDF-SHA-256',
  'tech.proto.passkey.desc': 'Passkey blob format v2 stores a per-blob random 32-byte HKDF salt alongside AES-256-GCM ciphertext in kind:30078 (interoperable Web <-> Android; legacy v1 auto-migrates on unlock). Desktop uses an ephemeral ECDH P-256 browser handoff with a 6-digit SAS code.',
  'tech.proto.safety': 'Safety Number & Identity alerts',
  'tech.proto.safety.desc': '80-bit hex fingerprint + 6 deterministic emojis + QR scan verification (cross-compatible Web <-> Android), plus automatic alerts when a contact changes display name, avatar, or NIP-05.',

  'tech.proto.flectos.title': 'Flectos Wire Format v1 (shared Web/Desktop and Android)',
  'tech.proto.flectos.sub': 'Documented in docs/wire-format.md so Web, Desktop, and Android interpret custom envelopes identically without adding plaintext metadata.',
  'tech.proto.groupA': 'Groups Type A (small, <= 10 members)',
  'tech.proto.groupA.desc': 'Multi-recipient NIP-17 gift wraps (one kind:1059 per member, rumor kind:14/15/7/5 with ["g", groupId]). Roster, invites, leaves, and removals travel as 1:1 NIP-17 control payloads with explicit consent for unknown senders.',
  'tech.proto.groupB': 'Groups Type B (large, > 10 members)',
  'tech.proto.groupB.desc': 'Signed kind:1060 events encrypted directly with a shared 32-byte symmetric group key via NIP-44 (["g", groupId], ["v", keyVersion], optional NIP-40 expiration). Keys rotate automatically when a member is removed. Addressable metadata (kind:39100) and member roster (kind:39101) are encrypted with the group key, admin-restricted, and anti-rollback checked.',
  'tech.proto.ctrl': 'Control & file envelopes (__flectosCtrl / __flectosFile)',
  'tech.proto.ctrl.desc': 'Encrypted JSON inside kind:14 (DM / Type A) or kind:1060 (Type B) carries pin/unpin (LWW with unpin tombstones, max 10 active pins), Type B reactions/delete, and encrypted attachment names (sanitized against path traversal, BiDi/RTLO, and reserved names).',
  'tech.proto.callsSync': 'Call history sync & missed-call traces',
  'tech.proto.callsSync.desc': 'Self-encrypted NIP-78 (kind:30078, d="flectos/calls", capped at 200 records / 58,000 UTF-8 bytes, deterministic merge + cleared tombstones) plus single-copy offline missed-call trace (kind:25056 rumor inside kind:1059).',

  'tech.proto.draft.title': 'Draft, experimental, and pending items',
  'tech.proto.nipac': 'NIP-AC (WebRTC call signaling)',
  'tech.proto.nipac.desc': 'Implements unmerged PR nostr-protocol/nips#2301 pinned at head SHA 31c7a410dc4bfea12e127b1065e3dcd1ad150d58 (kind:25050-25055 inside ephemeral kind:21059 without a seal layer). No PeerConnection is created before Accept (prevents IP leak on ringing). Audio interop is verified Web <-> Amethyst; video and Android third-party interop have not yet been tested.',
  'tech.proto.desktopSign': 'Desktop code signing & notarization',
  'tech.proto.desktopSign.desc': 'CI hooks for Windows code signing and macOS signing/notarization are wired in .github/workflows/release.yml and scripts/notarize.cjs, but signing secrets are not yet configured. Current Beta installers trigger SmartScreen / Gatekeeper warnings.',
  'tech.proto.fdroid': 'F-Droid & Google Play Store',
  'tech.proto.fdroid.desc': 'Android is currently distributed through /beta (signed direct APK or our live personal F-Droid repository at https://flectos.com/fdroid/repo serving the foss build with a signed index-v2) and GitHub Releases / Obtainium. Still pending: official F-Droid submission (recipe draft in docs/fdroid/com.flectos.app.yml awaiting public screenshots, reproducible build run, and reviewer approval for prebuilt native AARs webrtc-sdk and sqlcipher-android) and Google Play Store (a play flavor exists, with no release workflow or AAB build configured yet).',

  // Section 3: Client Matrix
  'tech.clients.title': '3. Client comparison matrix',
  'tech.clients.sub': 'Real technical differences verified across flectos-web, flectos-desktop, and flectos-android.',
  'tech.clients.col.area': 'Area',
  'tech.clients.col.web': 'Web / PWA',
  'tech.clients.col.desktop': 'Desktop (Electron)',
  'tech.clients.col.android': 'Android (native)',

  'tech.clients.stack.label': 'Stack & runtime',
  'tech.clients.stack.web': 'React 18, TypeScript, Vite 8, Tailwind CSS, Zustand, Dexie 4, nostr-tools 2.26.1, @noble/*, WebRTC. Installable PWA (vite-plugin-pwa injectManifest).',
  'tech.clients.stack.desktop': 'Electron 45 wrapping the exact static flectos-web build inside app.asar via app://flectos (zero remote app code). Targets: Linux AppImage (x86_64), Windows NSIS .exe (x64), macOS .dmg (arm64, x64).',
  'tech.clients.stack.android': 'Kotlin 2.4, Jetpack Compose, Material 3 (fixed brand colors, dynamic color off), Hilt, Room 2.8 (schema v26), Bouncy Castle 1.87 (in-house Nostr/NIP-44/Schnorr), OkHttp 5.5, webrtc-sdk M150 (arm64-v8a only, minSdk 26 / targetSdk 36).',

  'tech.clients.storage.label': 'At-rest storage & lock',
  'tech.clients.storage.web': 'IndexedDB (Dexie) partitioned per identity with AES-GCM-256 at-rest encryption; private key isolated in a dedicated Web Worker (never stored raw in JS state after passkey unlock).',
  'tech.clients.storage.desktop': 'Same encrypted IndexedDB inside Electron userData plus OS safeStorage vault (macOS Keychain, Windows DPAPI, Linux libsecret/KWallet; refuses insecure Linux basic_text fallback) and optional scrypt PIN + idle auto-lock (5/15/30 min, exponential backoff). No native Touch ID / Windows Hello.',
  'tech.clients.storage.android': 'Per-account isolated SQLCipher 4.22 encrypted SQLite DBs. Passphrase wrapped by Android Keystore AES-256-GCM; optional Biometric Lock swaps to AUTH_BIOMETRIC_STRONG (invalidated on new enrollment, 5-min background timeout). android:allowBackup="false".',

  'tech.clients.auth.label': 'Sign-in methods',
  'tech.clients.auth.web': 'Generate/import nsec, Passkey (WebAuthn PRF), NIP-07 browser extensions, NIP-46 (Nostr Connect).',
  'tech.clients.auth.desktop': 'Generate/import nsec, Passkey via ephemeral ECDH P-256 browser handoff + 6-digit SAS code (5-min single-use TTL, zero server relay), NIP-46. No NIP-07 extension support inside Electron.',
  'tech.clients.auth.android': 'Generate/import nsec, Passkey (Android 9+ Credential Manager; Play Services bridge on play/directPlay, native provider on foss), Amber (NIP-55), NIP-46. No post-onboarding nsec re-export button in Settings.',

  'tech.clients.push.label': 'Notifications & background',
  'tech.clients.push.web': 'Optional Web Push (VAPID, empty wake payload via Service Worker). On iOS Safari PWA, incoming calls require the app to be open.',
  'tech.clients.push.desktop': 'Web Push disabled. Runs in system tray / menubar with backgroundThrottling: false for native OS notifications directly from Nostr relays, plus optional autostart (--hidden) and unread badge. Update checker notifies only (no silent auto-install).',
  'tech.clients.push.android': '4 selectable modes: DIRECT (default persistent dataSync foreground service, zero push server; subject to Android 15+ 6h/day limit), UNIFIED_PUSH, GOOGLE/FCM (play/directPlay flavors only, auto-init off until selected), or OFF. CallForegroundService handles lockscreen ringing.',

  'tech.clients.hardening.label': 'Platform hardening',
  'tech.clients.hardening.web': 'Strict CSP (script-src self, font-src self, Trusted Types default, object-src none), local subsetted Inter fonts, no external requests, safe MIME allowlist + markup sniffing on decrypted blobs, risky extension warnings.',
  'tech.clients.hardening.desktop': 'contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false, strict app://flectos IPC sender check, external links routed via shell.openExternal, allowlisted backendFetch proxy (/api/ and /.well-known/ only, 1 MiB cap, redirect error).',
  'tech.clients.hardening.android': 'Unconditional FLAG_SECURE (blocks screenshots/recents), filterTouchesWhenObscured (tapjacking), TLS cert pinning for flectos.com and nostr.build (expires 2027-09-08), cleartextTrafficPermitted=false, EXTRA_IS_SENSITIVE clipboard with 30s auto-clear, APK SHA-256 + Sigstore cosign.',

  'tech.clients.gaps.label': 'Notable client gaps',
  'tech.clients.gaps.web': 'No Tor/proxy setting, no message editing, no typing indicators or read receipts, no group calls, no screen sharing.',
  'tech.clients.gaps.desktop': 'Same Web feature scope; no native biometrics, no screen sharing (getDisplayMedia disabled), unsigned Beta installers, notify-only updates.',
  'tech.clients.gaps.android': 'arm64-v8a only (no 32-bit ARM), no Tor/proxy, no post-onboarding nsec export, Drive Blossom URL hardcoded to flectos.com/blossom, no quick-reply on notifications when using Amber/NIP-46, no playback speed toggle on voice notes yet (Web/Desktop have 1x/1.5x/2x).',

  // Section 4: File & Storage Limits
  'tech.limits.title': '4. Verified file, storage, and allowance limits',
  'tech.limits.sub':
    'Every number below comes straight from current client and server constants (not marketing estimates). Limits differ between single-file client caps, server blob caps, and default hosted free-tier quotas.',
  'tech.limits.col.item': 'Category',
  'tech.limits.col.webDesktop': 'Web & Desktop',
  'tech.limits.col.android': 'Android',
  'tech.limits.col.server': 'Flectos default server / notes',

  'tech.limits.chat.name': 'Chat attachments (DM & groups)',
  'tech.limits.chat.web': '100 MiB - 16 B plaintext (MAX_MEDIA_BYTES = 100 MiB including AES-GCM tag).',
  'tech.limits.chat.android': '100 MiB - 16 B plaintext (identical constant).',
  'tech.limits.chat.server': 'MAX_BLOB_BYTES = 100 MiB per blob (HTTP 413 above). Custom Blossom servers may set different limits.',

  'tech.limits.voice.name': 'Voice notes',
  'tech.limits.voice.web': 'No fixed time limit; capped by attachment pipeline (100 MiB - 16 B).',
  'tech.limits.voice.android': 'No fixed time limit; MediaRecorder setMaxFileSize = 100 MiB - 16 B.',
  'tech.limits.voice.server': 'Uses the same encrypted chat attachment upload path and storage allowance.',

  'tech.limits.drive.name': 'Encrypted Drive files',
  'tech.limits.drive.web': '32 MiB plaintext chunks; 10 GiB max single file (in-memory Blob download warns above 1 GiB without streaming FS API).',
  'tech.limits.drive.android': '32 MiB plaintext chunks; no hardcoded client-side max file size (bounded by storage allowance & device space).',
  'tech.limits.drive.server': 'Web/Desktop use configurable blossomServer; Android Drive currently hardcodes https://flectos.com/blossom (separate from chat Blossom setting).',

  'tech.limits.backup.name': 'Encrypted Backup v2',
  'tech.limits.backup.web': 'Single encrypted Blossom blob on configured blossomServer.',
  'tech.limits.backup.android': '32 MiB max plaintext JSON snapshot; 100 MiB max downloaded encrypted blob.',
  'tech.limits.backup.server': 'Single-blob upload bounded by MAX_BLOB_BYTES (100 MiB) and user storage allowance. Auto-backup runs on open every 24h on Android (opt-in on Web/Desktop).',

  'tech.limits.free.name': 'Default hosted free tier (blossom.free)',
  'tech.limits.free.web': 'Shared across Drive, Backup, and chat media stored on flectos.com/blossom.',
  'tech.limits.free.android': 'Same server-enforced allowance via /api/blossom/usage.',
  'tech.limits.free.server': '5 MiB / 30 days retention per pubkey. Global free-tier backstop cap: 50 GiB (BLOSSOM_FREE_CAP_BYTES, env-overridable; HTTP 507 when exhausted). Optional custom Blossom server bypasses this limit.',

  'tech.limits.paid.name': 'Optional hosted storage plans',
  'tech.limits.paid.web': 'Fetched live from /api/entitlement/tiers?service=blossom.',
  'tech.limits.paid.android': 'Fetched live from /api/entitlement/tiers?service=blossom.',
  'tech.limits.paid.server': 'Trial: 300 MiB / 30 days (300 sat). Parametric: 1-1000 GiB (presets 1/2/5/10 GiB), 1,000 sat/GiB/month or 10,000 sat/GiB/year (provisional in services.ts), 7-day grace after expiry. Rate limits: 300/h (< 4 MiB), 2,000/h (>= 4 MiB).',

  'tech.limits.inbox.name': 'Personal Inbox Relay (optional)',
  'tech.limits.inbox.web': 'Subscribed via NIP-42 AUTH when active.',
  'tech.limits.inbox.android': 'Subscribed via NIP-42 AUTH when active.',
  'tech.limits.inbox.server': 'Durable Object allowance: 200 MiB per pubkey (64 MiB gift-wrap budget), 128 KiB max event, 20 concurrent subs. Retention: 90 days (base_1m/1y) or 365 days (plus_1y), grace 0.',

  'tech.limits.proxy.name': 'Desktop backendFetch proxy',
  'tech.limits.proxy.web': 'Not applicable (direct fetch).',
  'tech.limits.proxy.android': 'Not applicable (OkHttp).',
  'tech.limits.proxy.server': '1 MiB cap applies ONLY to /api/* and /.well-known/* JSON calls in Electron main process; Blossom media uploads go directly via renderer fetch (same limits as Web).',

  'tech.limits.note':
    'Pricing note: values in functions/lib/pay/services.ts are explicitly marked provisional/tunable. Check live /api/entitlement/tiers before purchasing optional capacity.',

  // Section 5: Threat model & known limits
  'tech.threat.title': '5. Threat model: what Flectos does NOT protect',
  'tech.threat.sub':
    'Aligned with the READMEs of all three repositories and the Privacy Policy. Encryption protects specific content, not everything.',
  'tech.threat.item1.title': 'Network & relay metadata',
  'tech.threat.item1.body':
    'Relays observe that an event was published, when, how large it is, and your IP address. NIP-59 hides the sender pubkey on gift wraps, not the recipient #p tag or the social timing graph. Using the optional Inbox Relay exposes the fetched pubkey in the URL path (/pubkey).',
  'tech.threat.item2.title': 'IP address during calls',
  'tech.threat.item2.body':
    'Without a TURN relay (Flectos optional entitlement or self-hosted turn:/turns: override), WebRTC peers learn each other’s IP address once a call is accepted. Enabling Always-Relay hides your IP from the peer, while the TURN provider still sees call metadata (parties, duration, bytes) — never decrypted media.',
  'tech.threat.item3.title': 'Unlocked or compromised device',
  'tech.threat.item3.body':
    'At-rest encryption protects stored data when locked/idle, not an unlocked session or compromised OS/browser. Malware, a malicious browser extension, or a rooted phone can read whatever the running app reads.',
  'tech.threat.item4.title': 'Decrypted media & previews in memory',
  'tech.threat.item4.body':
    'Images, audio, video, PDFs, and Drive previews are decrypted in memory or app cache while displayed (LRU blob cache on Web/Desktop, cleared on lock/logout/wipe on Android).',
  'tech.threat.item5.title': 'Notification previews',
  'tech.threat.item5.body':
    'Default notification settings may show the resolved sender name on the lock screen (or message text if enabled). Tighten notification visibility in app or OS settings if needed.',
  'tech.threat.item6.title': 'Best-effort deletion & unrecoverable keys',
  'tech.threat.item6.body':
    'There is no central account recovery: losing your private key (and any Passkey backup) permanently locks access to your identity. Delete-for-everyone sends a request rumor (kind:5 / __flectosCtrl); already cached or copied messages on relays or recipient devices cannot be forcefully erased.',
  'tech.threat.item7.title': 'Android 15+ background time limit in DIRECT mode',
  'tech.threat.item7.body':
    'Android’s default DIRECT notification mode uses a dataSync foreground service subject to a 6-hour/day OS budget on Android 15+. Switching to UnifiedPush or Google FCM (play/directPlay flavors) avoids that limit using empty wake pings.',

  // Section 6: Verification & Source Code
  'tech.verify.title': '6. Independent verification & source code',
  'tech.verify.sub': 'Do not take our word for it: inspect the network tab, verify checksums, and read the MIT-licensed repositories.',
  'tech.verify.web.desc': 'Static PWA, landing, technical docs, and optional Cloudflare backend.',
  'tech.verify.android.desc': 'Native Kotlin/Compose app, 4 signed APK flavors (play, foss, directPlay, directFoss), SHA-256 + Sigstore cosign.',
  'tech.verify.desktop.desc': 'Electron offline-first shell wrapping flectos-web, SHA256SUMS.txt on every release.',
  'tech.verify.checksums':
    'Zero external requests: open browser DevTools -> Network on flectos.com and confirm zero third-party requests, zero trackers, and self-hosted Inter fonts.',
  'tech.verify.securityLink': 'Vulnerability disclosure policy (RFC 9116)',
  'tech.verify.privacyLink': 'Privacy Policy',
  'tech.verify.termsLink': 'Terms of Service',
  'tech.verify.betaLink': 'Android Beta downloads',

  'tech.footer.tagline': 'Flectos · Open-source MIT · Technical reference',
} as const

export type TechnicalKey = keyof typeof technicalEn
