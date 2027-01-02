import type { TechnicalKey } from './en'

export const technicalIt: Record<TechnicalKey, string> = {
  'tech.nav.backHome': 'Torna alla home',
  'tech.nav.openApp': 'Apri Web App',
  'tech.nav.beta': 'Beta',
  'tech.nav.aria': 'Navigazione pagina tecnica',
  'tech.nav.tocAria': 'Sezioni della pagina',

  'tech.hero.eyebrow': 'Approfondimento tecnico',
  'tech.hero.title': 'Come funziona davvero Flectos',
  'tech.hero.sub':
    'Ogni dato su questa pagina è verificato direttamente nei tre repository pubblici (flectos-web, flectos-android e flectos-desktop). Niente promesse di roadmap o slogan: architettura, protocolli, limiti reali e compromessi noti della Beta.',
  'tech.hero.statusNote':
    'Tutti e tre i client (Web/PWA, Android e Desktop) sono in Beta attiva. Qui sotto distinguiamo esplicitamente standard implementati, formati specifici Flectos e componenti in draft o sperimentali.',

  'tech.toc.arch': 'Architettura',
  'tech.toc.protocols': 'Protocolli e crittografia',
  'tech.toc.clients': 'Confronto client',
  'tech.toc.limits': 'Limiti file e spazio',
  'tech.toc.threat': 'Limiti e threat model',
  'tech.toc.verify': 'Verifica e codice',

  'tech.badge.implemented': 'Implementato',
  'tech.badge.flectosV1': 'Wire Flectos v1',
  'tech.badge.draft': 'Draft / sperimentale',
  'tech.badge.pending': 'In attesa',

  // Sezione 1: Architettura
  'tech.arch.title': '1. Architettura e perimetro dell’operatore',
  'tech.arch.sub':
    'I client Flectos sono applicazioni statiche o native locali che parlano direttamente ai relay Nostr via wss://. Non serve alcun server centrale per creare un’identità, scambiare messaggi o usare i gruppi.',
  'tech.arch.col.layer': 'Livello',
  'tech.arch.col.detail': 'Cosa esegue',
  'tech.arch.col.trust': 'Cosa vede l’operatore',
  'tech.arch.row.client.name': 'App client (Web/PWA, Desktop, Android)',
  'tech.arch.row.client.detail':
    'Generazione chiavi, firma Schnorr BIP-340, cifratura NIP-44 v2 / AES-256-GCM, rimozione EXIF/GPS/XMP, database locali cifrati e pipeline WebRTC girano interamente sul dispositivo. Desktop incapsula la build statica web in app.asar via app://flectos (zero codice remoto).',
  'tech.arch.row.client.trust': 'Nulla. Zero statistiche, zero cookie di tracciamento, zero CDN esterni.',
  'tech.arch.row.relays.name': 'Relay Nostr pubblici (configurabili)',
  'tech.arch.row.relays.detail':
    'I client si collegano ai relay wss:// scelti dall’utente. Puoi aggiungerli, rimuoverli o sostituirli con relay self-hosted dalle Impostazioni.',
  'tech.arch.row.relays.trust':
    'I gestori dei relay vedono orari, dimensioni, tag #p del destinatario (sui gift wrap), tag #g dei gruppi Tipo B e indirizzo IP di connessione — mai il testo in chiaro.',
  'tech.arch.row.optional.name': 'Servizi backend opzionali Flectos',
  'tech.arch.row.optional.detail':
    'Cloudflare Pages Functions, R2, D1 e un Worker Durable Object erogano solo servizi opzionali: Inbox Relay personale (wss://inbox.flectos.com/<pubkey>), storage Blossom gestito (/blossom), gateway di sveglia push vuoto (/api/push/*), credenziali effimere Cloudflare Realtime TURN (/api/turn/credentials) e nomi NIP-05 @flectos.com. I piani opzionali si pagano via Bitcoin Lightning (bolt11) con autenticazione NIP-98, senza abbonamento obbligatorio.',
  'tech.arch.row.optional.trust':
    'Nel backend non esiste alcuna funzione di decifratura. L’operatore può vedere solo metadati operativi (pubkey, dimensione/hash dei blob, stato quota/pagamenti, pubkey nell’URL dell’inbox o token push se attivati).',
  'tech.arch.relays.title': 'Relay pubblici di avvio',
  'tech.arch.relays.sub':
    'Tutti i client partono dagli stessi quattro relay pubblici (modificabili in Impostazioni). Android interroga inoltre sei relay di discovery dichiarati nella UI (damus.io, nos.lol, relay.nostr.band, relay.primal.net, purplepag.es, nostr.mom) quando la ricerca target NIP-65 è attiva.',
  'tech.arch.relays.selfhost':
    'Self-hosting: flectos-web produce una cartella statica dist/ servibile da qualunque host statico (Nginx, Caddy, Cloudflare Pages). I servizi opzionali in functions/ e workers/inbox/ non sono richiesti per chattare sui normali relay Nostr.',
  'tech.arch.diagram.aria':
    'Flusso cifrato end-to-end tra il tuo dispositivo, i relay Nostr, lo storage Blossom e il dispositivo destinatario',
  'tech.arch.diagram.senderTitle': 'Il tuo dispositivo',
  'tech.arch.diagram.senderSub': 'NIP-44 v2 · AES-256-GCM · strip EXIF',
  'tech.arch.diagram.relaysTitle': 'Relay Nostr (wss://)',
  'tech.arch.diagram.relaysSub': 'Gift wrap NIP-17 · eventi opachi',
  'tech.arch.diagram.blossomTitle': 'Storage Blossom',
  'tech.arch.diagram.blossomSub': 'Blob cifrati file.bin',
  'tech.arch.diagram.recipientTitle': 'Dispositivo destinatario',
  'tech.arch.diagram.recipientSub': 'Decifratura locale · verifica SHA-256',
  'tech.arch.diagram.boundary': 'Rete e storage vedono solo testo cifrato',

  // Sezione 2: Protocolli e crittografia
  'tech.proto.title': '2. Protocolli, crittografia e stato reale',
  'tech.proto.sub':
    'Distinzione esplicita tra NIP standard Nostr, formati di interoperabilità Flectos v1 condivisi tra Web/Desktop e Android, e componenti in draft o ancora in evoluzione.',

  'tech.proto.standard.title': 'Standard implementati',
  'tech.proto.col.spec': 'Spec / primitiva',
  'tech.proto.col.status': 'Stato',
  'tech.proto.col.purpose': 'Dettagli di implementazione',

  'tech.proto.nip01': 'NIP-01',
  'tech.proto.nip01.desc': 'Protocollo base, profili kind:0 e verifica degli eventi (Schnorr BIP-340 su secp256k1).',
  'tech.proto.nip05': 'NIP-05',
  'tech.proto.nip05.desc': 'Verifica identità DNS (.well-known/nostr.json) e registrazione/rinnovo opzionale @flectos.com.',
  'tech.proto.nip07': 'NIP-07',
  'tech.proto.nip07.desc': 'Firma tramite estensioni browser su Web (nessuna chiave privata locale richiesta).',
  'tech.proto.nip09': 'NIP-09',
  'tech.proto.nip09.desc': 'Elimina per tutti best-effort (rumor kind:5 dentro wrap NIP-59), vincolato all’autore con tombstone persistenti. Non è possibile forzare relay o destinatari a cancellare copie già scaricate.',
  'tech.proto.nip17': 'NIP-17 / NIP-59 / NIP-44 v2',
  'tech.proto.nip17.desc': 'DM 1:1 e gruppi Tipo A con mittente sigillato: gift wrap (kind:1059, chiave effimera) -> seal firmato (kind:13) -> rumor non firmato (kind:14 testo, kind:15 file, kind:7 reazione, kind:5 delete). NIP-04 legacy non è supportato.',
  'tech.proto.nip19': 'NIP-19 / NIP-25',
  'tech.proto.nip19.desc': 'Codifica Bech32 (npub, nsec, nprofile) e reazioni emoji (rumor kind:7 nei DM e nei gruppi Tipo A).',
  'tech.proto.nip40': 'NIP-40',
  'tech.proto.nip40.desc': 'Messaggi a scadenza tramite tag esterno expiration (1h / 1g / 1s) più rimozione locale lato client (non tutti i relay garantiscono la cancellazione).',
  'tech.proto.nip42': 'NIP-42',
  'tech.proto.nip42.desc': 'Autenticazione verso i relay (AUTH kind:22242), richiesta per leggere la propria Inbox Relay (le scritture accettano kind:1059 per il titolare da chiunque).',
  'tech.proto.nip46': 'NIP-46',
  'tech.proto.nip46.desc': 'Firma remota Nostr Connect (URI bunker:// e QR nostrconnect://, kind:24133 cifrati NIP-44, binding stretto delle risposte e auth_url solo HTTPS).',
  'tech.proto.nip51': 'NIP-51 / NIP-78',
  'tech.proto.nip51.desc': 'Sincronizzazione opt-in auto-cifrata NIP-44 di contatti (kind:30000), blocchi (kind:10000), soprannomi e puntatori app (kind:30078: flectos/drive, flectos/backup, flectos/dbkey, flectos/calls, flectos-passkey-backup-v1).',
  'tech.proto.nip55': 'NIP-55 (Android)',
  'tech.proto.nip55.desc': 'Integrazione signer Amber su Android con allowlist esplicita dei pacchetti, pinning del certificato SHA-256 e controllo di binding delle risposte.',
  'tech.proto.nip65': 'NIP-65 / kind:10050',
  'tech.proto.nip65.desc': 'Discovery dei relay e pubblicazione lista DM relay (massimo 8 voci, fusione tra dispositivi per evitare sovrascritture reciproche).',
  'tech.proto.blossom': 'Blossom (BUD-01/02/11) e NIP-96/98',
  'tech.proto.blossom.desc': 'Upload blob cifrati indirizzati per contenuto (auth kind:24242 con tag server BUD-11; NIP-98 kind:27235 con nonce monouso per API; NIP-96 usato per avatar e foto gruppo pubbliche).',
  'tech.proto.mediaCrypto': 'AES-256-GCM + SHA-256 + rimozione metadati',
  'tech.proto.mediaCrypto.desc': 'Ogni allegato chat e chunk Drive viene cifrato lato client con chiave casuale e nonce di 12 byte, caricato come file.bin neutro (application/octet-stream) e verificato con SHA-256 al download. I metadati EXIF/GPS/XMP vengono rimossi automaticamente (fail-closed) dalle foto JPEG, PNG e WebP in chat e Drive (salvo consenso esplicito a mantenere gli originali); la rimozione su video, audio, PDF e HEIC non è ancora implementata.',
  'tech.proto.passkey': 'WebAuthn PRF + HKDF-SHA-256',
  'tech.proto.passkey.desc': 'Il blob Passkey v2 salva un salt HKDF casuale da 32 byte per blob accanto al ciphertext AES-256-GCM in kind:30078 (interoperabile Web <-> Android; il formato v1 migra automaticamente allo sblocco). Desktop usa un handoff effimero ECDH P-256 dal browser con codice SAS a 6 cifre.',
  'tech.proto.safety': 'Safety Number e avvisi identità',
  'tech.proto.safety.desc': 'Impronta esadecimale a 80 bit + 6 emoji deterministiche + scansione QR (compatibile Web <-> Android), più avvisi automatici se un contatto cambia nome, foto o NIP-05.',

  'tech.proto.flectos.title': 'Wire Format Flectos v1 (condiviso tra Web/Desktop e Android)',
  'tech.proto.flectos.sub': 'Documentato in docs/wire-format.md affinché Web, Desktop e Android interpretino allo stesso modo gli envelope applicativi senza aggiungere metadati in chiaro.',
  'tech.proto.groupA': 'Gruppi Tipo A (piccoli, <= 10 membri)',
  'tech.proto.groupA.desc': 'Gift wrap NIP-17 multi-destinatario (un kind:1059 per membro, rumor kind:14/15/7/5 con ["g", groupId]). Roster, inviti, uscite e rimozioni viaggiano come payload 1:1 NIP-17 con consenso esplicito per inviti da sconosciuti.',
  'tech.proto.groupB': 'Gruppi Tipo B (grandi, > 10 membri)',
  'tech.proto.groupB.desc': 'Eventi firmati kind:1060 cifrati con chiave simmetrica di gruppo da 32 byte via NIP-44 (["g", groupId], ["v", keyVersion], tag NIP-40 opzionale). Rotazione automatica della chiave alla rimozione di un membro. Metadati (kind:39100) e lista membri (kind:39101) sono cifrati con chiave di gruppo, riservati agli admin e protetti da anti-rollback.',
  'tech.proto.ctrl': 'Envelope di controllo e file (__flectosCtrl / __flectosFile)',
  'tech.proto.ctrl.desc': 'JSON cifrato dentro kind:14 (DM / Tipo A) o kind:1060 (Tipo B) per messaggi fissati (LWW con tombstone di unpin, max 10 fissati attivi), reazioni/delete Tipo B e nomi allegati sanitizzati (anti path-traversal, BiDi/RTLO e nomi riservati).',
  'tech.proto.callsSync': 'Sincronizzazione chiamate e chiamate perse offline',
  'tech.proto.callsSync.desc': 'NIP-78 auto-cifrato (kind:30078, d="flectos/calls", max 200 record / 58.000 byte UTF-8, merge deterministico + tombstone cleared) e traccia di chiamata persa offline a copia singola (rumor kind:25056 dentro kind:1059).',

  'tech.proto.draft.title': 'Elementi in draft, sperimentali o in attesa',
  'tech.proto.nipac': 'NIP-AC (segnalazione chiamate WebRTC)',
  'tech.proto.nipac.desc': 'Implementa la PR non mergiata nostr-protocol/nips#2301 fissata allo SHA 31c7a410dc4bfea12e127b1065e3dcd1ad150d58 (kind:25050-25055 in wrap effimero kind:21059 senza seal). Nessuna PeerConnection viene aperta prima di Accetta (evita leak IP allo squillo). Interoperabilità vocale verificata Web <-> Amethyst; video e interop Android verso client terzi non ancora testati.',
  'tech.proto.desktopSign': 'Firma e notarizzazione Desktop',
  'tech.proto.desktopSign.desc': 'Gli hook CI per firma Windows e firma/notarizzazione macOS sono pronti in .github/workflows/release.yml e scripts/notarize.cjs, ma i segreti non sono ancora configurati. Le build Beta attuali mostrano avvisi SmartScreen / Gatekeeper.',
  'tech.proto.fdroid': 'F-Droid e Google Play Store',
  'tech.proto.fdroid.desc': 'Oggi Android si installa da /beta (APK firmato o repository F-Droid personale già attivo e pubblicato su https://flectos.com/fdroid/repo con build foss e indice index-v2 firmato) oppure dalle GitHub Releases / Obtainium. Restano in attesa la sottomissione a F-Droid ufficiale (bozza ricetta in docs/fdroid/com.flectos.app.yml: screenshot reali, build riproducibile, approvazione degli AAR nativi precompilati webrtc-sdk e sqlcipher-android) e Google Play Store (il flavor play esiste, ma non ci sono workflow di rilascio né build AAB).',

  // Sezione 3: Confronto client
  'tech.clients.title': '3. Matrice di confronto tra client',
  'tech.clients.sub': 'Differenze tecniche reali verificate in flectos-web, flectos-desktop e flectos-android.',
  'tech.clients.col.area': 'Ambito',
  'tech.clients.col.web': 'Web / PWA',
  'tech.clients.col.desktop': 'Desktop (Electron)',
  'tech.clients.col.android': 'Android (nativa)',

  'tech.clients.stack.label': 'Stack e runtime',
  'tech.clients.stack.web': 'React 18, TypeScript, Vite 8, Tailwind CSS, Zustand, Dexie 4, nostr-tools 2.26.1, @noble/*, WebRTC. PWA installabile (vite-plugin-pwa injectManifest).',
  'tech.clients.stack.desktop': 'Electron 45 con la build statica identica di flectos-web dentro app.asar via app://flectos (zero codice remoto). Target: Linux AppImage (x86_64), Windows NSIS .exe (x64), macOS .dmg (arm64, x64).',
  'tech.clients.stack.android': 'Kotlin 2.4, Jetpack Compose, Material 3 (colori brand fissi, dynamic color disattivato), Hilt, Room 2.8 (schema v26), Bouncy Castle 1.87 (implementazione interna Nostr/NIP-44/Schnorr), OkHttp 5.5, webrtc-sdk M150 (solo arm64-v8a, minSdk 26 / targetSdk 36).',

  'tech.clients.storage.label': 'Archiviazione locale e blocco',
  'tech.clients.storage.web': 'IndexedDB (Dexie) partizionato per identità con cifratura AES-GCM-256 at-rest; chiave privata isolata in un Web Worker dedicato (mai in chiaro nello stato JS dopo sblocco Passkey).',
  'tech.clients.storage.desktop': 'Stesso IndexedDB cifrato in userData più portachiavi OS safeStorage (macOS Keychain, Windows DPAPI, Linux libsecret/KWallet; rifiuta il fallback insicuro basic_text) e PIN scrypt opzionale + auto-lock (5/15/30 min, backoff esponenziale). Niente Touch ID / Windows Hello nativi.',
  'tech.clients.storage.android': 'DB SQLite SQLCipher 4.22 separati per account. Passphrase protetta da Android Keystore AES-256-GCM; il blocco biometrico opzionale usa AUTH_BIOMETRIC_STRONG (invalidato a nuove impronte, timeout 5 min in background). android:allowBackup="false".',

  'tech.clients.auth.label': 'Metodi di accesso',
  'tech.clients.auth.web': 'Genera/importa nsec, Passkey (WebAuthn PRF), estensioni browser NIP-07, NIP-46 (Nostr Connect).',
  'tech.clients.auth.desktop': 'Genera/importa nsec, Passkey via handoff effimero ECDH P-256 dal browser + codice SAS a 6 cifre (TTL 5 min monouso, zero passaggio server), NIP-46. Nessun supporto estensioni NIP-07.',
  'tech.clients.auth.android': 'Genera/importa nsec, Passkey (Credential Manager Android 9+; bridge Play Services su play/directPlay, provider nativo su foss), Amber (NIP-55), NIP-46. Nessun pulsante di ri-esportazione nsec in Impostazioni dopo la creazione.',

  'tech.clients.push.label': 'Notifiche e background',
  'tech.clients.push.web': 'Web Push opzionale (VAPID, payload di sveglia vuoto tramite Service Worker). Su iOS Safari PWA le chiamate in arrivo richiedono l’app aperta.',
  'tech.clients.push.desktop': 'Web Push disabilitato. Resta nella tray/menubar con backgroundThrottling: false per notifiche native dirette dai relay, avvio automatico opzionale (--hidden) e badge non letti. Verifica aggiornamenti solo informativa (nessuna auto-installazione).',
  'tech.clients.push.android': '4 modalità: DIRECT (default, foreground service dataSync senza server push; soggetto al limite Android 15+ di 6h/giorno), UNIFIED_PUSH, GOOGLE/FCM (solo play/directPlay, auto-init spento finché non scelto) oppure OFF. CallForegroundService gestisce lo squillo su schermata bloccata.',

  'tech.clients.hardening.label': 'Hardening piattaforma',
  'tech.clients.hardening.web': 'CSP stretta (script-src self, font-src self, Trusted Types default, object-src none), font Inter locali in subset, zero richieste esterne, allowlist MIME + sniffing anti-markup sui blob decifrati, avvisi estensioni rischiose.',
  'tech.clients.hardening.desktop': 'contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false, controllo mittente IPC app://flectos, link esterni via shell.openExternal, proxy backendFetch ristretto (/api/ e /.well-known/, max 1 MiB, redirect error).',
  'tech.clients.hardening.android': 'FLAG_SECURE fisso (blocca screenshot/anteprime recenti), filterTouchesWhenObscured (anti-tapjacking), pinning TLS su flectos.com e nostr.build (scadenza 2027-09-08), cleartextTrafficPermitted=false, appunti EXTRA_IS_SENSITIVE auto-cancellati dopo 30s, APK SHA-256 + firma Sigstore.',

  'tech.clients.gaps.label': 'Differenze e limiti noti',
  'tech.clients.gaps.web': 'Nessuna opzione Tor/proxy, nessuna modifica messaggi inviati, nessun indicatore di scrittura o conferme di lettura, niente chiamate di gruppo o condivisione schermo.',
  'tech.clients.gaps.desktop': 'Stesso perimetro funzionale del Web; niente biometria nativa, niente condivisione schermo (getDisplayMedia disabilitato), installer Beta non firmati, aggiornamenti solo notificati.',
  'tech.clients.gaps.android': 'Solo arm64-v8a (niente 32 bit), niente Tor/proxy, niente ri-esportazione nsec post-onboarding, URL Blossom del Drive fisso su flectos.com/blossom, niente risposta rapida in notifica con Amber/NIP-46, velocità riproduzione note vocali non ancora presente (Web/Desktop hanno 1x/1,5x/2x).',

  // Sezione 4: Limiti file e spazio
  'tech.limits.title': '4. Limiti verificati su file, Drive e quote',
  'tech.limits.sub':
    'Ogni numero deriva direttamente dalle costanti attuali del client e del server (nessuna stima promozionale). I limiti distinguono dimensione per singolo file, tetto per blob lato server e quota gratuita ospitata predefinita.',
  'tech.limits.col.item': 'Voce',
  'tech.limits.col.webDesktop': 'Web e Desktop',
  'tech.limits.col.android': 'Android',
  'tech.limits.col.server': 'Server predefinito Flectos / note',

  'tech.limits.chat.name': 'Allegati chat (DM e gruppi)',
  'tech.limits.chat.web': '100 MiB - 16 B in chiaro (MAX_MEDIA_BYTES = 100 MiB incluso tag AES-GCM).',
  'tech.limits.chat.android': '100 MiB - 16 B in chiaro (costante identica).',
  'tech.limits.chat.server': 'MAX_BLOB_BYTES = 100 MiB per blob (HTTP 413 oltre soglia). Server Blossom personalizzati possono applicare limiti diversi.',

  'tech.limits.voice.name': 'Note vocali',
  'tech.limits.voice.web': 'Nessun limite fisso di durata; limitate dalla pipeline allegati (100 MiB - 16 B).',
  'tech.limits.voice.android': 'Nessun limite fisso di durata; MediaRecorder setMaxFileSize = 100 MiB - 16 B.',
  'tech.limits.voice.server': 'Usa lo stesso canale di upload cifrato e la stessa quota degli allegati chat.',

  'tech.limits.drive.name': 'File nel Drive cifrato',
  'tech.limits.drive.web': 'Chunk da 32 MiB in chiaro; tetto singolo file 10 GiB (avviso download Blob in memoria oltre 1 GiB se manca API streaming su disco).',
  'tech.limits.drive.android': 'Chunk da 32 MiB in chiaro; nessun tetto totale hardcoded lato client (limitato da quota e spazio dispositivo).',
  'tech.limits.drive.server': 'Web/Desktop usano blossomServer configurabile; il Drive Android fissa attualmente https://flectos.com/blossom (separato dal server chat).',

  'tech.limits.backup.name': 'Backup cifrato v2',
  'tech.limits.backup.web': 'Singolo blob cifrato sul blossomServer configurato.',
  'tech.limits.backup.android': 'Snapshot JSON max 32 MiB in chiaro; blob cifrato scaricato max 100 MiB.',
  'tech.limits.backup.server': 'Singolo blob vincolato a MAX_BLOB_BYTES (100 MiB) e alla quota utente. Auto-backup all’apertura ogni 24h su Android (opt-in su Web/Desktop).',

  'tech.limits.free.name': 'Piano gratuito predefinito (blossom.free)',
  'tech.limits.free.web': 'Condiviso tra Drive, Backup e media chat salvati su flectos.com/blossom.',
  'tech.limits.free.android': 'Stessa quota applicata dal server via /api/blossom/usage.',
  'tech.limits.free.server': '5 MiB / 30 giorni per pubkey. Tetto globale anti-abuso del piano gratuito: 50 GiB (BLOSSOM_FREE_CAP_BYTES, sovrascrivibile da env; HTTP 507 se saturo). Con un server Blossom personale questa quota non si applica.',

  'tech.limits.paid.name': 'Piani storage opzionali ospitati',
  'tech.limits.paid.web': 'Letti live da /api/entitlement/tiers?service=blossom.',
  'tech.limits.paid.android': 'Letti live da /api/entitlement/tiers?service=blossom.',
  'tech.limits.paid.server': 'Trial: 300 MiB / 30 gg (300 sat). Parametrici: 1-1000 GiB (preset 1/2/5/10 GiB), 1.000 sat/GiB/mese o 10.000 sat/GiB/anno (provvisori in services.ts), grazia 7 gg. Rate limit: 300/h (< 4 MiB), 2.000/h (>= 4 MiB).',

  'tech.limits.inbox.name': 'Inbox Relay personale (opzionale)',
  'tech.limits.inbox.web': 'Sottoscritta via AUTH NIP-42 quando attiva.',
  'tech.limits.inbox.android': 'Sottoscritta via AUTH NIP-42 quando attiva.',
  'tech.limits.inbox.server': 'Quota Durable Object: 200 MiB per pubkey (64 MiB budget gift wrap), evento max 128 KiB, 20 subscription concorrenti. Retention: 90 gg (base_1m/1y) o 365 gg (plus_1y), grazia 0.',

  'tech.limits.proxy.name': 'Proxy Desktop backendFetch',
  'tech.limits.proxy.web': 'Non applicabile (fetch diretta).',
  'tech.limits.proxy.android': 'Non applicabile (OkHttp).',
  'tech.limits.proxy.server': 'Il limite di 1 MiB vale SOLO per chiamate JSON /api/* e /.well-known/* nel processo main di Electron; upload/download Blossom avvengono direttamente dal renderer (stessi limiti del Web).',

  'tech.limits.note':
    'Nota tariffe: gli importi in functions/lib/pay/services.ts sono indicati come provvisori/tarabili. Verifica sempre /api/entitlement/tiers prima di acquistare capacità opzionale.',

  // Sezione 5: Threat model e limiti noti
  'tech.threat.title': '5. Threat model: cosa NON protegge Flectos',
  'tech.threat.sub':
    'Allineato ai README dei tre repository e all’informativa Privacy. La crittografia protegge contenuti precisi, non tutto.',
  'tech.threat.item1.title': 'Metadati di rete e sui relay',
  'tech.threat.item1.body':
    'I relay osservano che un evento è stato pubblicato, quando, quanto è grande e l’indirizzo IP. NIP-59 nasconde il mittente nei gift wrap, non il tag #p del destinatario né i pattern temporali. Usare l’Inbox Relay opzionale espone la pubkey richiesta nel percorso URL (/pubkey).',
  'tech.threat.item2.title': 'Indirizzo IP durante le chiamate',
  'tech.threat.item2.body':
    'Senza un relay TURN (entitlement opzionale Flectos o server turn:/turns: personale), i peer WebRTC conoscono reciprocamente il proprio IP dopo aver accettato la chiamata. Attivare Sempre via relay nasconde l’IP al contatto, mentre il gestore TURN vede comunque metadati di chiamata (parti, durata, byte) — mai media decifrati.',
  'tech.threat.item3.title': 'Dispositivo sbloccato o compromesso',
  'tech.threat.item3.body':
    'La cifratura at-rest protegge i dati a riposo, non una sessione sbloccata o un sistema/browser compromesso. Malware, estensioni malevole o un telefono con root possono leggere tutto ciò che legge l’app aperta.',
  'tech.threat.item4.title': 'Media decifrati e anteprime in memoria',
  'tech.threat.item4.body':
    'Immagini, audio, video, PDF e anteprime Drive vengono decifrati in memoria o cache app per essere mostrati (cache LRU blob su Web/Desktop, svuotata a blocco/logout/wipe su Android).',
  'tech.threat.item5.title': 'Anteprime delle notifiche',
  'tech.threat.item5.body':
    'Le impostazioni predefinite possono mostrare il nome risolto del mittente sulla schermata di blocco (o il testo se abilitato). Puoi limitare il contenuto dalle impostazioni dell’app o del sistema operativo.',
  'tech.threat.item6.title': 'Cancellazione best-effort e chiavi non recuperabili',
  'tech.threat.item6.body':
    'Non esiste recupero centrale dell’account: perdere la chiave privata (e gli eventuali backup Passkey) impedisce per sempre l’accesso all’identità. Elimina per tutti invia una richiesta (kind:5 / __flectosCtrl); copie già in cache sui relay o sul dispositivo altrui non si possono forzare a scomparire.',
  'tech.threat.item7.title': 'Quota background Android 15+ in modalità DIRECT',
  'tech.threat.item7.body':
    'La modalità predefinita DIRECT su Android usa un foreground service dataSync soggetto al budget OS di 6 ore al giorno su Android 15+. Passare a UnifiedPush o Google FCM (solo play/directPlay) evita questo limite con sveglie vuote.',

  // Sezione 6: Verifica e codice sorgente
  'tech.verify.title': '6. Verifica indipendente e codice sorgente',
  'tech.verify.sub': 'Non fidarti sulla parola: controlla la scheda Rete, verifica gli hash e ispeziona i repository MIT.',
  'tech.verify.web.desc': 'PWA statica, landing, documentazione tecnica e backend opzionale Cloudflare.',
  'tech.verify.android.desc': 'App nativa Kotlin/Compose, 4 varianti APK firmate (play, foss, directPlay, directFoss), SHA-256 + firma Sigstore.',
  'tech.verify.desktop.desc': 'Shell Electron offline-first con flectos-web integrato, SHA256SUMS.txt in ogni release.',
  'tech.verify.checksums':
    'Zero richieste esterne: apri gli strumenti sviluppatore -> Rete su flectos.com e verifica assenza di richieste a terzi, tracker o CDN font.',
  'tech.verify.securityLink': 'Policy divulgazione vulnerabilità (RFC 9116)',
  'tech.verify.privacyLink': 'Informativa Privacy',
  'tech.verify.termsLink': 'Termini di servizio',
  'tech.verify.betaLink': 'Download Beta Android',

  'tech.footer.tagline': 'Flectos · Open-source MIT · Riferimento tecnico',
}
