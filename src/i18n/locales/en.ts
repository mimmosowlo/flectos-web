// Dizionario inglese: è la LINGUA DI RIFERIMENTO del codice.
//
// Questo file è la fonte delle chiavi: `it.ts` è tipizzato su di esso, quindi
// una chiave che manca in italiano NON COMPILA. È il controllo automatico che
// sostituisce la rilettura a occhio di centinaia di stringhe.
//
// Due regole non negoziabili (vedi GLOSSARIO-i18n.md §7):
//
// 1. Niente concatenazione. Una frase con un valore dentro è UNA chiave con un
//    segnaposto `{name}`, mai due stringhe unite con un `+`: l'ordine delle
//    parole cambia da una lingua all'altra e la concatenazione lo congela.
//
// 2. I plurali non sono un `if (n === 1)`. Sono un oggetto di forme, e
//    `Intl.PluralRules` sceglie quella giusta per la lingua leggendo i dati
//    CLDR del browser. Così l'italiano ("1 giorno" / "2 giorni") e l'inglese
//    ("1 day" / "2 days") funzionano con la stessa riga di codice, e una lingua
//    con tre o sei forme plurali (polacco, arabo) non richiede di riscrivere
//    niente. Dentro le forme, il numero si scrive `{count}`.
//
// Le chiavi sono in inglese di proposito: identificano un CONCETTO, non la
// frase italiana da cui vengono. Se domani si sostituisce questo livello con
// i18next, le chiavi restano valide e i ~30 componenti che le usano non si
// toccano.
//
// `satisfies` e non `as const`: `as const` congelerebbe ogni valore al suo
// letterale, e `label` di un'altra lingua non sarebbe più assegnabile. Qui
// serve che i valori siano `TranslationValue`, non che siano esattamente
// quelli scritti.
import type { TranslationValue } from '../types'

export const en = {
  // ── Selettore di lingua ───────────────────────────────────────────────────
  // Le prime chiavi del progetto, e non per caso: un selettore di lingua
  // scritto solo in italiano è inutile a chi l'italiano non lo legge. Questa
  // sezione è bilingue dal primo giorno, il resto arriva per step.
  'settings.language.title': 'Language',
  'settings.language.subtitle':
    'Your choice is saved on this device only, and is never sent to a relay.',
  /** Etichetta del gruppo di opzioni, letta dallo screen reader. */
  'settings.language.legend': 'Interface language',

  // ══════════════════════════════════════════════════════════════════════════
  // Impostazioni.
  //
  // Cinque tab. Le etichette sono nomi di sezione, non frasi: `Chiamate`
  // diventa `Calls`, `Rete` `Network`, `Spazio` `Storage`, `Info` `About`
  // (GLOSSARIO §2 e bivi 3-4). Gli id interni delle tab NON si toccano: vivono
  // in `SettingsTab` e vengono confrontati con `===` (vedi la nota in
  // `privacyPosture.ts`), quindi restano in italiano nel codice.
  //
  // La riga di postura è copy sensibile, non micro-testo: spiega
  // un'esposizione di privacy e va letta con la stessa cura del testo della
  // landing. I testi lunghi stanno qui; i termini brevi di `privacyPosture.ts`
  // arrivano come chiavi `settings.posture.label.*`.
  // ══════════════════════════════════════════════════════════════════════════
  'settings.title': 'Settings',

  // Tab. L'id resta quello del codice, qui si traduce solo l'etichetta.
  'settings.tab.privacy': 'Privacy',
  'settings.tab.calls': 'Calls',
  'settings.tab.network': 'Network',
  'settings.tab.storage': 'Storage',
  'settings.tab.about': 'About',

  // Azioni ricorrenti. Una chiave per contesto quando il verbo cambia:
  // `Reset` non è `Restore`.
  'settings.save': 'Save',
  'settings.reset': 'Reset',
  'settings.delete': 'Delete',
  'settings.copy': 'Copy',
  'settings.copied': 'Copied',
  'settings.retry': 'Try again',
  'settings.hide': 'Hide',
  'settings.why': 'Why',
  // Pastiglia ambra della riga di impostazione: dice che l'opzione, COM'È
  // ADESSO, espone qualcosa. Non è una proprietà fissa dell'opzione.
  'settings.exposes.badge': 'exposes you',

  // Piani e periodi. I nomi dei tier (`Plus`, `Base`) sono nomi di prodotto e
  // restano identici; si traduce il periodo, e l'etichetta resta UNA chiave.
  'settings.plan.annual': 'annual',
  'settings.plan.monthly': 'monthly',

  // ── Riga di postura ───────────────────────────────────────────────────────
  // Riepilogo: quante impostazioni espongono e in quali tab stanno. `{tabs}`
  // arriva da `Intl.ListFormat`, quindi la congiunzione la decide la lingua,
  // non una stringa scritta a mano.
  'settings.posture.summary': {
    one: '1 setting exposes you, in {tabs}.',
    other: '{count} settings expose you, in {tabs}.',
  },
  'settings.posture.clear':
    '[[No setting exposes you.]] The options that reveal something about you are all off.',
  'settings.posture.dismissAria': 'Hide this notice for now',
  'settings.posture.dismissTitle': 'Hide for now',
  // Etichette delle singole esposizioni. Ognuna spiega un'esposizione, non
  // etichetta un campo.
  'settings.posture.label.avatars': 'Avatars loaded from external servers',
  'settings.posture.label.relayDiscovery': 'Profile lookups on other people’s relays',
  'settings.posture.label.preview': 'Message previews in the list',
  'settings.posture.label.notificationText': 'Message text in notifications',
  'settings.posture.label.pushAll': 'Notifications from all identities',
  'settings.posture.label.atRestOff': 'Local data unencrypted on this device',
  'settings.posture.label.atRestDegraded':
    'Local encryption on but not unlocked: data in the clear',
  'settings.posture.label.thirdPartyMedia': 'Public media on a third-party server',
  'settings.posture.label.callsAnyone': 'Anyone can make your device ring',
  'settings.posture.label.callsIp': 'Network address visible to the people you call',

  // ── Notifiche ─────────────────────────────────────────────────────────────
  'settings.notifications.title': 'Notifications',
  'settings.notifications.unsupported': 'Notifications are not supported in this browser.',
  'settings.notifications.denied':
    'Notifications are blocked. To enable them, change the permissions in your browser settings.',
  'settings.notifications.request': 'Ask for notification permission',
  'settings.notifications.messages': 'Message notifications',
  'settings.notifications.preview.title': 'Message text in notifications',
  'settings.notifications.preview.on': 'The message shows on the lock screen.',
  'settings.notifications.preview.off': 'The notification says only “New message”.',

  // ── Utenti bloccati ───────────────────────────────────────────────────────
  'settings.blocked.title': 'Blocked users',
  'settings.blocked.note': 'Blocking is local to this device and is not published to relays.',
  'settings.blocked.unblock': 'Unblock',

  // ── Debug NIP-46 ──────────────────────────────────────────────────────────
  'settings.nip46.title': 'NIP-46 debug',
  'settings.nip46.copy': 'Copy log',
  'settings.nip46.copied': 'Copied!',
  'settings.nip46.clear': 'Clear',
  'settings.nip46.empty': 'No logs. Send a message to capture the NIP-46 trace.',
  'settings.nip46.note':
    'Live log of the signer operations. Newest on top. Send a message, then copy the trace below.',

  // ── Appearance ───────────────────────────────────────────────────────────
  'settings.appearance.title': 'Appearance',
  'settings.appearance.chatPattern.title': 'Subtle chat background pattern',
  'settings.appearance.chatPattern.desc':
    'Light dot texture over the conversation canvas while preserving AMOLED black in dark mode.',

  // ── Privacy ───────────────────────────────────────────────────────────────
  'settings.privacy.whatOthersKnow.title': 'What other people can learn',
  'settings.privacy.whatOthersKnow.subtitle':
    'Information that leaves this device towards other people or external servers.',

  'settings.privacy.avatars.title': 'Load avatars from external URLs',
  'settings.privacy.avatars.on': 'The server hosting the image sees your network address.',
  'settings.privacy.avatars.off': 'No external server is contacted for images.',
  'settings.privacy.avatars.why':
    'A remote avatar is an image downloaded from the server of whoever published it: when you open a chat, that server records your IP address and the time. When off, external avatars are not loaded and an initial appears instead.',

  'settings.privacy.relayDiscovery.title': 'Look up profiles on other people’s relays',
  'settings.privacy.relayDiscovery.on':
    'Flectos also contacts the relays other users announce.',
  'settings.privacy.relayDiscovery.off': 'Flectos uses only the relays you already know.',
  'settings.privacy.relayDiscovery.why':
    'To load a profile, Flectos may query the relays that person announces in their NIP-65. Anyone wanting to detect your IP address can announce a relay they control: all it takes is for you to open their chat. When off, only known relays are used. Message delivery does not change either way.',

  'settings.privacy.onRelays.title': 'What goes to relays',
  'settings.privacy.onRelays.subtitle':
    'Always encrypted and readable only by you. It is what lets you find the same things on your other devices.',

  'settings.privacy.contacts.title': 'Contacts',
  'settings.privacy.contacts.switch': 'Sync contacts',
  'settings.privacy.contacts.synced': 'Synced.',
  'settings.privacy.contacts.localOnly': 'Stays on this device only.',
  // Qui il testo parla ESPLICITAMENTE della lista pubblicata (NIP-51
  // kind:30000): è il caso in cui il glossario vuole `contact list` e non
  // `contacts`.
  'settings.privacy.contacts.why':
    'Publishes an encrypted contact list (NIP-51 kind:30000). It does not use Nostr’s public contact list: your social graph does not become readable by anyone.',

  'settings.privacy.nicknames.title': 'Nicknames',
  'settings.privacy.nicknames.switch': 'Sync nicknames',
  'settings.privacy.nicknames.synced': 'Synced.',
  'settings.privacy.nicknames.localOnly': 'Stays on this device only.',
  'settings.privacy.nicknames.why':
    'Publishes an encrypted map of nicknames (NIP-78). When you turn it on it merges the local ones with those already synced, instead of overwriting them.',

  'settings.privacy.blocklist.title': 'Blocked list',
  'settings.privacy.blocklist.switch': 'Sync the blocked list',
  'settings.privacy.blocklist.synced': 'Synced.',
  'settings.privacy.blocklist.localOnly': 'Stays on this device only.',
  // «postura di privacy» non si traduce alla lettera (GLOSSARIO, bivio 2):
  // `privacy posture` è gergo da auditor. Riformulato.
  'settings.privacy.blocklist.why':
    'Publishes your encrypted block list (NIP-51 kind:10000). With strict privacy settings you may prefer that not even an encrypted list exists on relays: in that case leave it off.',

  'settings.privacy.deviceOnly.title': 'On this device only',
  'settings.privacy.preview.title': 'Message previews in the list',
  'settings.privacy.preview.on':
    'Anyone looking at the screen reads the last message without opening the chat.',
  'settings.privacy.preview.off': 'The last message appears as •••',

  // FL-06: cifratura at-rest accesa ma NON sbloccata. Il testo deve dire tre cose:
  // che i dati non stanno andando in chiaro, che c'e' una coda, e che si puo'
  // ritentare. Il chiaro resta possibile, ma come scelta esplicita.
  'settings.privacy.atRestDegraded.title': 'Encryption is on but locked',
  'settings.privacy.atRestDegraded.body':
    'This device cannot unlock the at-rest key right now. Messages and group keys stay pending: they are NOT being written here in the clear. The queue is held only in memory and is lost when you reload, close, or sign out of the app.',
  'settings.privacy.atRestDegraded.queued': {
    zero: 'Nothing waiting',
    one: '{count} write waiting',
    other: '{count} writes waiting',
  },
  'settings.privacy.atRestDegraded.reason': 'Reason: {reason}',
  'settings.privacy.atRestDegraded.retry': 'Try again',
  'settings.privacy.atRestDegraded.retrying': 'Trying…',
  'settings.privacy.atRestDegraded.plaintext': 'Save in the clear',
  'settings.privacy.atRestDegraded.plaintextWhy':
    'Use it only if the signer keeps failing: it lowers the protection for this session.',
  'settings.privacy.encryptRemote.title': 'Encrypt data with an external signer too',
  'settings.privacy.encryptRemote.on':
    'On. It asks the signer for a confirmation at startup.',
  'settings.privacy.encryptRemote.off': 'Local data is in the clear on this device.',
  'settings.privacy.encryptRemote.why':
    'Encrypts messages and metadata in IndexedDB with a key kept encrypted by your NIP-07 or NIP-46 signer. When you turn it off, the data is converted back to the clear: anyone with access to the device can read it without the signer.',

  'settings.privacy.wipe.title': 'Delete the local data of this identity',
  'settings.privacy.wipe.description':
    'Messages, groups, group keys, invites and call history saved on this device.',
  'settings.privacy.wipe.why':
    'Logging out leaves the data in place so it does not have to be downloaded again when you come back. This action really removes it. Messages and groups are rebuilt from relays the next time you sign in; call history is not, it is local only. The identity and the key are not touched.',
  'settings.privacy.wipe.confirm':
    'Delete messages, groups and call history saved on this device?\n\nThe identity stays. Messages and groups are rebuilt from relays; call history is not.',
  'settings.privacy.wipe.busy': 'Deleting…',
  'settings.privacy.wipe.done': 'Local data deleted.',
  'settings.privacy.wipe.failed': 'Deletion failed.',

  'settings.privacy.export.title': 'Download the data we keep about you',
  'settings.privacy.export.description':
    'NIP-05 names, subscriptions, list of uploaded files, notification devices.',
  'settings.privacy.export.why':
    'This is the data on our servers, different from the backup (which exports your encrypted local data). Messages are not there because we have never had them in the clear.',
  'settings.privacy.export.button': 'Download',
  'settings.privacy.export.busy': 'Preparing…',
  'settings.privacy.export.done': 'Export downloaded.',
  'settings.privacy.export.failed': 'Export failed.',

  'settings.privacy.accountDelete.title': 'Delete the data we keep about you',
  'settings.privacy.accountDelete.description':
    'Irreversible. NIP-05 names are revoked and active subscriptions removed, with no refund.',
  'settings.privacy.accountDelete.why':
    'Removes from our servers the name register, subscriptions (payment references included), uploaded files and notification devices. Your Nostr identity and your messages are not involved: they were never ours. Before proceeding, a copy is downloaded for you.',
  'settings.privacy.accountDelete.confirm':
    'Delete everything the Flectos servers keep about you?\n\nNIP-05 names are REVOKED and active subscriptions removed, with no refund. This cannot be undone.\n\nA final copy of the data will be downloaded.',
  // Un solo conteggio per chiave: i quattro numeri stanno tutti nella stessa
  // frase, così non si concatena niente (GLOSSARIO §7.2).
  'settings.privacy.accountDelete.done':
    'Account data removed: {names} names revoked, {subs} subscriptions, {files} file ownerships, {devices} devices. Final copy downloaded.',
  'settings.privacy.accountDelete.failed': 'Deletion failed.',
  'settings.privacy.accountDelete.cleanupPending': 'Account data removed: {names} names revoked, {subs} subscriptions, {files} file ownerships, {devices} devices. Physical removal of unshared files is queued and has not been confirmed yet. Final copy downloaded.',
  'settings.privacy.accountDelete.cleanupBlocked': 'Account data removed: {names} names revoked, {subs} subscriptions, {files} file ownerships, {devices} devices. Physical file removal is queued, but the cleanup service is not configured. Contact support. Final copy downloaded.',

  // ── Media (tab Storage) ───────────────────────────────────────────────────
  'settings.media.title': 'Media',
  'settings.media.compress.title': 'Compress photos before sending',
  'settings.media.compress.on':
    'Resizes photos up to 1920 px (JPEG) and removes EXIF/GPS metadata before encryption (GIFs and files stay untouched).',
  'settings.media.compress.off':
    'Off: photos are sent at original resolution; EXIF/GPS metadata is still removed by default (you can send the intact original in the preview).',
  'settings.media.compress.switch': 'Compress photos before sending',
  'settings.media.upload.label': 'Server for public media',
  'settings.media.upload.note':
    'Group photos and avatars go up [[in the clear]]. Chat attachments do not: those are encrypted and go to Blossom.',
  'settings.media.blossom.label': 'Blossom server',
  'settings.media.blossom.note':
    'End-to-end ENCRYPTED chat media (the server sees only ciphertext).',
  'settings.media.blossom.fallbackLabel': 'Fallback Blossom servers (BUD-03)',
  'settings.media.blossom.fallbackNote':
    'Used as download fallback when the primary server is unreachable, with SHA-256 verification. Published as kind:10063.',
  'settings.media.blossom.fallbackPlaceholder': 'https://blossom.example',
  'settings.media.blossom.fallbackAdd': 'Add',
  'settings.media.blossom.fallbackRemove': 'Remove',
  'settings.media.blossom.fallbackInvalid': 'Enter a valid public https:// server URL.',
  'settings.media.blossom.autoMirror': 'Auto-mirror uploads to fallback servers (BUD-04)',
  'settings.media.blossom.publishList': 'Publish server list (kind:10063)',
  'settings.media.blossom.published': 'Server list published ({count} relays).',
  'settings.media.blossom.publishFailed': 'Could not publish server list.',
  'settings.media.retention.label': 'Keep chat attachments for',
  'settings.media.retention.note':
    'After that period, attachments (sent and received) are deleted from the [[attachments]] folder of the Drive and from Blossom. The count starts from the message date.',
  'settings.media.retention.days': 'days',
  'settings.media.retention.never': 'Never',
  'settings.media.retention.note2':
    'Files uploaded directly to the Drive never expire. Move an attachment out of the [[attachments]] folder (“Keep in Drive”) to keep it forever.',

  // ── Spazio: uso e gestione dei blob ───────────────────────────────────────
  'settings.storage.heading': 'Storage',
  'settings.storage.error': 'Could not read storage usage.',
  'settings.storage.legend.other': 'Media/other',
  'settings.storage.upgrade': 'Get more storage',
  'settings.storage.free.title': 'Free up storage',
  'settings.storage.plan.free': 'Free plan',
  'settings.storage.plan.gbAnnual': '{gb} GB · annual',
  'settings.storage.plan.gbMonthly': '{gb} GB · monthly',

  'settings.storage.type.backup': 'Backup',
  'settings.storage.type.driveIndex': 'Drive index',
  'settings.storage.type.share': 'Share',
  'settings.storage.type.file': 'File / attachment',
  'settings.storage.manager.intro':
    'List of the blobs on your Blossom. The current [[Backup]] and [[Drive index]] are protected. Careful: “File / attachment” can be either a Drive file or media sent in a chat, so go by size and date (sort by [[date]] to group a Drive upload).',
  'settings.storage.manager.sort': 'Sort:',
  'settings.storage.manager.sortSize': 'Size',
  'settings.storage.manager.sortDate': 'Date',
  'settings.storage.manager.error': 'Could not read the blob list.',
  'settings.storage.manager.empty': 'No blobs here.',
  'settings.storage.manager.select': 'Select',
  'settings.storage.manager.inUse': '· in use',
  'settings.storage.manager.deleting': 'Deleting…',
  'settings.storage.manager.deleteSelected': 'Delete {count} · free {size}',
  'settings.storage.manager.selectPrompt': 'Select items to delete',
  'settings.storage.manager.deleteAll':
    'Delete everything (except backup and Drive index)',
  'settings.storage.manager.confirmDelete': {
    one: 'Delete {count} item ({size})? This cannot be undone.',
    other: 'Delete {count} items ({size})? This cannot be undone.',
  },
  'settings.storage.manager.confirmDeleteAll': {
    one: 'Delete EVERYTHING ({count} item, {size})?\n\nIncludes media sent and received in chats and Drive files. The current backup and Drive index are left intact. This CANNOT be undone.',
    other:
      'Delete EVERYTHING ({count} items, {size})?\n\nIncludes media sent and received in chats and Drive files. The current backup and Drive index are left intact. This CANNOT be undone.',
  },

  // ── Backup & Sync ─────────────────────────────────────────────────────────
  'settings.backup.heading': 'Backup & Sync',
  'settings.backup.ago.now': 'just now',
  'settings.backup.ago.minutes': {
    one: '{count} min ago',
    other: '{count} min ago',
  },
  'settings.backup.ago.hours': {
    one: '{count} h ago',
    other: '{count} h ago',
  },
  'settings.backup.ago.days': {
    one: '{count} d ago',
    other: '{count} d ago',
  },
  'settings.backup.unavailable.title': 'Backup not available right now',
  'settings.backup.unavailable.body':
    'The encryption key is not resolved yet (sign-in in progress or signer unreachable). Try again shortly: as soon as the canonical Drive key is available, backup turns on.',
  'settings.backup.lastTitle': 'Last backup',
  'settings.backup.never': 'never',
  'settings.backup.running': 'Backing up…',
  'settings.backup.now': 'Back up now',
  'settings.backup.first': 'Create the first backup',
  'settings.backup.restoring': 'Restoring…',
  'settings.backup.restore': 'Restore',
  'settings.backup.done': 'Backup complete · {size}',
  'settings.backup.quotaFull':
    'Storage full: the backup goes over the free plan (5 MiB).',
  'settings.backup.failed': 'Backup failed. Try again shortly.',
  // Due numeri, una frase: niente plurale concordato, che l'i18n di questo
  // progetto non può esprimere su due conteggi insieme (uno solo è `count`).
  'settings.backup.restored': 'Messages restored: {messages}. Groups restored: {groups}.',
  'settings.backup.noBackup': 'No backup found for this identity.',
  'settings.backup.newerVersion':
    'Backup created with a newer version: update the app to restore it.',
  'settings.backup.legacy':
    'v1 backup created by the other platform: update that app and create a new backup, then try again.',
  'settings.backup.otherIdentity':
    'This backup belongs to another identity: it cannot be restored here.',
  'settings.backup.undecryptable':
    'Backup not decryptable: no available key matches the one it was created with.',
  'settings.backup.restoreFailed': 'Restore failed. Try again shortly.',
  'settings.backup.auto.title': 'Automatic backup',
  'settings.backup.auto.subtitle': 'Every ~6 hours, if there are new conversations',
  'settings.backup.note':
    'The backup is encrypted on your device: the server sees only unreadable data. To restore it on another device or in the Android app, sign in with the [[same identity]]: the key is the canonical Drive key, shared across platforms.',

  // ── Inbox relay ───────────────────────────────────────────────────────────
  'settings.inbox.heading': 'Inbox relay',
  'settings.inbox.intro':
    'A personal relay with guaranteed retention: your messages stay available even if the other relays drop them.',
  'settings.inbox.unknown': 'Could not check the plan',
  'settings.inbox.unverifiable': 'Not verifiable',
  'settings.inbox.active': 'Active',
  'settings.inbox.inactive': 'Not active',
  'settings.inbox.plan.none': 'Not active',
  'settings.inbox.plan.plus': 'Plus',
  'settings.inbox.plan.plusAnnual': 'Plus · annual',
  'settings.inbox.plan.plusMonthly': 'Plus · monthly',
  'settings.inbox.plan.base': 'Base',
  'settings.inbox.plan.baseAnnual': 'Base · annual',
  'settings.inbox.plan.baseMonthly': 'Base · monthly',
  'settings.inbox.reason.hostMissing':
    'The inbox relay address is not configured on this device: retrying does not help, it has to be set again in Network → Inbox.',
  'settings.inbox.reason.failed':
    'Verification failed. The plan in our database is untouched: it is the verification that did not arrive.',
  'settings.inbox.reason.failedDetail':
    'Verification failed ({detail}). The plan in our database is untouched: it is the verification that did not arrive.',
  'settings.inbox.reason.unknownError': 'unknown error',
  'settings.inbox.stale': 'Status not up to date: the last check did not succeed.',
  'settings.inbox.receive.title': 'Receive on this relay',
  'settings.inbox.receive.note':
    'When you turn it off, messages go back to passing only through your relays: you do not lose the plan, but you lose the guaranteed retention and messages sent while you are offline can be lost.',
  'settings.inbox.receive.aria': 'Receive on the inbox relay',
  // FL-01: budget dei messaggi da SCONOSCIUTI. Il relay, quando lo spazio finisce,
  // elimina i piu' vecchi invece di rifiutare i nuovi: un limite visibile, con
  // l'azione di recupero. Stringhe corte, perche' stanno in una riga di stato.
  'settings.inbox.storage.title': "Encrypted message storage",
  'settings.inbox.storage.usage': '{used} MB of {budget} MB',
  'settings.inbox.storage.checking': 'Checking…',
  'settings.inbox.storage.evicted': {"one": "Previously removed automatically: {count} message", "other": "Previously removed automatically: {count} messages"},
  'settings.inbox.storage.note': "When storage is full, new messages are refused and existing history is preserved. Cleanup removes only messages this device can decrypt as coming from people outside its contacts. Your copies, groups and unclassifiable content are kept.",
  'settings.inbox.storage.action': 'Clear messages from strangers',
  'settings.inbox.storage.confirm': "Delete from this relay the decrypted messages from people outside this device's contacts?",
  'settings.inbox.storage.purging': 'Clearing…',
  'settings.inbox.storage.done': 'Deleted {count} messages',
  'settings.inbox.storage.failed': 'Could not clear the inbox. Try again.',
  'settings.inbox.url.note': 'Your relay URL (usable in other Nostr clients with NIP-42):',
  'settings.inbox.changePlan': 'Change plan / renew',
  'settings.inbox.activate': 'Activate inbox',

  // ── Chiamate ──────────────────────────────────────────────────────────────
  'settings.calls.receive.title': 'Receiving calls',
  'settings.calls.voice.title': 'Voice calls',
  'settings.calls.voice.on': 'Your device can ring.',
  'settings.calls.voice.off': 'Incoming calls are ignored with no answer at all.',
  'settings.calls.voice.why':
    'When off, not even a rejection is sent: whoever calls you receives nothing, so they cannot infer that you are online. That is why a silent rejection is different from an explicit one.',
  'settings.calls.video.title': 'Video calls',
  'settings.calls.video.on': 'You can start and receive video.',
  'settings.calls.video.off':
    'The camera is never requested. Anyone calling you on video reaches you as a voice call.',
  'settings.calls.who.title': 'Who can call you',
  'settings.calls.who.contacts':
    'Calls from people not in your contacts are silently ignored.',
  'settings.calls.who.everyone':
    'Anyone who knows your public key can make your device ring.',
  'settings.calls.who.why':
    'Making a device ring is already information: a quick answer or a rejection tells that the person is online and awake. With “contacts only”, strangers receive nothing, not even a rejection.',
  'settings.calls.who.contactsButton': 'Contacts',
  'settings.calls.who.everyoneButton': 'Anyone',

  'settings.calls.address.title': 'Your network address',
  'settings.calls.address.subtitle':
    'Calling someone reveals where you are, including the address on your local network, unless the call goes through a relay.',
  'settings.calls.hideStrangers.title': 'Hide it from people not in your contacts',
  'settings.calls.hideStrangers.switch':
    'Hide my address from people not in my contacts',
  'settings.calls.hideStrangers.noRelay': 'No relay available: all calls are direct.',
  'settings.calls.hideStrangers.direct':
    'With saved contacts the connection stays direct and faster.',
  'settings.calls.hideStrangers.allDirect': 'All calls are direct.',
  'settings.calls.hideStrangers.why':
    'The address leaves the moment you call, before the other person even answers, and it cannot be called back. Having it automatic towards strangers avoids having to remember it every time. Without an available relay the option has no effect: the call still goes out, but direct.',
  'settings.calls.hideAlways.title': 'Always hide it',
  'settings.calls.hideAlways.switch': 'Always hide my address',
  'settings.calls.hideAlways.on':
    "Even with saved contacts. Connection a little slower. If the server doesn't respond, the call stops and asks you what to do.",
  'settings.calls.hideAlways.off': 'With saved contacts the connection stays direct.',
  'settings.calls.reason.plan': 'Requires the Calls plan, or your own TURN server.',
  'settings.calls.reason.offline': 'Relay server unreachable right now.',
  'settings.calls.reason.none': 'No relay server configured in this environment.',
  'settings.calls.relay.title': 'Relay',
  'settings.calls.upgrade.body':
    'Calls already work. With the [[Calls]] plan you unlock the Flectos relay: they connect even behind the most closed networks, and you can hide your address.',
  'settings.calls.upgrade.seePlans': 'See plans',
  'settings.calls.relayInUse.title': 'Relay in use',
  'settings.calls.relayInUse.override': 'Your TURN server.',
  'settings.calls.relayInUse.flectos': 'Flectos relay.',
  'settings.calls.relayInUse.none': 'None, STUN only.',
  'settings.calls.turn.title': 'Personal TURN server',
  'settings.calls.turn.none': 'None, the Flectos relay is used.',
  'settings.calls.turn.urlPlaceholder': 'turns:example.com:5349',
  'settings.calls.turn.userPlaceholder': 'user',
  'settings.calls.turn.passwordPlaceholder': 'password',
  'settings.calls.turn.saved': 'Saved!',
  'settings.calls.turn.note':
    'The relay server sees who you talk to and for how long, never the content: audio and video are end-to-end encrypted. The credentials stay on this device.',

  // ── Relay ─────────────────────────────────────────────────────────────────
  'settings.relays.section': 'Relay',
  'settings.relays.add': 'Add relay',
  'settings.relays.addButton': 'Add',
  'settings.relays.error.scheme': 'The URL must start with wss://',
  'settings.relays.error.duplicate': 'Relay already present',
  'settings.relays.active': {
    one: 'Active relay ({count})',
    other: 'Active relays ({count})',
  },
  'settings.relays.reset': 'Reset to defaults',
  'settings.relays.cannotRemove': 'You must keep at least one relay',
  'settings.relays.remove': 'Remove',
  'settings.relays.removeAria': 'Remove relay',
  'settings.relays.retentionDays': '{count} d',

  // ── Notifiche push ────────────────────────────────────────────────────────
  'settings.push.title': 'Push notifications (app closed)',
  'settings.push.subtitle':
    'Notifies you of new messages even when the app is closed. The push is empty: the server sees nothing.',
  'settings.push.error.activate':
    'Could not enable push (permission denied or service unavailable).',
  'settings.push.error.generic': 'The operation failed. Try again.',
  'settings.push.all.title': 'Notifications from all identities',
  'settings.push.all.on':
    'The notification server understands that your identities are the same person.',
  'settings.push.all.off': 'You only get notifications for the active identity.',
  'settings.push.all.why':
    'Linking the same push endpoint to several pubkeys tells the gateway that those identities share a device. It is the only place where separate identities become linkable by an outside observer.',
  'settings.push.all.note':
    'The other identities will start notifying after you have switched to them at least once: the registration must be signed with their key.',
  'settings.push.test.action': 'Send test notification (in 5s)',
  'settings.push.test.sending': 'Scheduling test…',
  'settings.push.test.scheduled': 'Test scheduled in 5s: you can close or background the app now.',
  'settings.push.test.failed': 'Could not send test notification. Try toggling notifications off and on.',

  // ── Info: identità, garanzie, sostegno ────────────────────────────────────
  'settings.identity.title': 'Your identity',
  'settings.identity.publicKey': 'Public key',
  'settings.identity.copyPublicKey': 'Copy the public key',
  'settings.identity.inviteLink.title': 'Personal invite link',
  'settings.identity.inviteLink.desc': 'Send this link to a friend so they can open Flectos and start chatting with you in one tap.',
  'settings.identity.inviteLink.action': 'Share link',
  'settings.identity.inviteLink.copied': 'Link copied',
  'settings.identity.inviteLink.shareText': 'Chat with me privately on Flectos',
  'settings.identity.login.title': 'How you sign in',
  'settings.identity.login.nip07':
    'Browser extension (NIP-07). The private key never enters Flectos.',
  'settings.identity.login.nip46':
    'Remote signer (NIP-46). The private key stays in your bunker.',
  'settings.identity.login.local': 'Key on this device. It is never sent to anyone.',
  'settings.protected.title': 'What is protected anyway',
  'settings.protected.subtitle': 'Guarantees that depend on no setting.',
  'settings.protected.messages.title': 'Messages and calls',
  'settings.protected.messages.body':
    'End-to-end encrypted. Relays see only an envelope: not the text, not who writes to whom.',
  'settings.protected.attachments.title': 'Attachments',
  'settings.protected.attachments.body':
    'Encrypted on this device before they leave. The storage server keeps bytes it cannot read.',
  'settings.protected.identity.title': 'Identity',
  'settings.protected.identity.body':
    'No phone number, no email. Your identity is a key, and you generate it.',
  'settings.support.title': 'Support Flectos',
  'settings.support.body':
    'Flectos is free and has no ads. If it is useful to you, you can support it with a few sats over Lightning.',
  'settings.support.button': 'Support with sats',

  // ── Avviso «disponibile in un'altra lingua» ───────────────────────────────
  // UNA chiave con segnaposto, non una matrice N×(N-1) di frasi: il nome della
  // lingua arriva da `LOCALE_LABELS` (endonimo, mai tradotto) e il resto è la
  // frase nella lingua corrente. Con una terza lingua non si aggiunge niente.
  'langBanner.alsoAvailable': 'This page is also available in {language}.',
  'langBanner.switch': 'Switch to {language}',
  'langBanner.dismiss': 'Dismiss',

  // ── Messaggi di errore condivisi ───────────────────────────────────────────
  // Un messaggio prodotto dallo stesso percorso in più moduli vive in UNA chiave
  // sola. «Nessun relay configurato.» compariva in SEI file: sei copie della
  // stessa frase sono sei traduzioni da tenere allineate, e prima o poi una
  // resta indietro.
  'errors.noRelay': 'No relay configured.',
  'errors.unknown': 'unknown error',
  'errors.http': 'Error {status}',
  'errors.noRelayAccepted.backupPointer': 'No relay accepted the backup pointer.',
  'errors.noRelayAccepted.drivePointer': 'No relay accepted the drive pointer.',
  'errors.noRelayAccepted.contacts': 'No relay accepted the contact list.',
  'errors.noRelayAccepted.mute': 'No relay accepted the mute list.',
  'errors.noRelayAccepted.nicknames': 'No relay accepted the nicknames.',
  'errors.noRelayAccepted.profile': 'No relay accepted the profile update.',
  'errors.workerNotLoaded': 'CryptoWorker not loaded (reload the page)',

  // ── Notifiche di sistema ───────────────────────────────────────────────────
  // Finiscono sulla SCHERMATA DI BLOCCO di un telefono: sono fra i pochi testi
  // che si leggono senza aprire l'app.
  'notifications.newMessage': 'New message',
  'notifications.incomingCall': 'Incoming call',
  'notifications.incomingVideoCall': 'Incoming video call',
  'notifications.missedCall': 'Missed call',

  // ── Chiamate ───────────────────────────────────────────────────────────────
  // I tre messaggi di `mediaErrorMessage` sono composti da frammenti, e i
  // frammenti sono chiavi a loro volta: `{device}` cambia POSTO fra le lingue
  // («manca il microfono» / «the microphone is missing»), ed è esattamente il
  // motivo per cui una frase non si concatena.
  'calls.media.denied': 'permission denied. Allow access {device} {remedy}',
  'calls.media.missing': 'no device available: {device} is missing.',
  'calls.media.busy': 'another application is already using {device}.',
  'calls.media.toMic': 'to the microphone',
  'calls.media.toMicCam': 'to the microphone and the camera',
  'calls.media.toCam': 'to the camera',
  'calls.media.theMic': 'the microphone',
  'calls.media.theMicCam': 'the microphone or the camera',
  'calls.media.theCam': 'the camera',
  'calls.media.remedyStart': 'from the icon to the left of the address, then reload the page.',
  'calls.media.remedyInCall': 'from the icon to the left of the address, then try again.',
  'calls.error.signalUndelivered': 'signal not delivered to any relay',
  'calls.error.offerNeedsSdp': 'fromIncomingOffer requires a 25050 with SDP',
  'calls.error.acceptFailed': 'Could not accept the call: {reason}',
  'calls.error.cameraOff': 'Camera not enabled: {reason}',
  'calls.error.micLost': 'Microphone interrupted, the other person cannot hear you: {reason}',
  'calls.error.renegotiationFailed': 'Renegotiation failed: {reason}',
  'calls.error.renegotiationUnsuccessful': 'Renegotiation did not succeed: {reason}',
  'calls.error.mediaNotReady': 'call closed before the media was ready',
  'calls.error.connectionLost': 'Connection lost',
  'calls.error.connectionNotEstablished': 'Connection not established',
  'calls.error.noPublicPath': 'Incompatible network: the STUN server is not responding, so there is no public address to give the other person. This is usually caused by a network or firewall block.',
  'calls.error.recoveryFailed': 'Connection recovery failed: {reason}',
  'calls.error.alreadyInCall': 'There is already a call in progress.',
  'calls.error.startFailed': 'Could not start the call: {reason}',
  'calls.notReady':
    'Calls are not ready yet: the connection to the relays is starting. Try again in a few seconds.',

  // ── Drive, allegati, backup ────────────────────────────────────────────────
  'drive.error.manifestUnreadable': 'manifest check: blob unreadable ({status})',
  'drive.error.manifestVerifyFailed':
    'manifest check: decryption or validation failed after the upload',
  'drive.error.keyMissing': 'Drive unavailable: key missing.',
  'drive.error.downloadFailed': 'download failed',
  'drive.error.readOnly':
    'Drive is read-only: the manifest did not load. Nothing is uploaded, so the existing files are not overwritten.',
  'drive.error.manifestSaveFailed': 'manifest save failed',
  'drive.error.shareLinkInvalid': 'Invalid sharing link.',
  'drive.error.shareInvalid': 'Invalid sharing.',
  'drive.error.shareNotFound': 'Share not found or revoked.',
  'backup.error.keyMissing': 'Backup unavailable: encryption key missing.',
  'backup.error.restoreKeyMissing': 'Restore unavailable: encryption key missing.',

  // ── Accesso, chiavi, identità ──────────────────────────────────────────────
  'auth.error.prfUnsupported':
    'Biometric unlock is not available here: the passkey is not present or synced on this device (and it does not travel over a QR code or “use another device”). Sign in with the nsec and enable the passkey from Settings on THIS device, or use a device where the passkey is already synced (same iCloud/Google account).',
  'auth.error.passkeyMismatch': 'The passkey does not match the selected account',
  'auth.error.keyInconsistent': 'Decrypted key is inconsistent',
  'auth.error.nip46ResponseMismatch': 'The signer returned an event different from the one requested ({campo}). Signing cancelled.',
  'auth.error.passkeyIdentityUnknown': 'Could not determine the passkey identity',
  'auth.error.keyBackupMissing': 'Key backup not found, register the passkey again',
  'auth.error.dbKeyInvalid': 'Invalid DB key (expected 32 hex bytes)',
  'auth.error.formatInvalid': 'Invalid format',
  'auth.error.privKeyCorrupted': 'Corrupted private key: wrong length',
  'auth.error.noNostrExtension': 'No Nostr extension found',
  'auth.error.pubkeyFromExtensionInvalid':
    'Invalid pubkey received from the extension (expected 64 hex characters)',
  'auth.error.dbOpenTimeout': 'no response after {seconds}s (another Flectos tab open?)',
  'auth.error.keyNotSet': 'Key not set',

  // ── NIP-05: validazione del nome ───────────────────────────────────────────
  'nip05.validate.nameRequired': 'Enter a name.',
  'nip05.validate.tooShort': 'At least {min} characters.',
  'nip05.validate.tooLong': 'At most {max} characters.',
  'nip05.validate.charset': 'Lowercase letters, digits, - and _ only.',

  // ── Posizione condivisa ────────────────────────────────────────────────────
  'location.precision.exact': 'Exact',
  'location.precision.approx': 'Approximate',
  'location.precision.city': 'City',

  // ── Cambio di identità di un contatto ──────────────────────────────────────
  // `{fields}` è un elenco già composto, e il verbo si accorda col numero: in
  // italiano «È cambiato» / «Sono cambiati», in inglese la stessa forma regge
  // uno e molti, quindi `one` e `other` coincidono di proposito.
  'identity.field.nome': 'the name',
  'identity.field.foto': 'the profile picture',
  'identity.field.nip05': 'the verified identifier',
  'identity.change': {
    one: 'Change detected in {fields}.',
    other: 'Change detected in {fields}.',
  },
  'identity.change.and': ' and ',

  // ── Schermata di errore fatale ─────────────────────────────────────────────
  // L'ultima cosa che un utente vede prima che l'app smetta di funzionare.
  'app.fatal.globalError': 'Global error',
  'app.fatal.reactError': 'React error',
  'app.fatal.unhandledRejection': 'Unhandled error',
  'app.fatal.reload': 'Reload app',
  'app.fatal.safariDocUrl':
    '(Safari reports the document URL, so the real source may be a JS bundle)',

  // ── Rete, media, NIP-46 ────────────────────────────────────────────────────
  'relay.error.invalidUrl': 'Invalid relay URL: wss://<hostname> required',
  'nostr.error.noAuthSigner': 'no AUTH signing method available',
  'nostr.error.publishFailed': 'Publish failed on all relays: {errors}',
  'nostr.error.noDmRelayList': 'no kind:10050',
  'nostr.delivery.noDmRelay': 'no DM relay found',
  'nostr.delivery.discoveryFailed': 'discovery failed: {reason}',
  'nostr.error.callSignalingFailed': 'Call signalling not published on any relay: {errors}',
  'nostr.error.nip46SessionInactive': 'NIP-46 session not active, sign in again',
  'nostr.error.nip07Unavailable': 'NIP-07 extension not available',
  'nostr.error.atRestLocked': 'At-rest encryption not unlocked: try again later',
  'nostr.error.atRestKeyUnrecoverable':
    'At-rest DB key not recoverable right now (signer or relays unavailable): no new key generated, will retry on next start',
  'nostr.error.driveKeyUnknown':
    'Existing Drive with a key this remote login cannot know: no escrow generated (anti-shadowing)',
  'nostr.inbox.resumedFromPublishedList': 'inbox resumed from your published relay list',
  'blossom.auth.upload': 'Upload encrypted media',
  'blossom.auth.delete': 'Delete blob',
  'blossom.auth.list': 'List blobs',
  'blossom.error.uploadFailed': 'Blossom upload failed: {status} - {body}',
  'blossom.error.deleteFailed': 'Blossom delete failed: {status} - {body}',
  'blossom.error.listFailed': 'Blossom list failed: {status} - {body}',
  'blossom.error.noValidUrl': 'Blossom response without a valid URL: {body}',
  'nip96.error.uploadFailed': 'Upload failed: {status} - {body}',
  'nip96.error.invalidFileUrl': 'Invalid file URL returned by the server: {url}',
  'nip96.error.noUrlInResponse': 'Server response does not contain a valid URL. Body: {body}',
  'media.error.downloadFailed': 'Media download failed: {status}',
  'media.error.integrityFailed':
    'Media integrity check failed: the file does not match the hash in the message',
  'media.error.tooLarge': 'The attachment exceeds the 100 MiB limit.',
  'media.error.invalidKey': 'Invalid attachment encryption metadata.',
  'crypto.error.blobTooShort': 'encrypted blob too short',

  // ── Errori che nascono fuori dai componenti ───────────────────────────────
  // Il worker di crypto non conosce la lingua: manda un codice, e la frase
  // si compone qui. Vedi `lib/crypto/workerClient.ts`.
  'crypto.noKeyInMemory': 'No key loaded in the worker.',

  'errors.callStoreNotConfigured': 'Calls are not configured on this device.',

  'drive.folder.attachments': 'Chat attachments',

  // ── Landing pubblica ──────────────────────────────────────────────────────
  // È la pagina che un motore di ricerca indicizza e che decide se Flectos
  // viene capito in dieci secondi. Qui la traduzione è ADATTATA, non letterale
  // (GLOSSARIO-i18n.md §3, "Voce inglese"): l'inglese nativo è più diretto e
  // asciutto dell'italiano, e un invito all'azione tradotto parola per parola
  // si riconosce subito.
  //
  // I FATTI non si toccano: NIP citati, limiti dichiarati ("non puoi scrivere a
  // chi usa WhatsApp"), assenza di date promesse e stato reale delle app
  // restano quelli. Adattare la voce non è ammorbidire le scomode.
  //
  // Niente trattino lungo, in nessuna delle due lingue (GLOSSARIO §4.1).
  'landing.skipToContent': 'Skip to content',
  'landing.betaBadge': 'Beta',

  'landing.nav.main': 'Main',
  'landing.nav.features': 'Benefits',
  'landing.nav.preview': 'Preview',
  'landing.nav.platforms': 'Platforms',
  'landing.nav.faq': 'FAQ',
  'landing.nav.howItWorks': 'How it works',
  'landing.nav.openApp': 'Open Flectos',
  'landing.nav.donate': 'Support',

  'landing.hero.badge': 'Beta · Working today and improving every day',
  'landing.hero.titleLead': 'Chat, call and share.',
  'landing.hero.titleAccent': 'Just between you.',
  'landing.hero.body':
    'Your messages, voice notes, calls, and files are locked on your device before they leave. No phone number, no email, no ads, and no tracking.',
  'landing.hero.ctaPrimary': 'Open Flectos',
  'landing.hero.ctaSecondary': 'Download for Android & Desktop',
  'landing.hero.microcopy': 'Free to use · No phone number or email · No install needed',
  'landing.hero.orbAlt': 'Sculptural violet glass orbital emblem with a floating chat bubble and shield',
  'landing.hero.floatChipTitle': 'Private by default',
  'landing.hero.floatChipSub': 'Locked on your device',

  'landing.benefits.eyebrow': 'Every day',
  'landing.benefits.title': 'Everything you need, made simpler and calmer.',
  'landing.benefits.sub':
    'Familiar everyday messaging with thoughtful privacy controls built right in.',
  'landing.benefits.chat.title': 'Chats, groups, and voice notes',
  'landing.benefits.chat.body':
    'Talk one-to-one or in private groups where you approve unknown invites. Send voice notes with pause, resume, and playback speed control, pin key messages, save drafts on your device, and keep stranger requests separate.',
  'landing.benefits.chat.alt': 'Minimal 3D frosted-glass chat bubbles with rounded voice waveform bars',
  'landing.benefits.calls.title': 'Voice and video calls',
  'landing.benefits.calls.body':
    'Call contacts directly with voice or video and switch between the two mid-call. Allow calls only from saved contacts with silent rejection, keep a synced call list, and hide your network address when you need extra privacy.',
  'landing.benefits.calls.alt': 'Minimal 3D handset and frosted-glass camera lens inside a soft emerald ring',
  'landing.benefits.drive.title': 'Files, photos, and personal Drive',
  'landing.benefits.drive.body':
    'Share photos and documents locked before upload. Location and hidden camera details are automatically stripped from photos by default. Organize files in folders, share private links, and back up your chats across devices.',
  'landing.benefits.drive.alt': 'Minimal 3D translucent violet folder holding blank glass sheets with a matte padlock',
  'landing.benefits.access.title': 'Simple access and verified contacts',
  'landing.benefits.access.body':
    'Start in seconds with no registration form. Unlock with a Passkey, keep separate accounts cleanly isolated, confirm you are talking to the right person with a QR code, and get notified if a contact changes profile details.',
  'landing.benefits.access.pill1': 'Passkey sign-in',
  'landing.benefits.access.pill2': 'QR identity check',
  'landing.benefits.access.pill3': 'Multiple accounts',
  'landing.benefits.access.pill4': 'Change alerts',

  'landing.preview.eyebrow': 'Real interface',
  'landing.preview.title': 'Take a look inside Flectos.',
  'landing.preview.sub':
    'Clean, fast, and familiar on light or dark mode — modeled directly on the live app.',
  'landing.preview.tabsLabel': 'App preview sections',
  'landing.preview.tab.chats': 'Chats',
  'landing.preview.tab.calls': 'Calls',
  'landing.preview.tab.drive': 'Drive',
  'landing.preview.windowTitle': 'Flectos',
  'landing.preview.privateBadge': 'Protected',
  'landing.preview.meName': 'Sara',
  'landing.preview.contact1': 'Anna',
  'landing.preview.contact2': 'Marco',
  'landing.preview.groupName': 'Family',
  'landing.preview.draftPrefix': 'Draft:',
  'landing.preview.draftBody': 'bringing dessert…',
  'landing.preview.savedName': 'Saved messages',
  'landing.preview.savedSub': 'Notes just for you',
  'landing.preview.requestsChip': 'Requests · 2',
  'landing.preview.callsAll': 'All',
  'landing.preview.callsMissed': 'Missed',
  'landing.preview.callMissedLabel': 'Missed voice call',
  'landing.preview.callVideoLabel': 'Video call · 06:12',
  'landing.preview.verifiedBadge': 'Verified',
  'landing.preview.chatSubtitle': 'Private conversation',
  'landing.preview.pinnedLabel': 'Pinned:',
  'landing.preview.pinnedText': 'Dinner at 8 on Friday',
  'landing.preview.msg1': 'Are we still on for Friday evening?',
  'landing.preview.msg2': 'Yes! Sending the photo right now.',
  'landing.preview.photoClean': 'Photo sent · hidden details removed',
  'landing.preview.inputPlaceholder': 'Write a private message…',
  'landing.preview.callStatus': 'Connected · 04:18',
  'landing.preview.callBadgeProtected': 'Network address protected',
  'landing.preview.callBadgeContacts': 'Contacts only',
  'landing.preview.driveTitle': 'Personal Drive',
  'landing.preview.driveSub': 'Organized folders and private backups',
  'landing.preview.driveSearch': 'Search all folders…',
  'landing.preview.folder1': 'Attachments',
  'landing.preview.folder1Meta': 'From your chats',
  'landing.preview.folder2': 'Trip photos',
  'landing.preview.folder2Meta': '18 items',
  'landing.preview.file1': 'Itinerary.pdf',
  'landing.preview.file1Meta': 'Protected file',
  'landing.preview.shareTitle': 'Private share link',
  'landing.preview.shareBody': 'The unlock code stays inside the link itself and is never sent to storage.',
  'landing.preview.shareBadge': 'Private link',

  'landing.platforms.eyebrow': 'Platforms',
  'landing.platforms.title': 'Use Flectos wherever you are.',
  'landing.platforms.sub':
    'Start immediately in the browser, or install the dedicated Android and Desktop apps.',
  'landing.platforms.imageAlt': 'Minimal 3D trio of desktop monitor, laptop, and smartphone linked by a soft lavender arc',
  'landing.platforms.betaBanner':
    'Web, Android, and Desktop are all in Beta: ready for daily use and continuously improved.',

  'landing.platforms.web.title': 'Web',
  'landing.platforms.web.desc':
    'Open Flectos straight from any modern browser on phone or computer — zero installation required.',
  'landing.platforms.web.cta': 'Open in browser',
  'landing.platforms.web.iosSummary': 'On iPhone or iPad? Add to Home Screen',
  'landing.platforms.web.iosBody':
    'Open flectos.com in Safari to install it like an app with notifications. Note: on iPhone and iPad, incoming calls require the app to be open.',
  'landing.platforms.web.iosStep1': 'Open flectos.com in Safari.',
  'landing.platforms.web.iosStep2': 'Tap Share (square with arrow) at the bottom.',
  'landing.platforms.web.iosStep3': 'Tap Add to Home Screen, then confirm Add.',

  'landing.platforms.android.title': 'Android',
  'landing.platforms.android.desc':
    'Native app for modern Android phones (Android 8.0 and newer) with lock-screen calls, fingerprint lock, and flexible background notifications.',
  'landing.platforms.android.note':
    'Available via direct signed APK with in-app updates, our official FOSS F-Droid repository, and GitHub/Obtainium.',
  'landing.platforms.android.ctaPrimary': 'Open Android download page',
  'landing.platforms.android.ctaSecondary': 'All releases on GitHub',

  'landing.platforms.desktop.title': 'Desktop',
  'landing.platforms.desktop.desc':
    'Dedicated app for Linux, Windows, and macOS (Apple Silicon and Intel) that runs offline-first in the background with native notifications and system lock.',
  'landing.platforms.desktop.linuxNote': 'Linux: mark the downloaded file as executable and run it.',
  'landing.platforms.desktop.windowsNote': 'Windows (unsigned Beta): if a warning appears, click More info → Run anyway.',
  'landing.platforms.desktop.macosNote': 'macOS (unsigned Beta): System Settings → Privacy & Security → Open Anyway.',
  'landing.platforms.desktop.checksumNote':
    'Every release includes a verification code so you can confirm file integrity.',
  'landing.platforms.desktop.ctaPrimary': 'Download latest release',
  'landing.platforms.desktop.ctaSecondary': 'Source code on GitHub',

  'landing.trust.eyebrow': 'Trust & privacy',
  'landing.trust.title': 'Built to earn your trust — never to ask for it blindly.',
  'landing.trust.sub':
    'Your conversations stay between the people in them. No profiling, no advertising, and open source code anyone can inspect.',
  'landing.trust.imageAlt': 'Soft 3D frosted-glass shield enclosing a geometric violet and emerald key',
  'landing.trust.p1.title': 'Locked on your device',
  'landing.trust.p1.body':
    'Messages, photos, and files are protected before they ever leave your phone or computer.',
  'landing.trust.p2.title': 'Zero tracking',
  'landing.trust.p2.body':
    'No cookies, no analytics, no ads, and no phone number or email required to start.',
  'landing.trust.p3.title': 'Publicly verifiable',
  'landing.trust.p3.body':
    'All source code is open and auditable across Web, Android, and Desktop.',
  'landing.trust.techCta': 'Read how it works (technical page)',
  'landing.trust.privacyLink': 'Privacy Policy',
  'landing.trust.supportTitle': 'Support Flectos',
  'landing.trust.supportBody':
    'No ads, no data selling, and no mandatory plan. If Flectos helps you every day, you can support ongoing development with a voluntary tip.',
  'landing.trust.supportCta': 'Support the project',

  'landing.faq.eyebrow': 'Questions',
  'landing.faq.title': 'Clear answers before you start.',
  'landing.faq.q1': 'What does Beta mean?',
  'landing.faq.a1':
    'Web, Android, and Desktop all work today for daily chats, calls, and files. We label them Beta because we are still polishing rough edges and listening to feedback — updates arrive frequently.',
  'landing.faq.q2': 'Is Flectos free? Are there optional paid extras?',
  'landing.faq.a2':
    'Yes. Messaging, groups, direct voice and video calls, and an initial starter space for files are free with no ads. Optional extras — such as extra Drive storage, a personal always-on inbox, hiding your network address during calls, or a @flectos.com handle — are available on demand with no mandatory subscription.',
  'landing.faq.q3': 'Do I need a phone number or email? What if I lose my personal key?',
  'landing.faq.a3':
    'No phone number or email is needed. When you start, your device creates a personal key that belongs only to you. Because there is no central account database, we cannot reset a lost key — so save it safely when prompted, and optionally add a Passkey for easy sign-in.',
  'landing.faq.q4': 'Can I use Flectos on more than one device?',
  'landing.faq.a4':
    'Yes. Sign in with your personal key or Passkey across Web, Android, and Desktop. Your call history stays in sync, and you can enable protected backups to bring messages, groups, and settings over to a new device.',
  'landing.faq.q5': 'How are messages, photos, files, and drafts handled?',
  'landing.faq.a5':
    'Everything is locked on your device before leaving it. Hidden camera and location details are stripped from photos by default, drafts stay inside local protected storage on your device, and you can set automatic disappearing timers or remove your own messages from a chat (already copied messages on another device cannot be erased remotely).',
  'landing.faq.q6': 'How do I talk to someone and check they are really them?',
  'landing.faq.a6':
    'Share your personal invite link or QR code with friends and family — both sides need Flectos (or a compatible open app). Each contact has a unique verification code and QR you can compare in person, and Flectos alerts you if someone changes their name or profile picture.',

  'landing.footer.tagline': '© {year} Flectos · Open-source private messaging',
  'landing.footer.betaNote': 'Beta version working today and continuously improving across Web, Android, and Desktop.',
  'landing.footer.nav': 'Footer navigation',
  'landing.footer.colPlatforms': 'Platforms',
  'landing.footer.colProject': 'Project',
  'landing.footer.colLegal': 'Legal',
  'landing.footer.web': 'Web App (Beta)',
  'landing.footer.android': 'Android (Beta)',
  'landing.footer.desktop': 'Desktop (Beta)',
  'landing.footer.howItWorks': 'How it works',
  'landing.footer.privacy': 'Privacy',
  'landing.footer.terms': 'Terms',
  'landing.footer.security': 'Security',
  'landing.footer.githubWeb': 'Web on GitHub',
  'landing.footer.githubAndroid': 'Android on GitHub',
  'landing.footer.githubDesktop': 'Desktop on GitHub',

  // ── Pagine legali ─────────────────────────────────────────────────────────
  // Privacy, Termini e Sicurezza. Qui la traduzione è FEDELE, non adattata
  // (GLOSSARIO-i18n.md): dove l’italiano dice una cosa, l’inglese dice la
  // stessa, con la stessa forza e gli stessi limiti. Nessun miglioramento,
  // nessuna clausola ammorbidita.
  //
  // I tratti fra `[[...]]` sono elementi inline. Le pagine legali alternano
  // grassetto, frammenti di codice e collegamenti nella stessa frase, e `Trans`
  // accetta UN solo componente per i tratti: il testo del tratto decide come
  // renderlo (vedi i componenti in `components/legal/`). Il numero di marcatori
  // deve combaciare fra le lingue, e un test lo verifica.
  //
  // Nota di prevalenza: in caso di conflitto fa fede la versione italiana. È
  // una clausola obbligatoria di tutte e tre le pagine, non una riga di stile.
  'legal.skipToContent': 'Skip to content',
  'legal.nav.main': 'Main',
  'legal.draft':
    'This document is a [[draft]]: its content has been checked against how the service actually works, but it has not yet been reviewed by a lawyer.',
  'legal.lastUpdated': 'Last updated: {date}',
  'legal.backHome': '← Back to home',

  'legal.privacy.title': 'Privacy policy',
  'privacy.intro':
    'Flectos is a messaging client for the Nostr protocol, designed to collect [[as little data as possible]]. This page explains what happens to your data when you use the application, including the cases where [[some of your data reaches our servers]]: this happens if you buy a NIP-05 name, use blob storage, push notifications or the inbox relay. These are optional services: without them, you give our servers only the web traffic of any page.',
  'privacy.summary.title': 'In short',
  'privacy.summary.noPersonal':
    'We do not ask for or keep email addresses, phone numbers or real names.',
  'privacy.summary.noAccount':
    'We have no account: your identity is a cryptographic key pair.',
  'privacy.summary.noTracking':
    'We use no tracking cookies and no third-party analytics tools.',
  'privacy.summary.e2e':
    'Messages are end-to-end encrypted: we cannot read them.',
  'privacy.summary.paid':
    'Paid services (NIP-05, blob, calls, inbox) require some data on our servers: they are listed one by one below, with how long we keep them.',
  'privacy.device.title': 'Data processed on your device',
  'privacy.device.body':
    'Keys, messages, drafts, contacts, settings and cache are processed [[locally on your device]] (browser storage on the web or an SQLCipher database on the Android app). Photo EXIF and GPS metadata removal and encryption of every attachment also happen on your device before sending. This data is never sent to us in clear; deleting site data or uninstalling the app removes it.',
  'privacy.relays.title': 'Data that passes through relays',
  'privacy.relays.lead':
    'To deliver messages, Flectos publishes them to [[Nostr relays]]: independent servers, not run by Flectos, which you can choose and change yourself in settings. Private messages are encrypted (NIP-17/NIP-44), so relays see only encrypted data and not the content. Every relay has its own retention policy, over which Flectos has no control.',
  'privacy.relays.metadata':
    'Relays cannot read your messages, but they see [[who]] they are addressed to and [[when]]: addressing cannot be encrypted, because the relay needs it to deliver. On a relay your client authenticates to, which happens when the relay requests it, that information can be linked to your identity.',
  'privacy.calls.title': 'Calls',
  'privacy.calls.transport':
    'A call’s audio and video travel [[directly between the two devices]], encrypted, and do not pass through us. When a direct connection is not possible, which often happens behind certain networks, they go through a TURN server, which forwards encrypted packets without being able to read them but sees the IP addresses of both ends.',
  'privacy.calls.signature':
    'The part worth knowing is another: to make the other person’s phone ring, your client publishes a [[burst of events]] to relays, encrypted. The content stays unreadable, but the shape does not: a relay recognizes that it is a call, to whom, at what time and for how long it lasted. With messages this happens to a lesser extent, because they are sparse; a call leaves an unmistakable temporal signature.',
  'privacy.calls.mitigation':
    'If this concerns you, you can reduce the number of observers by removing from settings the relays you do not need: the call will be published to fewer servers. The cost is that some calls may not connect on the first attempt.',
  'privacy.key.title': 'Private key',
  'privacy.key.unrecoverable':
    'Your private key (nsec) is your only means of access and [[is not recoverable]]. Depending on the sign-in method it stays on your device, in a browser extension, in a remote signer of your choosing, or protected by biometrics (passkey). Flectos keeps no copy of it and cannot restore it if you lose it.',
  'privacy.key.biometric':
    '[[Biometric unlock]] works differently in the two clients, and the difference concerns your data. [[On the web]], an [[encrypted]] copy of the key is published to the relays you have configured: this is what lets you sign in from a new device with the passkey alone. Without your biometrics that copy is unusable, and nobody other than you can decrypt it, Flectos included. When you turn it off we request its deletion, but relays are independent services and are not bound to honor it. [[On the Android app]] nothing leaves the phone: the key stays in the system’s encrypted storage, protected by the Android Keystore, and is never published anywhere.',
  'acquisto.rinuncia':
    'I request that the service be [[activated immediately]] and I acknowledge that, once it is active, [[I lose the 14-day right of withdrawal]]. See the [[Terms of service]].',

  'privacy.controller.title': 'Data controller',
  'privacy.controller.body':
    'The controller of the data described on this page is [[{name}]]. Contact: {contact}. For requests about your rights, the address at the bottom of this page also remains valid.',
  'privacy.cookies.title': 'Cookies and tracking',
  'privacy.cookies.body':
    'Flectos uses no profiling cookies and no advertising trackers. Only the browser’s local storage needed for the app to work is used (for example the session and settings). No analytics tool is active, not even a first-party one.',
  'privacy.servers.title': 'What we process on our servers',
  'privacy.servers.intro':
    'The services below are optional. When you use them, the data listed here reaches infrastructure run by us (Cloudflare, see below). The “retention” column is what our systems actually do, not an intention.',
  'privacy.table.service': 'Service',
  'privacy.table.data': 'Data',
  'privacy.table.retention': 'Retention',
  'privacy.table.nip05.service': 'NIP-05 (paid name)',
  'privacy.table.nip05.data':
    'name, public key, status, expiry, payment transaction reference',
  'privacy.table.nip05.retention':
    'As long as the name is active. Unpaid reservations and expired grace windows are removed by periodic checks. Revoked names stay in the register as revoked, so that the address does not immediately become registrable by a stranger.',
  'privacy.table.plans.service': 'Subscriptions and payments',
  'privacy.table.plans.data':
    'public key, service, amount, Lightning transaction identifier',
  'privacy.table.plans.retention':
    'Unfinished reservations expire. Completed transactions stay as long as the account exists, and serve to know what you enabled and until when; deleting the account removes them with it. A Lightning identifier can be linked to the real transaction: it is the only point where your pseudonymous identity ties to a payment.',
  'privacy.table.blob.service': 'Blob storage (attachments, backup, Drive)',
  'privacy.table.blob.data':
    'files [[encrypted by your device]] (not readable by us, uploaded with a neutral name and type without the original filename), hash, size, owner, upload date',
  'privacy.table.blob.retention':
    'As long as the subscription is active. You can delete individual files from the app; on expiry or account deletion they are removed, unless they are shared with other owners (for them they stay).',
  'privacy.table.push.service': 'Push notifications',
  'privacy.table.push.data':
    'browser delivery address (or FCM token / UnifiedPush endpoint on Android), Web Push subscription encryption keys, public key',
  'privacy.table.push.retention':
    'As long as the subscription is valid. Removed on every new registration, on delivery errors or with account deletion. Notification contents are empty: just a wake-up signal.',
  'privacy.table.inbox.service': 'Inbox relay (optional)',
  'privacy.table.inbox.data': 'incoming messages [[encrypted]], time and size',
  'privacy.table.inbox.retention':
    'At most 90 days on the Base plan, up to 12 months on Plus; then they expire on their own. It serves to remove recipient metadata from third-party relays, not to add metadata of ours.',
  'privacy.table.reminders.service': 'Expiry reminders',
  'privacy.table.reminders.data': 'name, expiry, delivery outcome',
  'privacy.table.reminders.retention':
    'As long as the account exists. It serves to understand whether a notice arrived.',
  'privacy.table.abuse.service': 'Abuse prevention',
  'privacy.table.abuse.data':
    'request counters per public key and per IP address',
  'privacy.table.abuse.retention': '24 hours.',
  'privacy.legalBasis':
    'Legal basis: data of the services you have enabled, payment references included, is processed for performance of a contract (art. 6.1.b GDPR); anti-abuse counters for legitimate interest (art. 6.1.f), and that interest is protecting the infrastructure from use that wears it down at everyone else’s expense — without those counters a single key could saturate the service. No data is used for profiling or marketing.',
  'privacy.serverNoContent':
    'Message contents never pass through our servers, in any service: the inbox and blobs receive only ciphertext we cannot decrypt.',
  'privacy.processors.title': 'Who works for us (data processors)',
  'privacy.processors.cloudflare':
    '[[Cloudflare]], hosting of the app, D1 database, storage of encrypted blobs, inbox (Durable Objects), TURN servers for calls. It sees the IP addresses in web requests and the data above as our processor.',
  'privacy.processors.acinq':
    '[[ACINQ (phoenixd)]], the Lightning node that collects payments and keeps its own transaction ledger.',
  'privacy.processors.push':
    '[[Browser or system push services]] (Google/FCM, Mozilla, Apple, or the UnifiedPush distributor you choose on Android), they deliver the notification signal. The content is empty, they only see that your device received a wake-up from us.',
  'privacy.processors.relays':
    '[[Nostr relay operators]], they are not our processors: they are independent third parties, each with its own policy.',
  'privacy.limits.title': 'What we protect, and what we do not',
  'privacy.limits.lead':
    'This section lists the limits we know about and that concern you. They are not defects to be fixed quietly: they are things worth knowing so you can decide what to write and how far to protect your key. Where there is something you can do, it says so.',
  'privacy.limits.fs':
    'Message encryption (NIP-44) protects content in transit and at rest, but it has [[no forward secrecy]]: the key that decrypts a message is your identity key, and it stays the same. If your private key is ever compromised, whoever gets it can decrypt [[old messages too]], if they kept a copy. This is a property of the protocol, not a Flectos choice: every NIP-17 client shares it.',
  'privacy.limits.stun':
    'To set up a call, the two devices have to discover how to reach each other. In the default configuration this also goes through a [[third-party]] service (stun.cloudflare.com), which therefore sees both endpoints’ IP addresses. You can change or remove them in the call configuration: with fewer servers, some calls may take more than one attempt.',
  'privacy.limits.notifiche':
    'The notification title carries the [[resolved name of the sender]], so it is visible on the lock screen. If this matters to you, turn off Flectos notifications in the system settings: the app keeps working, it just does not alert you.',
  'privacy.limits.grafo':
    'The local database is encrypted, but [[inside it]] the columns that identify who you talk to are in clear: whoever manages to open the database sees the conversation graph, not just individual messages. We say it because "encrypted database" and "encrypted graph" are not the same thing.',
  'privacy.limits.cache':
    'When you open or preview a file (chat media, Drive previews), Flectos decrypts it: [[to show it, it has to exist in clear somewhere]]. On the site that "somewhere" is the page’s memory: we do not write decrypted copies to disk, and they disappear when you close the tab or log out (a file you download yourself stays where you save it). On Android they are real files, in an app cache: they are wiped at [[app lock]], at logout and by "delete all local data", but while the app is unlocked they exist in clear on the device.',
  'privacy.limits.push':
    'If you enable push notifications, the server keeps the notification service endpoint and the two keys used to encrypt the push payload. They are stored [[in clear]] in our database: whoever gained access to the server could use them to send notifications to that device. Message content does not go through there (the push is empty: it only wakes the app), and turning notifications off removes the registration.',
  'privacy.limits.inbox':
    'To read messages stored while you were offline, the client requests your inbox at an address that [[contains your pubkey]] (…/<pubkey>). The operator of that relay therefore learns which identity is reading, and when. That is the cost of an inbox that works without handing the key to the server; if you prefer, you can turn the inbox off and receive messages only from the relays you choose.',
  'privacy.limits.esterni':
    'Profile and group pictures have an address chosen by whoever publishes them, and loading them would tell that server your IP. For this reason the app, [[by default]], does not load them from external hosts and asks for explicit consent when you open a share link pointing elsewhere. Network connections are limited to the hosts the app needs to work, not to a closed list of domains: the defence is consent, not an allowlist.',
  'privacy.limits.atrest':
    'On the Android app the database is encrypted, but the key that opens it sits in the device keystore and it is [[not tied to a gesture of yours]]: it does not ask for a fingerprint, a face or a PIN, and that is why the app can read and write in the background too. Encryption protects the [[file]] (phone off, data copied, backups), not the app while it runs: whoever runs code with the app’s permissions, or takes your unlocked phone with the app open, sees what the app sees. The app lock closes the screen and wipes the decrypted copies, but it [[does not make the key disappear]] from the device: for that you need to log out, which deletes it.',
  'privacy.limits.scoperta':
    'To look up profiles of people who are not yet contacts, the client keeps a few discovery relays you did not choose and cannot remove. The app no longer sends them your private message subscriptions or your encrypted lists, but it still sends [[group messages]] and [[call signalling]]: those are the two things that, between people on different relays, only meet there. The site, to receive messages sent by third-party clients, also sends them the encrypted-message subscription.',
  'privacy.rights.title': 'Your rights (GDPR)',
  'privacy.rights.body':
    'From the settings screen you can [[export]] all the data we hold about your public key (art. 15 and 20) and [[delete your account]] (art. 17): revoked names, subscriptions, blobs, notifications, logs removed, and you are given back a final copy of what was deleted. The request is signed with your key, so only access to the app is needed: no verification email.',
  'privacy.rights.warning':
    'Note: deletion is irreversible and makes you lose services already paid for. It is not a refund and does not replace one: if you are entitled to withdraw from a purchase, see the dedicated section of the [[Terms of service]]. Messages are not involved, they have never been on our servers. For data on relays, the policies of the respective operators apply.',
  'privacy.transfers.title': 'Transfers outside the European Union',
  'privacy.transfers.body':
    'The providers listed above are based, or run infrastructure, [[outside the European Economic Area]] as well, in the United States. The transfer relies on the European Commission’s [[adequacy decision]] for the EU-US Data Privacy Framework, where the provider participates in it, or otherwise on the [[standard contractual clauses]] approved by the Commission. You can ask us for a copy of the safeguards in place by writing to the contact at the bottom of this page.',

  'privacy.rights.others':
    'Beyond these, you have the right to ask for [[rectification]] of inaccurate data (art. 16), [[restriction]] of processing (art. 18), and to [[object]] to processing based on legitimate interest, that is to the anti-abuse counters (art. 21).',
  'privacy.rights.complaint':
    'If you believe the processing infringes the Regulation, you may lodge a [[complaint with the Italian data protection authority]] (garanteprivacy.it) or with the supervisory authority of the country where you live.',

  'privacy.noDpoNoAuto':
    'No data protection officer has been appointed: the processing does not fall within the cases where the Regulation requires one (art. 37). There is no automated decision-making and no profiling (art. 22): no decision concerning you is taken by an algorithm.',
  'privacy.contacts.title': 'Contact',
  'privacy.contacts.body': 'For privacy requests: [[privacy@flectos.com]].',
  'privacy.prevalence':
    'In case of conflict or discrepancy between the Italian and the English version, the Italian version prevails.',

  'legal.terms.title': 'Terms of service',
  'terms.intro':
    'By using Flectos you accept these terms. Flectos is free software provided [[as is]]: nobody hosts your messages, nobody resells them, and nobody guarantees a continuous service. The optional paid services are run by the controller named in the [[privacy policy]]. Read carefully: responsibility for your key and your messages is yours.',
  'terms.what.title': 'What Flectos is',
  'terms.what.body':
    'Flectos is an interface (client) for the decentralized Nostr protocol. It is not a centralized service: we do not host your messages and we do not control the relays they pass through. Flectos enables you to use the Nostr network in an encrypted and private way.',
  'terms.key.title': 'Your key, your responsibility',
  'terms.key.soleAccess':
    'The private key is the only way to access your account: keep it yourself.',
  'terms.key.lost':
    'If you lose it, [[it is not recoverable]] and you will lose access to your messages.',
  'terms.key.compromised':
    'If it is compromised, whoever holds it can impersonate you and read your messages.',
  'terms.acceptable.title': 'Acceptable use',
  'terms.acceptable.body':
    'You undertake not to use Flectos for unlawful activities, to harass other users or to spread content prohibited by applicable law. You are solely responsible for the content you publish and send.',
  'terms.relays.title': 'Third-party relays',
  'terms.relays.body':
    'Messages pass through relays run by independent parties, with their own rules and availability. Flectos does not guarantee delivery, persistence or availability of the relays and is not responsible for their conduct.',
  'terms.warranty.title': 'No warranties',
  'terms.warranty.body':
    'The software is provided “as is”, without warranties of any kind. To the extent permitted by law, Flectos and its authors are not liable for loss of data, keys or messages, nor for damages arising from the use or inability to use the application.',
  'terms.license.title': 'Free software',
  'terms.license.body':
    'Flectos is released under the [[MIT]] license. The public repository is not open yet: when it is, this page will indicate where to read the code, inspect it and contribute.',
  'terms.law.title': 'Governing law and jurisdiction',
  'terms.law.body':
    'These terms are governed by Italian law. The courts of {court} have jurisdiction over any dispute, without prejudice to mandatory rules granting consumers the courts of their own place of residence or domicile.',
  'terms.withdrawal.title': 'Right of withdrawal',
  'terms.withdrawal.body':
    'If you buy as a consumer you have [[fourteen days]] to withdraw from a distance purchase, without giving a reason (art. 52 of the Italian Consumer Code). Flectos services are digital content activated [[immediately]], though: that is why, before every payment, we ask you to declare that you want immediate activation and that you know you lose the right of withdrawal once the service is active (art. 59(1)(o)). Without that declaration the purchase does not start.',
  'terms.withdrawal.how':
    'As long as you have not made that declaration, or if the service was not activated, you can withdraw by writing to [[privacy@flectos.com]] from the key you bought with: we refund the amount paid in sats, to the Lightning invoice you give us.',

  'terms.changes.title': 'Changes to the terms',
  'terms.changes.body':
    'These terms may be updated. Continued use of the application after a change constitutes acceptance of the updated version.',
  'terms.prevalence':
    'In case of conflict or discrepancy between the Italian and the English version, the Italian version prevails.',

  'legal.security.title': 'Report a vulnerability',
  'security.intro.body':
    'If you have found a security problem in Flectos, we want to know about it. This page explains how to report it, what to expect and what we ask you not to do. This is the document that the [[Policy]] field of our [[security.txt]] points to.',
  'security.report.title': 'How to report',
  'security.report.contact':
    'Write to [[security@flectos.com]]. If you prefer, you can contact us on Nostr with an encrypted message: in that case the content does not pass through any mailbox.',
  'security.report.details':
    'It helps a lot to receive: what you observed, the steps to reproduce it, the version or commit, the platform (web, iOS PWA or Android), and the impact you think it has. A minimal proof of concept is worth more than a long description.',
  'security.expect.title': 'What to expect',
  'security.expect.ack': 'A confirmation of receipt within [[10 business days]].',
  'security.expect.triage':
    'An initial assessment (whether we consider it a problem, and how severe) within [[30 days]] of the confirmation.',
  'security.expect.updates':
    'Updates while we work on the fix, and a notice when it is released.',
  'security.expect.credit':
    'Public credit in the commit or in the release notes, if you wish. You can also ask to stay anonymous.',
  'security.expect.noreward':
    'Flectos is a small project and [[has no rewards program]]: we do not offer money for reports. We prefer to say it here rather than let you find out later.',
  'security.disclosure.title': 'Disclosure',
  'security.disclosure.window':
    'We ask you to give us a reasonable margin to fix it before making the detail public, indicatively [[90 days]], less if the problem is already being exploited or if the fix ships earlier. If we do not answer you within the times written above, consider yourself free to publish: silence is our problem, not a constraint on you.',
  'security.disclosure.commits':
    'When a report leads to a fix, we describe the issue in full in the commit message and release notes (publicly readable once the repository opens).',
  'security.dont.title': 'What we ask you not to do',
  'security.dont.data':
    'Do not access, modify or delete other people’s data. If during a test you come across someone else’s data, stop and tell us.',
  'security.dont.dos':
    'Do not degrade the service: no load tests or denial-of-service.',
  'security.dont.social':
    'No social engineering towards users or contributors, and no physical access.',
  'security.dont.own':
    'Test on your own identity and your own data. Creating a test account is free and instant.',
  'security.dont.legalaid':
    'If you respect these conditions and stay within the scope declared below, we will not take legal action against you for the research carried out, and we will consider the report made in good faith. Two limits that are not ours to give: this commitment binds us only and cannot bind the providers the service runs on ([[Cloudflare]], [[ACINQ]], relay operators), and it does not cover conduct that is unlawful anyway, such as accessing other people’s data or disrupting the service.',
  'security.scope.title': 'What is in scope',
  'security.scope.body':
    'The web client and PWA ([[flectos.com]]), the Android app — distributed as a signed APK outside the stores — and the services we run ourselves under [[flectos.com]]: NIP-05 identifiers, Blossom storage, inbox relay, TURN credentials and notification gateway.',
  'security.out.title': 'What is out of scope',
  'security.out.relays':
    '[[Third-party Nostr relays]]. They are independent services we do not control: they should be reported to whoever runs them.',
  'security.out.protocol':
    '[[Known properties of the Nostr protocol]], for example the fact that an event’s metadata is visible to the relays it is published to. If you think we are exposing more than necessary, though, that interests us.',
  'security.out.scanners':
    'Results of automated scanners without a demonstrated impact, and reports that only concern header configuration or library versions without a concrete exploit.',
  'security.prevalence':
    'In case of conflict or discrepancy between the Italian and the English version, the Italian version prevails.',

  // ══════════════════════════════════════════════════════════════════════════
  // Ultime route pubbliche: NIP-05, invito a un gruppo, file condiviso.
  //
  // Sono PAGINE DI SERVIZIO, non marketing: a differenza della landing qui la
  // traduzione è FEDELE (GLOSSARIO-i18n.md §7), non adattata. Dove l’italiano
  // dice una cosa, l’inglese dice la stessa, con la stessa forza: nessuna
  // riscrittura, nessuna clausola ammorbidita.
  //
  // Valgono le convenzioni di sempre: apostrofo tipografico `’`, virgolette
  // curve `“...”` in inglese, caporali `«...»` in italiano, e MAI il trattino
  // lungo. I nomi di protocollo restano identici (Nostr, NIP-05, NIP-17,
  // gift wrap, relay, Lightning, signer, passkey, npub, nsec), così come
  // `@flectos.com`.
  //
  // Gli elementi inline dentro una frase restano UNA chiave con marcatori
  // `[[...]]` e componente `Trans` (vedi `src/i18n/Trans.tsx`), non due
  // stringhe concatenate: il traduttore sposta il marcatore dove vuole.
  //
  // Nota su una lacuna NOTA e non chiusa qui: i messaggi di errore di
  // `validateNameClient` (`src/lib/nostr/nip05Register.ts`) e le etichette
  // `label`/`hint` di `TIERS` arrivano da un file fuori dal perimetro di questo
  // step. Le etichette dei tier si traducono qui per id (`nip05.tier.*`), i
  // messaggi di formato no: restano in italiano e sono l’unico residuo.
  // ══════════════════════════════════════════════════════════════════════════

  // ── NIP-05: titolo, intestazioni e stato ──────────────────────────────────
  // Il titolo della modale è il nome del servizio: NIP-05 è un termine di
  // protocollo e non si traduce (GLOSSARIO §1).
  'nip05.modal.title': 'NIP-05 @flectos.com',
  'nip05.title': 'Register your NIP-05',
  /** Etichetta del selettore della durata (1 anno / 5 anni / a vita). */
  'nip05.duration.label': 'Duration',
  /** Se l’utente ha già almeno un nome, il campo registra il successivo. */
  'nip05.anotherName.label': 'Register another name',
  'nip05.name.label': 'Name',
  'nip05.name.placeholder': 'mario',
  'nip05.names.title': 'My names',
  'nip05.names.refresh': 'Refresh',
  'nip05.names.refreshing': 'Refreshing…',
  /** Voce marcata quando il nome elencato è già quello dichiarato nel profilo. */
  'nip05.current': '● This is your current NIP-05',

  // Stato del nome: disponibilità e azioni.
  'nip05.status.checking': 'Checking availability…',
  'nip05.status.reserved': 'Name reserved.',
  'nip05.status.taken': 'Already registered.',
  'nip05.status.free': 'Available.',
  'nip05.action.reserve': 'Reserve name',
  'nip05.action.reserving': 'Signing and reserving…',
  'nip05.action.renew': 'Renew',
  'nip05.action.revoke': 'Revoke',
  'nip05.action.restore': 'Restore',
  'nip05.action.setNip05': 'Use as my NIP-05',
  'nip05.action.generateInvoice': 'Generate invoice',
  'nip05.action.confirm': 'Confirm',
  'nip05.action.confirmRevoke': 'Confirm revoke',
  'nip05.action.cancel': 'Cancel',
  'nip05.waitingKey': 'Waiting for the key…',
  'nip05.backToApp': 'Back to the app',

  // Esito: pagamento confermato.
  'nip05.done.activated': 'Name activated!',
  'nip05.done.renewed': 'Name renewed!',
  'nip05.done.activatedBody': 'You can now use it as your NIP-05 identifier.',
  'nip05.done.renewedBody': 'The expiry date has been extended.',
  'nip05.done.myNames': 'My names',

  // Pagamento con invoice.
  'nip05.pay.title': 'Almost done',
  'nip05.pay.renewTitle': 'Renewal pending',
  // Due chiavi e non tre stringhe concatenate: la frase è UNA, la marca
  // `[[...]]` è solo l’importo, che può mancare. Con la parte fissa dentro la
  // stessa chiave la punteggiatura non dipende da un `+`.
  'nip05.pay.invoice': 'Pay this Lightning invoice [[{amount}]] to ',
  'nip05.pay.activate': 'activate the name.',
  'nip05.pay.extend': 'extend the name.',
  /** Consiglio per il QR, sotto l’immagine. */
  'nip05.pay.tapQr': 'Tap the QR to open the wallet, or copy the invoice below.',
  'nip05.pay.qrAria': 'Open the invoice in a Lightning wallet',
  'nip05.pay.qrAlt': 'QR of the Lightning invoice',
  'nip05.pay.copied': 'Invoice copied',
  'nip05.pay.copy': '(copy)',
  'nip05.pay.ownershipMissing': 'The name is active but does not appear among your names. This does not confirm your purchase: you can return to the list to check. We will keep checking until the invoice expires.',
  'nip05.pay.expired': 'The invoice has expired. Return to your names to check its status before trying again.',
  'nip05.pay.waiting': 'Waiting for payment… (~{minutes} min)',
  // Senza invoice: la prenotazione resta in attesa e scade da sola. Il tipo di
  // operazione (rinnovo o prenotazione) cambia la frase, il resto no.
  'nip05.pay.pendingRenew': 'Renewal valid for another [[~{minutes} min]].',
  'nip05.pay.pendingReserve': 'Reservation valid for another [[~{minutes} min]].',
  'nip05.pay.inactive':
    'Lightning payment is not active yet: the operation stays pending and expires on its own.',
  'nip05.pay.cancelToNames': 'Cancel and go back to my names',
  'nip05.pay.cancelToApp': 'Cancel and go back to the app',

  // Pagamento riuscito: il nome è attivo e utilizzabile.
  'nip05.activated':
    'Get [[name@flectos.com]] for your Nostr identity. Signing with your key is required: sign in to continue.',
  'nip05.activated.signIn': 'Sign in to Flectos',
  'nip05.chooseName': 'Choose the name for your [[@{domain}]] identity.',

  // Stato di una entry posseduta: etichetta + scadenza. Il numero è `{date}`
  // formattato da `Intl` (GLOSSARIO §4.4), non una data tradotta a mano.
  'nip05.state.active.lifetime': 'Active · lifetime',
  'nip05.state.active.expires': 'Active · expires {date}',
  'nip05.state.grace.until': 'Expired · renewable until {date}',
  'nip05.state.grace': 'Expired · in grace',
  'nip05.state.pending.expires': 'Waiting for payment · expires in ~{minutes} min',
  'nip05.state.pending': 'Waiting for payment',
  'nip05.state.revoked.until': 'Revoked · restorable until {date}',
  'nip05.state.revoked': 'Revoked',

  // Sotto-pannelli di gestione di un nome.
  'nip05.pending.hint': 'It expires on its own if you do not pay, then it becomes reservable again.',
  'nip05.revoke.confirm':
    'Revoke [[{name}@{domain}]]? It will disappear from nostr.json. For a few days only you will be able to register it again, then it will be free for everyone. It is not refundable.',
  'nip05.setNip05.confirm':
    'Set [[{name}@{domain}]] as your NIP-05 identifier? It publishes a profile update (kind:0) to your relays.',

  // Etichette dei tier. Il nome del piano non si traduce a mano ma per id:
  // `TIERS` in `nip05Register.ts` resta la fonte di prezzi e durate, qui si
  // traduce solo ciò che si legge.
  'nip05.tier.1y': '1 year',
  'nip05.tier.5y': '5 years',
  'nip05.tier.lifetime': 'Lifetime',
  'nip05.tier.1y.hint': 'Renewable',
  'nip05.tier.5y.hint': 'Fewer renewals',
  'nip05.tier.lifetime.hint': 'Forever',
  'nip05.sats': '{amount} sat',
  'nip05.pay.method': 'Payment in sats over Lightning. The name activates right after payment.',

  // Sezione informativa espandibile «Come funziona e termini».
  'nip05.info.summary': 'How it works and terms',
  'nip05.info.whatLead': 'What it is.',
  'nip05.info.what':
    'You get a readable identifier [[name@flectos.com]] tied to your Nostr key, verifiable from any client. The name is yours (tied to your pubkey), but it is served on the flectos.com domain: you are using an identity on a domain we manage.',
  'nip05.info.paymentLead': 'Payment.',
  'nip05.info.payment':
    'In sats over Lightning. It is an anti-spam measure, not a subscription: the amount is not refundable.',
  'nip05.info.durationLead': 'Duration and renewal.',
  'nip05.info.duration':
    'Every name has an expiry date (lifetime = none). After expiry there is a window in which only you can renew it; once that passes, the name becomes registrable by anyone again.',
  'nip05.info.revokeLead': 'Revocation and restore.',
  'nip05.info.revoke':
    'You can revoke a name whenever you want; for a few days you can still restore it, then it becomes free for everyone.',
  'nip05.info.privacyLead': 'Privacy.',
  'nip05.info.privacy':
    'No personal data: we register only your pubkey. No email, no profiling.',
  'nip05.info.remindersLead': 'Expiry reminders.',
  'nip05.info.reminders':
    'Before expiry you receive a notice as an encrypted private message (NIP-17), sent [[exclusively]] from this official account:',
  'nip05.info.distrust': 'Be suspicious of reminders that arrive from other senders.',
  'nip05.info.questions': 'Questions? [[{email}]]',

  // Errori e avvisi propri della pagina. I messaggi che arrivano dal livello
  // `lib/` (validazione del formato, errori del server) restano fuori: sono
  // nel perimetro dello step successivo.
  'nip05.error.loadNames': 'Could not load your names.',
  'nip05.error.reserve': 'Reservation failed.',
  'nip05.error.renew': 'Renewal failed.',
  'nip05.error.revoke': 'Revoke failed.',
  'nip05.error.restore': 'Restore failed.',
  'nip05.error.setNip05': 'Setting the NIP-05 failed.',
  'nip05.notice.renewed': 'The previous payment for [[{name}@{domain}]] has been credited. No new invoice was created.',
  'nip05.notice.restored': '[[{name}@{domain}]] restored.',
  'nip05.notice.set': '[[{name}@{domain}]] is now your NIP-05.',

  // ── Invito a un gruppo ────────────────────────────────────────────────────
  // `nip05.modal.title` e questo titolo sono gli unici punti in cui la pagina
  // dice cosa sta facendo: il resto è esito dell’adesione.
  'groupJoin.title': 'Group invite',
  'groupJoin.invited':
    'You have been invited to join [[“{groupName}”]]. Sign in to continue.',
  'groupJoin.signIn': 'Sign in to Flectos',
  'groupJoin.open': 'Open Flectos',
  'groupJoin.processing': 'Joining…',
  'groupJoin.elaborating': 'Processing invite…',
  'groupJoin.backToApp': 'Back to the app',
  'groupJoin.signInShort': 'Sign in',
  'groupJoin.error.invalidLink': 'Invalid link: group ID missing or malformed.',
  'groupJoin.error.invalidLinkShort': 'Invalid link.',
  'groupJoin.error.requestSent': 'Request sent! The group admin will get a notification and can add you.',
  'groupJoin.error.legacy':
    'This invite uses a format that is no longer supported: the group key travelled in the link. Ask the administrator for a new invite.',
  'groupJoin.error.noAdmin': 'Incomplete link: the administrator’s contact is missing.',
  'groupJoin.error.joinFailed': 'Error while joining the group.',

  // ── File condiviso (/s/:sha) ──────────────────────────────────────────────
  'share.title': 'Shared file · E2EE encrypted',
  'share.error.incomplete': 'Incomplete sharing link.',
  'share.error.invalid': 'Invalid sharing link.',
  'share.consent.title': 'This link downloads from another server',
  'share.consent.body': 'To open it, your browser has to contact {host}. Whoever runs that server sees your IP address and that you opened this link.',
  'share.consent.confirm': 'Open anyway',
  'share.consent.cancel': 'Cancel',
  'share.error.consentDenied': 'Opening cancelled: no external network was contacted.',
  'share.error.open': 'Could not open the sharing.',
  'share.error.download': 'Download failed.',
  'share.error.preview': 'Preview failed.',
  'share.hostedOn': 'Hosted on',
  'share.preview': 'Preview',
  'share.download': 'Download',
  'share.wait': 'Please wait…',
  'share.keyNotice': 'The decryption key is in the link and is never sent to the server.',

  // ══════════════════════════════════════════════════════════════════════════
  // Area di accesso e identità (Step 3B).
  //
  // LoginScreen, IdentityPanel, ProfileEditor, RestoreKeyBanner,
  // AccountSwitcher. Stesse convenzioni degli step precedenti: apostrofo
  // tipografico `’`, virgolette curve `“...”` in inglese e caporali `«...»` in
  // italiano, MAI il trattino lungo. I termini di protocollo restano identici
  // (Nostr, NIP-05, NIP-07, NIP-46, nsec, npub, pubkey, relay, signer,
  // passkey).
  //
  // ATTENZIONE: molte etichette italiane di questa sezione sono selettori dei
  // test e2e (`e2e/harness.mjs`, `e2e/lingua.mjs`, `e2e/accesso.mjs`,
  // `e2e/personali.mjs`): «Nuova», «Chiave», «Accedi», «Genera nuova identità»,
  // «Reinserisci la chiave privata», «Mostra», «Proteggi con biometria e
  // entra», «Entra senza passkey», «Sblocca…», «La mia identità», «Modifica
  // profilo», «Nome visualizzato», «Salva», «Esci e cambia identità». Le voci
  // italiane restano identiche parola per parola: cambia solo questo dizionario.
  // ══════════════════════════════════════════════════════════════════════════

  // ── Schermata di accesso: pannello brand e sottotitolo ────────────────────
  'auth.brand.taglineLead': 'Speak freely,',
  'auth.brand.taglineAccent': 'stay invisible',
  'auth.brand.e2e': 'End-to-end encryption (NIP-17)',
  'auth.brand.noServer': 'No central server',
  'auth.brand.noPersonal': 'No number, no personal data',
  'auth.subtitle': 'Private messaging, no central server',

  // ── Onboarding: come funziona l’accesso ───────────────────────────────────
  'auth.help.summary': 'New to Flectos? How signing in works',
  'auth.help.body':
    'Flectos has no sign-up: no email, no phone number. Your identity is a [[cryptographic key]] that lives on your device. The [[public]] key (npub) is like your address, to share; the [[private]] key (nsec) is the secret password that opens your identity, so never share it with anyone.',
  'auth.help.firstTime':
    'If this is your first time, choose [[New]] and you generate the keys in an instant. If you already have a Nostr identity, use one of the other options below.',

  // ── Accesso con passkey ───────────────────────────────────────────────────
  'auth.biometric.enter': 'Sign in with a passkey',
  'auth.biometric.unlocking': 'Unlocking…',
  'auth.biometric.orOther': 'or sign in another way',
  'auth.biometric.failed': 'Biometric unlock failed',

  // ── Tab dei metodi di accesso ─────────────────────────────────────────────
  // Etichette corte, non frasi. In italiano restano «Nuova», «Chiave»,
  // «Estensione», «Remoto».
  'auth.tab.new': 'New',
  'auth.tab.import': 'Key',
  'auth.tab.extension': 'Extension',
  'auth.tab.remote': 'Remote',

  // ── Nuova identità ────────────────────────────────────────────────────────
  'auth.new.body':
    'Generate a new key pair. Before you enter you will have to save the private key (nsec): [[it cannot be recovered]].',
  'auth.new.help.summary': 'What does “key pair” mean?',
  'auth.new.help.body':
    'Flectos creates two keys tied to each other: [[npub]] (public, your identifier to share) and [[nsec]] (private, secret).',
  'auth.new.help.warning':
    'Nobody can recover them for you: if you lose the nsec you lose access to your messages. That is why, right after, we ask you to save it in a password manager.',
  'auth.new.generate': 'Generate new identity',

  // ── Importa una nsec ──────────────────────────────────────────────────────
  'auth.import.body': 'Already have a Nostr identity? Paste your private key (nsec) to sign in.',
  'auth.import.keyLabel': 'Private key (nsec)',
  'auth.import.placeholder': 'nsec1...',
  'auth.import.help.summary': 'What is the nsec? Is it safe to paste it here?',
  'auth.import.help.body':
    'The [[nsec]] is your private key, the one that starts with “nsec1…”. It is the password of your Nostr identity.',
  'auth.import.help.privacy':
    'It stays on your device and is never sent to any server. Paste it only on sites you trust: anyone who gets it can impersonate you. If you would rather not type it, use an extension or a remote signer (the “Extension” and “Remote” tabs).',
  'auth.import.submit': 'Sign in',
  'auth.import.loading': 'Signing in…',
  'auth.import.invalid': 'Invalid nsec. Check it and try again.',
  'auth.error.access': 'Sign-in failed',

  // ── Estensione NIP-07 ─────────────────────────────────────────────────────
  'auth.extension.body':
    'Use Alby, nos2x or another NIP-07 extension. The private key never enters the app.',
  'auth.extension.help.summary': 'What is a NIP-07 extension?',
  'auth.extension.help.body':
    'It is a browser add-on (e.g. [[Alby]] or [[nos2x]]) that keeps your key and signs you in for you.',
  'auth.extension.help.advice':
    'The advantage: the private key stays in the extension and Flectos never sees it. It is the recommended method on desktop if you already have an extension installed.',
  'auth.extension.connect': 'Connect extension',
  'auth.extension.failed': 'Extension error',

  // ── Signer remoto NIP-46 ──────────────────────────────────────────────────
  'auth.remote.body':
    'Sign remotely with a NIP-46 signer (nsec.app, Amber, nsecbunker…). The private key stays in the signer. Reliability depends on the signer: some (e.g. nsec.app) can be flaky. On iOS web, consider passkey unlock.',
  'auth.remote.help.summary': 'What is a remote signer (NIP-46)?',
  'auth.remote.help.body':
    'A [[signer]] is an app or a service (e.g. [[Amber]] on Android, [[nsec.app]] on the web) that keeps your key and approves sign-ins remotely. Flectos never sees the key.',
  'auth.remote.help.how':
    'There are two ways: paste the [[bunker://]] code (or an address like name@domain) given by the signer, or generate a [[nostrconnect]] code here and authorize it from the signer.',
  'auth.remote.bunker.label': 'Bunker URI or the signer’s NIP-05 address',
  'auth.remote.bunker.placeholder': 'bunker://… or name@domain',
  'auth.remote.bunker.connect': 'Connect with bunker',
  'auth.remote.connectFailed': 'Could not connect to the signer',
  'auth.remote.connectFailedNostr': 'nostrconnect connection failed',
  'auth.remote.or': 'or',
  'auth.remote.generate': 'Generate a nostrconnect code',
  'auth.remote.authorize':
    'Authorize in your signer. On the same phone use the button; from another device scan the QR.',
  'auth.remote.openInSigner': 'Open in the signer',
  'auth.remote.qrAlt': 'nostrconnect QR',
  'auth.remote.copyCode': 'Copy code',
  'auth.remote.waiting': 'Waiting for the signer…',
  'auth.connecting': 'Connecting…',
  'auth.copied': 'Copied',
  'auth.copy': 'Copy',

  // ── Salvataggio della chiave, dopo la generazione ─────────────────────────
  'auth.backup.back': 'Back',
  'auth.backup.title': 'Save your private key',
  'auth.backup.step': 'Step 2 of 2',
  'auth.backup.warning.title': 'This key is not saved on the device',
  'auth.backup.warning.body':
    'If you lose it, [[you will no longer be able to get to your messages]]. Copy it into a password manager now.',
  'auth.backup.label': 'Private key (nsec)',
  'auth.backup.hideKey': 'Hide key',
  'auth.backup.showKey': 'Show key',
  'auth.backup.hide': 'Hide',
  'auth.backup.show': 'Show',
  'auth.backup.copied': 'Copied',
  'auth.backup.copy': 'Copy',
  'auth.backup.confirm':
    'I have saved the private key somewhere safe and I understand it cannot be recovered.',
  'auth.backup.activating': 'Enabling…',
  'auth.backup.protect': 'Protect with biometrics and enter',
  'auth.backup.skip': 'Enter without a passkey',
  'auth.backup.enter': 'Sign in to Flectos',
  'auth.backup.enrollFailed': 'Could not enable the passkey',

  // ── Pannello identità ─────────────────────────────────────────────────────
  // `{method}` è l’etichetta del metodo di login, non un id: gli id
  // (`generated`, `nsec`, `nip07`, `nip46`) restano quelli del codice.
  'auth.identity.title': 'My identity',
  'auth.identity.loginVia': 'Signed in with {method}',
  'auth.identity.method.generated': 'a generated key',
  'auth.identity.method.nsec': 'an imported nsec',
  'auth.identity.method.nip07': 'a NIP-07 extension',
  'auth.identity.method.nip46': 'a remote signer (NIP-46)',
  'auth.identity.edit': 'Edit profile',
  'auth.identity.qrHint': 'Scan with a Nostr client to message you',
  'auth.identity.qrDownload': 'Download QR',
  'auth.identity.publicKey': 'Public key (npub)',
  'auth.identity.nip05.label': 'NIP-05 name',
  'auth.identity.nip05.manage': 'Register or renew a name',
  'auth.identity.nip05.register': 'Register an @flectos.com name',
  'auth.identity.nip05.body':
    'A readable identifier, [[name@flectos.com]], instead of the npub, verifiable from any Nostr client.',
  'auth.identity.privateKey': 'Private key (nsec), never share it',
  'auth.identity.warnSave': 'Save this key: it is not stored on the device.',
  'auth.identity.passkey.label': 'Biometric unlock',
  'auth.identity.passkey.on': 'On, you unlock with Face ID / fingerprint',
  'auth.identity.passkey.disable': 'Disable',
  'auth.identity.passkey.enable': 'Protect with a passkey (Face ID / fingerprint)',
  'auth.identity.passkey.activating': 'Enabling…',
  'auth.identity.passkey.body':
    'It encrypts the key and unlocks it with biometrics, so you no longer re-enter the nsec every time. The key stays exportable.',
  'auth.identity.passkey.relays':
    'An encrypted copy also goes to your relays, and that is what lets you sign in from a new device with the passkey alone. Without your biometrics it is inert. When you disable it we ask for deletion, but a relay is not obliged to honour that: treat it as data that has left.',
  'auth.identity.passkey.enableFailed': 'Could not enable it',
  'auth.identity.passkey.revealHint':
    'To reveal the key here, enable a passkey first (biometric unlock). You already saved it when the identity was created.',
  'auth.identity.passkey.revealCancelled': 'Reveal cancelled or passkey unavailable.',
  'auth.identity.adminAudit': 'Sent reminder audit',
  'auth.identity.logout.confirm': 'Confirm sign-out',
  'auth.identity.logout.bullet1': 'Removes the private key from the session',
  'auth.identity.logout.bullet2': 'Local data stays for the next sign-in',
  'auth.identity.logout.bullet3': 'The identity stays in the switcher so you can come back',
  'auth.identity.logout.bullet4': 'Closes the relay connections',
  'auth.identity.logout.button': 'Sign out',
  'auth.identity.logout.cancel': 'Cancel',
  'auth.identity.logout.open': 'Sign out',

  // ── Editor del profilo (kind:0) ───────────────────────────────────────────
  'auth.profile.title': 'Edit profile',
  'auth.profile.cancel': 'Cancel',
  'auth.profile.saving': 'Saving…',
  'auth.profile.save': 'Save',
  'auth.profile.banner': 'Change banner',
  'auth.profile.avatar': 'Change avatar',
  'auth.profile.loading': 'Loading…',
  'auth.profile.field.displayName': 'Display name',
  'auth.profile.field.displayName.ph': 'What you want to be called',
  'auth.profile.field.username': 'Username',
  'auth.profile.field.username.ph': 'username',
  'auth.profile.field.bio': 'Bio',
  'auth.profile.field.bio.ph': 'Something about you',
  'auth.profile.field.avatarUrl': 'Avatar (URL)',
  'auth.profile.field.bannerUrl': 'Banner (URL)',
  'auth.profile.field.nip05': 'NIP-05',
  'auth.profile.field.lud16': 'Lightning (lud16)',
  'auth.profile.field.website': 'Website',
  'auth.profile.placeholder.url': 'https://…',
  'auth.profile.placeholder.nip05': 'name@domain.com',
  'auth.profile.placeholder.lud16': 'name@wallet.com',
  'auth.profile.uploadFailed': 'Image upload failed. Check your connection.',
  'auth.profile.saveFailed': 'Could not save the profile',

  // ── Rientro con la chiave privata, a sessione fredda ──────────────────────
  'auth.restore.title': 'Re-enter your private key',
  'auth.restore.body':
    'Your private key is required to receive messages. It is never saved to disk, so you re-enter it every time.',
  'auth.restore.biometric': 'Unlock with biometrics',
  'auth.restore.orKey': 'or re-enter the key',
  'auth.restore.label.nsec': 'nsec key',
  'auth.restore.label.nsecHex': 'nsec or hex key',
  'auth.restore.placeholder': 'nsec1...',
  'auth.restore.submit': 'Unlock and receive messages',
  'auth.restore.logout': 'Sign out and switch identity',
  'auth.restore.error.otherIdentity': 'The passkey unlocks another identity',
  'auth.restore.error.format': 'Invalid format',
  'auth.restore.error.corrupt': 'Corrupted key (wrong length)',
  'auth.restore.error.invalid': 'Enter a valid nsec or a 64-character hex key',
  'auth.restore.error.mismatch': 'Wrong key: it does not match the saved identity',
  'auth.restore.error.unknown': 'Unknown error',

  // ── Selettore multi-identità ──────────────────────────────────────────────
  // In inglese l’intestazione è «Identities» e non «Accounts»: il prodotto non
  // ha account (GLOSSARIO §2, `identità` → identity).
  'auth.accounts.title': 'Identities',
  'auth.accounts.remove.confirm': 'Remove this identity? Its local data will be deleted.',
  'auth.accounts.remove': 'Remove',
  'auth.accounts.remove.aria': 'Remove identity',
  'auth.accounts.cancel': 'Cancel',
  'auth.accounts.locked': 'requires the nsec',
  'auth.accounts.biometric': 'biometric unlock',
  'auth.accounts.switch': 'Switch to',
  'auth.accounts.signIn': 'Sign in',
  'auth.accounts.add': '＋ Add identity',
  'auth.accounts.error.switch': 'Could not switch identity',
  'auth.accounts.error.remove': 'Removal failed',

  // ── Chat: campo di scrittura, allegati e ridimensionamento ────────────────
  // Due chiavi per «allegato», e non è una svista: una è l'etichetta a sé
  // («Allegato», maiuscola), l'altra il sostantivo dentro la frase
  // («l’allegato», minuscolo). In inglese la differenza si vede — «the
  // Attachment» sarebbe sbagliato — e una chiave sola costringerebbe a
  // scegliere quale delle due sbagliare.
  'chat.attachment': 'Attachment',
  'chat.mediaKind.attachment': 'attachment',
  'chat.mediaKind.audio': 'audio',
  // Il sostantivo entra col segnaposto, la frase resta UNA: l'articolo
  // contratto italiano («l’») e l'ordine delle parole non si compongono
  // concatenando pezzi.
  'chat.input.outOfSpace': 'Out of space: the {kind} exceeds your available storage.',
  'chat.input.tooLarge': 'The file is too large to attach. Choose a file smaller than 100 MiB.',
  'chat.input.offline': 'No connection: re-attach the {kind} when you are back online.',
  'chat.input.uploadFailed':
    'Upload failed: the {kind} was not sent. Re-attach it and try again.',
  'chat.input.uploadUnavailable':
    'Attachments are unavailable with this sign-in method. Sign in with a private key or remote signer.',
  'chat.input.cancelReply': 'Cancel reply',
  'chat.input.dismissError': 'Dismiss error',
  'chat.input.attachFile': 'Attach file',
  'chat.input.shareLocation': 'Share location',
  'chat.input.placeholderLocked': 'Sign in with nsec to send messages',
  'chat.input.placeholder': 'Write a message…',
  'chat.input.uploading': 'Uploading',
  'chat.input.uploadingShort': 'Uploading…',
  'chat.input.send': 'Send',
  'chat.attachPreview.title': 'Send attachment',
  'chat.attachPreview.titleNumbered': 'Send attachment ({current}/{total})',
  'chat.attachPreview.compress': 'Compress photo',
  'chat.attachPreview.compressOn': '1920 px max, JPEG (smaller size)',
  'chat.attachPreview.compressOff': 'Original resolution',
  'chat.attachPreview.stripMetadata': 'Remove metadata (EXIF / GPS)',
  'chat.attachPreview.stripMetadataOn': 'Removes GPS location and camera details before encryption',
  'chat.attachPreview.stripMetadataOff': 'Sends the original file untouched with metadata intact',
  'chat.attachPreview.send': 'Send',
  'chat.attachPreview.cancel': 'Cancel',
  'chat.shareTarget.title': 'Share to Flectos',
  'chat.shareTarget.drive': 'Upload to Flectos Drive',
  'chat.shareTarget.driveSubtitle': 'Encrypted cloud folder',
  'chat.shareTarget.groupsSection': 'Groups',
  'chat.shareTarget.chatsSection': 'Chats',
  'chat.shareTarget.multipleFiles': '{count} files · {name}',
  'chat.shareTarget.limitNotice': 'Only the first {max} shared files were loaded.',
  'chat.shareTarget.empty': 'No other chats yet. Save to Saved Messages or open a chat first.',
  'chat.gallery.title': 'Media & files',
  'chat.searchInChat': 'Search in chat',
  'chat.searchInChatPlaceholder': 'Search in this conversation…',
  'chat.searchPrev': 'Previous match',
  'chat.searchNext': 'Next match',
  'chat.gallery.photos': 'Photos',
  'chat.gallery.audioVideo': 'Audio & video',
  'chat.gallery.files': 'Files',
  'chat.gallery.emptyPhotos': 'No photos shared in this chat yet.',
  'chat.gallery.emptyAudioVideo': 'No voice notes or videos shared yet.',
  'chat.gallery.emptyFiles': 'No files shared in this chat yet.',
  'chat.gallery.jumpToMessage': 'Show in chat',

  // ── Chat: lista conversazioni, inviti e ricerca ───────────────────────────
  // Le etichette dei media in maiuscolo, per la riga di anteprima: fanno coppia
  // con i `chat.mediaKind.*` minuscoli usati DENTRO le frasi. Vedi il commento
  // su `chat.attachment`: è la maiuscola iniziale a richiedere due chiavi.
  'chat.media.image': 'Image',
  'chat.media.video': 'Video',
  'chat.media.audio': 'Audio',
  /** Pastiglia accanto al nome: sigla di «nickname», uguale nelle due lingue. */
  'chat.nicknameBadge': 'nick',
  'chat.empty.title': 'No conversations',
  'chat.empty.body': 'Share your QR code or paste a contact’s npub',
  'chat.empty.start': 'Start a chat',
  'chat.backupBanner.title': 'Encrypted backup found',
  'chat.backupBanner.body': 'Saved {when}. Restore your full chat and group history on this device.',
  'chat.backupBanner.dismiss': 'Not now',
  // Il nome della sezione entra col segnaposto: «Move down» da solo non si può
  // tradurre, perché in italiano il nome va DENTRO la frase.
  'chat.sections.moveDown': 'Move {label} down',
  'chat.sections.moveUp': 'Move {label} up',
  'chat.sections.moveDownShort': 'Move down',
  'chat.sections.moveUpShort': 'Move up',
  'chat.search.placeholder': 'Search chats and messages…',
  'chat.search.clear': 'Clear search',
  'chat.search.noResults': 'No chat or message for “{query}”',
  'chat.filter.all': 'All',
  'chat.nav.chats': 'Chats',
  'chat.nav.calls': 'Calls',
  'chat.filter.unread': 'Unread',
  'chat.filter.groups': 'Groups',
  'chat.filter.emptyUnread': 'No unread chats',
  'chat.filter.requests': 'Requests',
  'chat.filter.archived': 'Archived',
  'chat.filter.allArchived': 'All chats are archived',
  'chat.requests.bannerTitle': 'Message requests',
  'chat.requests.bannerSubtitle': {
    one: '{count} conversation from someone not in your contacts',
    other: '{count} conversations from people not in your contacts',
  },
  'chat.requests.listHint':
    'Messages from people not in your address book. Open a request to accept or block it.',
  'chat.requests.chatTitle': 'Message request',
  'chat.requests.chatBody':
    'This contact is not in your address book. Replying or accepting will move this chat to your main list.',
  'chat.requests.accept': 'Accept',
  'chat.requests.blockAndDelete': 'Block & delete',
  'chat.invites.title': 'Group invites',
  'chat.invites.from': 'Invite from {name}',
  'chat.invites.becomesAdmin':
    'By accepting, [[{name}]] becomes the admin of this group in your view.',
  'chat.invites.declaresMembers':
    'The invite also declares the other members, including any other admins: accepting means trusting that list as it is.',
  'chat.invites.accept': 'Accept',
  'chat.invites.decline': 'Decline',
  'chat.section.groups': 'Groups',
  'chat.section.private': 'Direct messages',
  'chat.section.inMessages': 'In messages',
  /** Riga di stato del gruppo: i due pezzi sono a loro volta tradotti. */
  'chat.group.meta': '{members} · {access}',
  // Plurale vero: l'italiano diceva «1 membri», e il conteggio è un numero che
  // l'utente vede. `Intl.PluralRules` sceglie la forma, non un `if`.
  'chat.group.members': { one: '{count} member', other: '{count} members' },
  'chat.group.access.open': 'open',
  'chat.group.access.closed': 'closed',
  'chat.group.type.small': 'Group',
  'chat.group.type.encrypted': 'Encrypted group',
  /** Pastiglia nei risultati di ricerca per contenuto. */
  'chat.group.badge': 'group',
  'chat.conv.options': 'Conversation options for {name}',
  'chat.conv.deleteConfirm': 'Delete this conversation?',
  'chat.conv.delete': 'Delete conversation',
  'chat.conv.deleteShort': 'Delete',
  'chat.conv.cancel': 'Cancel',
  'chat.conv.block': 'Block user',
  'chat.conv.pin': 'Pin to top',
  'chat.conv.unpin': 'Unpin',
  'chat.conv.pinned': 'Pinned',
  'chat.conv.mute': 'Mute notifications',
  'chat.conv.unmute': 'Unmute notifications',
  'chat.conv.muted': 'Muted',
  'chat.conv.draftPrefix': 'Draft:',
  'chat.conv.markUnread': 'Mark as unread',
  'chat.conv.archive': 'Archive chat',
  'chat.conv.unarchive': 'Unarchive chat',
  'chat.conv.markRead': 'Mark as read',
  'chat.drop.hint': 'Drop files here to attach',
  'chat.quickSwitcher.title': 'Jump to a chat',
  'chat.quickSwitcher.placeholder': 'Search contact, group or npub…',
  'chat.quickSwitcher.empty': 'No chats or contacts found',
  'chat.quickSwitcher.groupBadge': 'Group',
  'chat.quickSwitcher.contactBadge': 'Contact',
  'chat.quickSwitcher.hint': '↑↓ navigate · Enter open · Esc close',

  // ── Chat: bolla del messaggio, media e menu ───────────────────────────────
  // Le etichette di caricamento cifrato sono una chiave per tipo e non una
  // frase composta: in italiano il participio deve concordare («Carica immagine
  // (cifrata)» ma «Scarica allegato (cifrato)»), e l'originale le trattava
  // tutte al maschile. Componendo, quella concordanza non si può esprimere.
  'chat.bubble.imageRemoved': '[image removed]',
  'chat.bubble.loadImage': 'Load image',
  'chat.bubble.loadAudio': 'Load audio',
  'chat.bubble.audioSpeed': 'Playback speed',
  'chat.audio.play': 'Play voice message',
  'chat.audio.pause': 'Pause voice message',
  'chat.audio.seek': 'Audio playback position',
  'chat.bubble.loadVideo': 'Load video',
  'chat.bubble.loadEncrypted.image': 'Load image (encrypted)',
  'chat.bubble.loadEncrypted.audio': 'Load audio (encrypted)',
  'chat.bubble.loadEncrypted.video': 'Load video (encrypted)',
  'chat.bubble.loadEncrypted.file': 'Download attachment (encrypted)',
  'chat.bubble.downloadFile': 'Download file',
  'chat.bubble.riskyFileWarning': 'Potentially risky file: only open if you trust the sender.',
  'chat.bubble.downloadAnyway': 'Download anyway',
  'chat.bubble.decrypting': 'Decrypting the attachment…',
  'chat.bubble.decryptFailed': 'Media decryption failed',
  'chat.bubble.mediaRemoved': '[media removed: invalid URL]',
  'chat.bubble.options': 'Message options',
  'chat.bubble.retryTitle': 'Send failed, tap to retry',
  'chat.bubble.retryAria': 'Send failed, retry',
  'chat.bubble.retry': 'Retry',
  'chat.bubble.sent': 'Sent',
  'chat.bubble.reaction.mine': 'Your reaction',
  'chat.bubble.reaction.contact': 'Contact’s reaction',
  'chat.bubble.reactWith': 'React with {emoji}',
  'chat.bubble.delivery': 'Delivery details',
  'chat.bubble.copyText': 'Copy text',
  'chat.bubble.reply': 'Reply',
  'chat.bubble.forward': 'Forward',
  'chat.bubble.select': 'Select',
  'chat.bubble.pin': 'Pin message',
  'chat.bubble.unpin': 'Unpin message',
  'chat.pin.bannerTitle': 'Pinned message',
  'chat.pin.bannerTitleCount': 'Pinned message · {current}/{total}',
  'chat.pin.modalTitle': 'Pinned messages ({count})',
  'chat.pin.showAll': 'View all pinned messages',
  'chat.pin.unpin': 'Unpin',
  'chat.pin.pinnedBadge': 'Pinned',
  'chat.bubble.deleteConfirm': 'Delete from this device?',
  'chat.bubble.delete': 'Delete',
  'chat.bubble.cancel': 'Cancel',
  'chat.bubble.deleteEveryone': 'Delete for everyone',
  'chat.bubble.deleteEveryone.title':
    'Asks the recipient to delete their copy. Not guaranteed.',
  'chat.bubble.lightbox': 'Enlarged image',
  'chat.lightbox.zoomIn': 'Zoom in',
  'chat.lightbox.zoomOut': 'Zoom out',
  'chat.lightbox.resetZoom': 'Reset zoom',
  'chat.lightbox.close': 'Close image',
  'chat.selection.count': { one: '{count} selected', other: '{count} selected' },
  'chat.selection.clear': 'Clear selection',
  'chat.selection.copy': 'Copy selected',
  'chat.selection.forward': 'Forward selected',
  'chat.selection.delete': 'Delete selected',
  'chat.selection.deleteConfirm': {
    one: 'Delete {count} message from this device?',
    other: 'Delete {count} messages from this device?',
  },
  'chat.mentions.title': 'Mention a member',

  // ── Chat: finestra della conversazione ────────────────────────────────────
  'chat.timer.off': 'Disabled',
  'chat.timer.1h': '1 hour',
  'chat.timer.1d': '1 day',
  'chat.timer.1w': '1 week',
  'chat.error.notSent': 'Message not sent: tap “Retry” on the bubble.',
  'chat.error.mediaNotSent': 'Media not sent: tap “Retry” on the bubble.',
  'chat.error.retryFailed': 'Retry failed. Try again later.',
  'chat.error.locationFailed': 'Location not sent. Check your connection and try again.',
  // L'italiano distingue singolare e plurale, l'inglese no: le due forme ci
  // sono comunque, così `Intl.PluralRules` sceglie e il `=== 1` scritto a mano
  // sparisce. Vale per tutte le chiavi di questa sezione che contano oggetti.
  'chat.unread.label': { one: '{count} unread', other: '{count} unread' },
  'chat.scroll.unread': { one: '{count} unread message', other: '{count} unread messages' },
  'chat.scroll.unreadAria': {
    one: '{count} unread message, go to the latest',
    other: '{count} unread messages, go to the latest',
  },
  'chat.scroll.latest': 'Go to the latest message',
  'chat.profile.changed.title': 'This contact’s profile changed, tap to see what',
  'chat.profile.changed': 'This contact’s profile changed',
  'chat.nip05.verified': 'NIP-05 verified',
  'chat.nip05.notVerifiable':
    'NIP-05 not verifiable (domain not responding or different pubkey)',
  'chat.nip05.checking': 'Checking NIP-05…',
  'chat.nip05.notVerifiedShort': 'not verified',
  'chat.nip05.checkingShort': 'checking',
  'chat.contact.remove': 'Remove from contacts',
  'chat.contact.save': 'Save to contacts',
  'chat.dismissError': 'Dismiss error',
  'chat.forward.title': 'Forward to…',
  'chat.contacts.title': 'Contacts',
  'chat.forward.empty': 'No destination available.',
  'chat.forwarded': 'Message forwarded',
  'chat.nickname.set': 'Set nickname',
  'chat.nickname.placeholder': 'Nickname…',
  'chat.videoCall': 'Video call',
  'chat.timer.title': 'Ephemeral messages',
  'chat.loadingMessages': 'Loading messages…',
  // Due frasi intere separate da un `<br />`: restano due chiavi, perché sono
  // due frasi compiute e non una sola spezzata a metà.
  'chat.empty.noMessages': 'No messages yet.',
  'chat.empty.startConversation': 'Start the conversation!',
  'chat.empty.e2e': 'Messages are end-to-end encrypted',
  'chat.nip46.authorize':
    'Open [[nsec.app]] on your device and authorize the operation, then try again.',

  // ── Chat: guscio, menu account e notifiche ────────────────────────────────
  // `La mia identità`, `Impostazioni` e `Allegato` NON hanno una chiave nuova:
  // riusano `auth.identity.title`, `settings.title` e `chat.attachment`, che
  // rendono la stessa parola con lo stesso senso. Duplicarle qui creerebbe due
  // stringhe che possono divergere al primo ritocco.
  'chat.accountMenu': 'Account menu',
  'chat.landmark.title': 'Flectos chats',
  'chat.landmark.list': 'Conversations',
  'chat.landmark.chat': 'Open conversation',
  'chat.sidebar.resize': 'Resize sidebar',
  'chat.backToList': 'Back to the list',
  'chat.moreActions': 'More actions',
  'chat.nip05.verifiedShort': 'verified',
  'chat.menu.drive': 'Files (Drive)',
  'chat.menu.contacts': 'Contacts',
  // Due chiavi e non una frase composta: l'italiano mette l'aggettivo dopo il
  // sostantivo, l'inglese prima, e `Tema chiaro` non si spezza a metà.
  'chat.menu.themeLight': 'Light theme',
  'chat.menu.themeDark': 'Dark theme',
  'chat.joinRequest': 'Join request from {name}',
  'chat.search.inMessages': 'Search in messages',
  'chat.newConversation': 'New conversation',
  'chat.newConversation.long': 'Start a new conversation',
  'chat.noOpenConversation': 'No conversation open',
  'chat.selectConversation': 'Select a chat from the list or start a new one.',
  'chat.newChat': 'New chat',
  // ── Chat: card di file condiviso, posizione, microfono e ricerca ──────────
  // `chat.location.accuracy` porta il separatore dentro la frase e non nel
  // JSX: «· precisione ~50 m» è una cosa sola, e in inglese la parola cambia
  // posto rispetto al numero.
  'chat.share.fallbackName': 'Shared file',
  'chat.share.cardSubtitle': 'Shared file · E2E encrypted',
  'chat.location.previewAria': 'Location preview',
  'chat.location.fallbackLabel': 'Shared location',
  'chat.location.accuracy': '· accurate to {radius}',
  'chat.location.openInMaps': 'Open in maps →',
  // Quattro messaggi distinti e non uno generico: dicono cose diverse su cosa
  // fare (concedere il permesso, collegare un microfono, chiudere l'altra app,
  // cambiare browser), ed è quella differenza a essere utile.
  'chat.mic.denied': 'Microphone permission denied. Allow microphone access to record.',
  'chat.mic.notFound': 'No microphone available.',
  'chat.mic.busy': 'The microphone is in use by another app.',
  'chat.mic.unsupported': 'Recording could not start in this browser.',
  'chat.mic.notSupported': 'Voice recording is not supported in this browser.',
  // Etichetta del pulsante del microfono, letta solo dallo screen reader:
  // l'icona da sola non dice né cosa fa né in che stato è.
  'chat.voice.record': 'Tap to record',
  'chat.voice.stop': 'Tap to stop',
  'chat.voice.cancel': 'Discard recording',
  'chat.voice.pause': 'Pause recording',
  'chat.voice.resume': 'Resume recording',
  'chat.voice.elapsed': 'Recording: {time}',
  // `search.*` e non `chat.*`: questo pannello cerca in tutti i messaggi, non
  // dentro una conversazione, ed è un'area a sé. `search.title` riusa
  // `chat.search.inMessages`, che rende le stesse parole con lo stesso senso.
  'search.placeholder': 'Search messages…',
  'search.error': 'Search failed. Try changing the search text.',
  'search.more': 'Show more results',
  'search.unknownDate': 'Date unavailable',
  'search.cancel': 'Cancel',
  'search.hint': 'Type at least one character to search your local messages.',
  'search.noResults': 'No results',
  'search.groupBadge': 'group',
  // Due conteggi indipendenti nella stessa frase («3 risultati in 2
  // conversazioni»). Il motore sceglie UNA forma plurale per chiave, quindi i
  // due plurali sono due chiavi a sé e la frase esterna è una terza: si compone
  // di SINTAGMI già tradotti, non di pezzi di frase, ed è la stessa struttura di
  // `chat.group.meta`.
  'search.results': { one: '{count} result', other: '{count} results' },
  'search.conversations': { one: '{count} conversation', other: '{count} conversations' },
  'search.count': '{results} in {conversations}',
  'search.noMatch': 'No message contains “{query}”.',
  /** Prefisso dei messaggi propri; la spaziatura la mette il JSX. */
  'search.ownPrefix': 'You ·',
  // ── Chat: verbi condivisi ─────────────────────────────────────────────────
  // Chiavi nominate per CONCETTO e non per widget, così sono riusabili senza
  // che il nome menta sul contesto: è la stessa regola per cui `settings.title`
  // e `chat.attachment` si riusano, mentre `chat.bubble.cancel` (nome legato a
  // un widget) no. Le chiavi widget-named già esistenti restano dove sono: non
  // si toccano file già tradotti e verificati solo per uniformare un nome.
  'chat.action.cancel': 'Cancel',
  'chat.action.close': 'Close',
  'chat.action.save': 'Save',
  'chat.action.add': 'Add',
  'chat.action.remove': 'Remove',
  'chat.action.edit': 'Edit',
  'chat.action.confirm': 'Confirm',
  'chat.action.copy': 'Copy',
  'chat.action.copied': 'Copied',

  // ── Chat: risoluzione di npub / NIP-05 ────────────────────────────────────
  // Quattro file ripetono questi errori (contatti, nuova chat, nuovo gruppo,
  // info gruppo) e le stringhe NON sono tutte uguali: dove differiscono, la
  // differenza è voluta e ognuna ha la sua chiave.
  'chat.resolve.notFound': 'NIP-05 identity not found. Check the identifier.',
  'chat.resolve.notFoundRetry': 'NIP-05 identity not found. Check the identifier and try again.',
  'chat.resolve.searchFailed':
    'Search failed. Check your connection or the identifier.',
  'chat.resolve.searchFailedNip05': 'NIP-05 lookup failed. Check your connection.',
  'chat.resolve.notValid': 'npub, hex pubkey or NIP-05 (name@domain) not valid.',
  'chat.resolve.invalidEntry':
    'Enter an npub1…, a hex pubkey or a NIP-05 identifier (e.g. name@domain.com).',
  'chat.resolve.invalidEntryRetry':
    'Enter a valid npub1…, hex pubkey or NIP-05 identifier (e.g. name@domain.com).',
  'chat.resolve.self': 'You cannot add yourself.',
  'chat.resolve.alreadyAdded': 'Already added.',

  // ── Chat: dettagli di consegna ────────────────────────────────────────────
  // Il suffisso «- 1/3 accepted» è condizionale, quindi non può stare nella
  // stessa chiave del titolo: si compone con uno spazio, che non è un pezzo di
  // frase. `accepted` ha due forme perché in italiano «accettato/accettati»
  // concorda, e l'originale le trattava sempre al singolare.
  'chat.delivery.title': 'Delivery details',
  'chat.delivery.dmRelays': 'Recipient’s DM relays',
  'chat.delivery.noData': 'No data.',
  'chat.delivery.noneFound':
    'None found, {source}. The message went out only to your relays: if the recipient has an inbox, it will not arrive there.',
  'chat.delivery.published': 'Published to',
  'chat.delivery.accepted': { one: '- {accepted}/{total} accepted', other: '- {accepted}/{total} accepted' },
  'chat.delivery.noDataSent':
    'No data: the message was sent before the app was opened, or the relays have not answered yet.',
  'chat.delivery.receivedBy': 'Received from',
  'chat.delivery.copyNotBack': 'Your own copy has not come back from the relays yet.',
  'chat.delivery.noDataLocal':
    'No data: the message was already in the local archive from a previous session.',
  'chat.delivery.tracesInMemory':
    'Traces live in memory only and are cleared when you reload the page.',

  // ── Chat: rubrica ─────────────────────────────────────────────────────────
  // Il titolo riusa `chat.menu.contacts`, che rende «Rubrica» con lo stesso
  // senso. `chat.contacts.title` NON andava bene: in italiano dice «Contatti»,
  // e cambiarlo qui cambierebbe una schermata già tradotta.
  'chat.contactsPanel.intro':
    'Save a contact with [[npub]], a hex pubkey or [[NIP-05]]. Your contacts stay on this device.',
  'chat.contactsPanel.placeholder': 'npub1… or name@domain.com',
  'chat.contactsPanel.empty': 'No contacts saved',
  'chat.contactsPanel.chat': 'Chat',

  // ── Chat: nuova conversazione ─────────────────────────────────────────────
  'chat.newChatModal.tabPrivate': 'Private chat',
  'chat.newChatModal.tabGroup': 'Group',
  'chat.newChatModal.intro':
    'Paste the recipient’s [[npub]], hex pubkey or [[NIP-05]] identifier (e.g. [[m]]name@domain.com[[/m]]).',
  'chat.newChatModal.placeholder': 'npub1…, hex, or name@domain.com',
  'chat.newChatModal.start': 'Start chat',
  'chat.newChatModal.inputLabel': 'Contact: npub, hex or NIP-05 address',
  'chat.qrScan.open': 'Scan a QR code',
  'chat.qrScan.title': 'Scan a QR code',
  'chat.qrScan.starting': 'Starting the camera…',
  'chat.qrScan.aim': "Fit the contact's QR code inside the frame",
  'chat.qrScan.notContact': 'This QR code is not a Nostr contact or a Flectos invite',
  'chat.qrScan.noQrInPhoto': 'No readable QR code in this image',
  'chat.qrScan.denied': 'Camera access denied. You can allow it in your browser settings, or pick a photo of the QR code.',
  'chat.qrScan.noCamera': 'No camera available. Pick a photo or a screenshot of the QR code.',
  'chat.qrScan.cameraError': "The camera didn't start. Try again or pick a photo of the QR code.",
  'chat.qrScan.fromPhoto': 'Pick a photo',
  'chat.qrScan.readingPhoto': 'Reading the photo…',
  'chat.qrScan.privacy': 'The QR code is read on your device: images are not sent anywhere.',
  // ── Chat: modulo del gruppo (nuovo gruppo e info gruppo) ─────────────────
  // Chiavi condivise fra i due modali che compongono lo stesso modulo: nome,
  // accesso, aggiunta/rimozione di un membro. Condivise perché sono la STESSA
  // riga con lo stesso senso, non per risparmiare chiavi.
  'chat.groupForm.namePlaceholder': 'Group name',
  'chat.groupForm.memberPlaceholder': 'npub1…, hex pubkey or name@domain.com',
  'chat.groupForm.addMember': 'Add member',
  'chat.groupForm.removeMember': 'Remove member',
  'chat.groupForm.access': 'Access',
  // Maiuscole diverse da `chat.group.access.open/closed` (minuscole): sono
  // etichette di un pulsante, non aggettivi dentro una frase, e in inglese la
  // differenza si vede.
  'chat.groupForm.accessClosed': 'Closed',
  'chat.groupForm.accessOpen': 'Open',
  'chat.groupForm.resolving': 'Resolving NIP-05…',
  'chat.groupForm.addFailed': 'Could not add',
  'chat.groupForm.creating': 'Creating…',

  'chat.newGroup.title': 'Create group',
  'chat.newGroup.create': 'Create',
  'chat.newGroup.createFailed': 'Creation failed',
  'chat.newGroup.type': 'Type',
  'chat.newGroup.sizeSmall': 'Small (≤10)',
  'chat.newGroup.sizeLarge': 'Large (>10)',
  // L'italiano diceva «Membri (1)»: il conteggio è un numero che l'utente vede,
  // quindi la forma singolare esiste davvero e la sceglie `Intl.PluralRules`.
  'chat.groupForm.members': { one: 'Member ({count})', other: 'Members ({count})' },
  // ── Chat: info gruppo ─────────────────────────────────────────────────────
  'chat.groupInfo.title': 'Group info',
  'chat.groupInfo.alreadyMember': 'Already a member of this group.',
  'chat.groupInfo.editMeta': 'Edit name and picture',
  'chat.groupInfo.copyInviteLink': 'Copy invite link',
  'chat.groupInfo.linkCopied': 'Link copied!',
  'chat.groupInfo.leaveConfirm': 'Leave the group?',
  'chat.groupInfo.leaveShort': 'Leave',
  'chat.groupInfo.leave': 'Leave group',
  // Il nome del tipo di gruppo è la sigla tecnica del protocollo: resta
  // identica, ma sta nel dizionario perché una lingua futura può traslitterarla.
  'chat.groupInfo.typeMultiRecipient': 'NIP-17 multi-recipient',
  'chat.group.key': 'Symmetric key',
  'chat.groupInfo.pendingRequests': 'Pending requests ({count})',
  'chat.groupInfo.disclosureOpen':
    'Open group: whoever joins receives the current key and can read the messages already written, up to the last key change.',
  'chat.groupInfo.disclosureClosed':
    'Whoever joins receives a new key: messages written before stay unreadable to them. The key change is sent to all members.',
  'chat.groupInfo.rotating': 'Rotating key…',
  'chat.groupInfo.rotate': 'Rotate key',
  'chat.groupInfo.rotateHint': 'Generates a new key and redistributes it to the members',
  'chat.action.saving': 'Saving…',
  // ── Chat: scheda profilo ──────────────────────────────────────────────────
  'chat.profileModal.title': 'Profile',
  'chat.profileModal.you': '(you)',
  'chat.profileModal.copyNpub': 'Copy npub',
  'chat.profileModal.changedExplain':
    'It may simply be that they updated their profile. But a relay can change that data too: if you are unsure, compare the safety number below before continuing.',
  'chat.profileModal.dismissChanged': 'Got it, do not show this again',
  /** Etichetta del numero di sicurezza: è il nome del concetto, non «sicurezza» in generale. */
  'chat.profileModal.safetyLabel': 'safety',
  'chat.profileModal.safetyEmojis': 'Safety verification emojis',
  'chat.profileModal.markVerified': 'Mark contact as verified',
  'chat.profileModal.verifiedBadge': 'Verified contact',
  'chat.profileModal.verifyQr': 'Verify with QR',
  'chat.profileModal.hideQr': 'Hide QR',
  'chat.profileModal.scanQr': 'Scan contact QR',
  'chat.profileModal.qrHint': 'Have the contact scan this QR, or scan theirs to verify automatically.',
  'chat.profileModal.qrMatched': 'Identity verified via QR code.',
  'chat.profileModal.qrMismatch': 'QR code does not match this contact. Do not trust this chat until verified in person.',
  'chat.profileModal.qrInvalid': 'This QR code is not a Flectos safety code or Nostr identity.',
  'chat.profileModal.copySafetyNumber': 'Copy the safety number',
  'chat.profileModal.safetySelf':
    'Every conversation has a different number: compare it with the person who writes to you, not with yourself.',
  'chat.profileModal.safetyOther':
    'Read it aloud or compare it in person: if it matches, you are using the right keys. If it does not, one of you is talking to someone else.',
  'chat.profileModal.openChat': 'Open chat',
  'chat.profileModal.inContacts': 'In contacts',

  // ── Chat: condivisione della posizione ────────────────────────────────────
  // Due frasi COMPLETE e non una più un suffisso: la coda «e la posizione
  // precisa non viene inviata» è condizionale, e comporla fuori dalla chiave
  // spezzerebbe la frase. Il raggio resta in grassetto perché è marcato con
  // `[[...]]` e reso da `Trans`.
  'chat.locationShare.title': 'Share location',
  'chat.locationShare.unsupported': 'Geolocation is not available on this device.',
  'chat.locationShare.denied':
    'Location permission denied. Allow it in your browser settings.',
  'chat.locationShare.failed': 'Could not get your location. Try again.',
  'chat.locationShare.locating': 'Getting your location…',
  'chat.locationShare.precision': 'Precision',
  'chat.locationShare.sharedArea': 'Shared area: [[{radius}]]',
  'chat.locationShare.sharedAreaExact':
    'Shared area: [[{radius}]], and the precise location is not sent.',
  'chat.locationShare.labelOptional': 'Label (optional)',
  'chat.locationShare.labelPlaceholder': 'E.g. Home, Central Bar…',
  'chat.locationShare.send': 'Send location',
  // ── Chat: finestra del gruppo ─────────────────────────────────────────────
  'chat.you': 'You',
  'chat.quotedMessage': 'Quoted message',
  'chat.group.typeNip17': 'NIP-17',
  'chat.group.noKey': 'No group key available',
  'chat.group.notFound': 'Group not found',
  'chat.group.noMessages': 'No messages in this group.',
  'chat.group.writeFirst': 'Write the first one!',
  'chat.group.encrypted': 'Group messages are encrypted',
  'chat.group.removed':
    'You are no longer part of this group. You can still read the messages.',
  // FL-03: gruppo nato da un invito di uno sconosciuto e non ancora confermato.
  // Testo breve e non allarmistico: la chat FUNZIONA, si sta solo chiedendo se
  // quella persona può avere autorità sull'elenco dei membri.
  'chat.group.unconfirmed.title': 'Unverified group',
  'chat.group.unconfirmed.body': "You were added by someone who is not in your contacts. Confirm the group before sending messages or allowing changes to its members.",
  'chat.group.unconfirmed.confirm': 'Confirm group',
  'chat.group.unconfirmed.reject': 'Leave group',
  'chat.forward.failed': 'Forward failed',
  // Stanno con gli altri `chat.error.*`: sono gli esiti di un invio, non
  // messaggi di una schermata.
  'chat.error.relayFailed': 'Could not reach the relays, try again',
  'chat.error.sendFailed': 'Send failed',
  'chat.group.error.signerTimestamp': 'Group update was not published: the signer changed the requested timestamp. To modify this group, use a signer that preserves it.',
  'chat.error.mediaNotEncrypted': 'Media not encrypted',
  'chat.error.mediaSendFailed': 'Media send failed',
  'chat.groupInfo.approve': 'Approve',
  'chat.groupInfo.reject': 'Reject',

  // ── Componenti ui/ condivisi ──────────────────────────────────────────────
  // Etichette, aria-label e testi dei banner che compaiono in tutta l'app.
  // `ui.relay.inbox` è un nome di prodotto e resta identico nelle due lingue.
  'ui.theme.toLight': 'Switch to light mode',
  'ui.theme.toDark': 'Switch to dark mode',
  'ui.theme.light': 'Light mode',
  'ui.theme.dark': 'Dark mode',
  'ui.modal.back': 'Back',
  'ui.modal.close': 'Close',
  'ui.confirm.cancel': 'Cancel',
  'ui.confirm.deleteForEveryone.title': 'Delete message for everyone?',
  'ui.confirm.deleteForEveryone.body': 'This removes your local copy and asks the other participant(s) to delete theirs. Delivery is best-effort and not guaranteed.',
  'ui.confirm.deleteForEveryone.action': 'Delete for everyone',
  'ui.confirm.blockAndDelete.title': 'Block and delete request?',
  'ui.confirm.blockAndDelete.body': 'This blocks the sender and deletes this conversation from your device.',
  'ui.confirm.blockAndDelete.action': 'Block & delete',
  'ui.confirm.removeMember.title': 'Remove member?',
  'ui.confirm.removeMember.body': 'Remove “{name}” from this group?',
  'ui.confirm.removeMember.action': 'Remove member',
  'ui.confirm.disablePasskey.title': 'Disable passkey unlock?',
  'ui.confirm.disablePasskey.body': 'This removes the local passkey and requests deletion of its encrypted relay backup. Make sure you have your nsec saved.',
  'ui.confirm.disablePasskey.action': 'Disable',
  'ui.confirm.revokeShare.title': 'Revoke share link?',
  'ui.confirm.revokeShare.body': 'Remove the public share link for “{name}”? Anyone who already downloaded the file keeps their copy.',
  'ui.confirm.revokeShare.action': 'Revoke',
  'ui.confirm.resetRelays.title': 'Reset relays to defaults?',
  'ui.confirm.resetRelays.body': 'Replace your current custom relay list with the default Flectos relays.',
  'ui.confirm.resetRelays.action': 'Reset to defaults',
  'ui.dismiss': 'Dismiss',
  'ui.avatar.openProfile': 'Open the profile of {name}',
  'ui.groupPicture.uploadFailed': 'Upload failed',
  'ui.groupPicture.change': 'Change group photo',
  'ui.groupPicture.remove': 'Remove',
  'ui.install.text': 'Install the app for a better experience',
  'ui.install.button': 'Install',
  'ui.install.iosHint': 'Tap Share → Add to Home Screen to install Flectos and enable notifications',
  'ui.install.iosTitle': 'Add Flectos to Home Screen for notifications on iPhone/iPad',
  'ui.install.iosShowSteps': '2 steps',
  'ui.install.iosHide': 'Hide',
  'ui.install.iosStep1': 'Tap the Share button at the bottom of Safari.',
  'ui.install.iosStep2': 'Choose “Add to Home Screen”, then open Flectos from the icon.',
  'ui.notifications.text': 'Enable notifications to get alerts about new messages.',
  'ui.notifications.enable': 'Enable',
  'ui.notifications.later': 'Not now',
  'ui.update.available': 'A new version is available',
  'ui.update.later': 'Later',
  'ui.update.reload': 'Reload',
  'ui.relay.aria': 'Relay status',
  'ui.relay.count': '{connected}/{total} relays',
  'ui.relay.ariaCount': 'Relay status: {connected} of {total} connected',
  'group.role.admin': 'admin',
  'ui.relay.connected': 'Connected',
  'ui.relay.connecting': 'Connecting…',
  'ui.relay.error': 'Error',
  'ui.relay.configured': 'Configured relays',
  'ui.relay.services': 'Services',
  'ui.relay.inbox': 'Flectos Inbox',
  'ui.relay.offline': 'You are offline — messages cannot be sent or received',
  'ui.relay.allDown': 'No relays connected — reconnecting…',

  // ── Pannello di debug ─────────────────────────────────────────────────────
  // Pannello diagnostico mostrato dentro l'app. `BUG-20` e i nomi dei relay
  // restano identici: sono riferimenti, non testo da tradurre.
  'debug.title': '🐞 Incoming debug (BUG-20)',
  'debug.clear': 'Clear',
  'debug.live': 'Live',
  'debug.stored': 'Stored',
  'debug.yes': 'YES',
  'debug.no': 'NO',
  // `metodo: NIP-07` — l'etichetta e il valore sono due cose distinte, e il
  // segnaposto tiene l'ordine delle parole dalla parte del traduttore.
  'debug.authMethod': 'method: {name}',
  'debug.method.privkey': 'Imported key',
  'debug.method.worker': 'Worker (local key)',
  'debug.method.nip07': 'NIP-07 extension',
  'debug.method.nip46': 'NIP-46 remote signer',
  'debug.method.none': 'None',
  'debug.authNone':
    'No AUTH method active: relays that require NIP-42 (damus, snort) will not deliver messages.',
  'debug.noSubscription': 'Subscription not started yet.',
  'debug.tag.ok': 'OK',
  'debug.tag.failed': 'FAILED',
  'debug.tag.requested': 'in progress',
  'debug.tag.none': 'no AUTH',
  'debug.noEvents':
    'No kind:1059 event received. Send a message from the other device and check whether it shows up here with phase “live”.',
  /** Una riga sola con tre valori: la virgola è italiana, il `·` no. */
  'debug.received': 'received {time} · created_at {mins} min ago · via {relay}',
  'debug.log': 'Log',

  // ── Donazioni ─────────────────────────────────────────────────────────────
  'donate.title': 'Support Flectos',
  'donate.intro':
    'Flectos is free, with no ads and no data collection. If you want to support development you can send a few sats over Lightning: no middleman, they go straight to the project.',
  'donate.changeAmount': 'Change amount',
  'donate.qrInvoice': 'QR code of the invoice for {amount} sats',
  'donate.copied': 'Copied!',
  'donate.copy': 'Copy',
  'donate.openWallet': 'Open in wallet',
  'donate.afterPayment':
    'Once you have paid you can close this window. The request expires within an hour: if it does, generate a new one.',
  'donate.customPlaceholder': 'Other amount',
  'donate.customAria': 'Custom amount in sats',
  'donate.range': 'Amount between {min} and {max} sats.',
  'donate.generating': 'Generating the request…',
  'donate.donateAmount': 'Donate {amount} sats',
  'donate.donate': 'Donate',
  'donate.defaultLabel': 'Support',
  'donate.hideAddress': 'Hide address',
  'donate.preferAddress': 'Prefer the Lightning address?',
  'donate.qrAddress': 'QR code of the Lightning address {address}',
  'donate.onNostr': 'Are you on Nostr?',
  'donate.zap': 'Zap the Flectos profile from your favourite client.',
  'donate.openClient': 'Open in a Nostr client',
  'donate.copyNpub': 'Copy npub ({short})',
  'donate.errorUnavailable': 'Service temporarily unavailable.',
  'donate.errorGenerate': 'Could not generate the request.',

  // ── Upgrade: pezzi condivisi dalle tre modali ─────────────────────────────
  // Chiamate, inbox e spazio hanno lo stesso flusso (reserve → invoice → QR →
  // polling) e le stesse frasi. Stanno qui una volta sola: tre copie sarebbero
  // tre punti in cui la stessa frase può divergere.
  'upgrade.done': 'Done',
  'upgrade.invoiceCopied': 'Invoice copied',
  'upgrade.invoiceShort': '{short}… (copy)',
  'upgrade.openWalletAria': 'Open in the Lightning wallet',
  'upgrade.qrAlt': 'Lightning invoice QR code',
  'upgrade.waiting': 'Waiting for payment…',
  'upgrade.invoiceExpired': 'This reservation has expired. Close and reopen this window to check its status.',
  'upgrade.waitingShort': 'Please wait…',
  'upgrade.errStub': 'Lightning is not configured in this environment (stub response).',
  'upgrade.errStubLong':
    'Lightning is not configured in this environment (stub response): set PHOENIXD_URL and PHOENIXD_PASSWORD on the preview and redeploy.',
  'upgrade.errPayment': 'Payment is unavailable right now. Try again shortly.',
  'upgrade.errGeneric': 'The operation failed. Try again shortly.',

  // ── Upgrade: chiamate ─────────────────────────────────────────────────────
  // `{amount}` può essere VUOTO: l'importo compare fra parentesi solo se il
  // server lo ha restituito. Lo spazio prima del segnaposto sta nella frase,
  // così senza importo non restano due spazi.
  'upgrade.calls.title': 'Turn on calls',
  'upgrade.calls.activated': 'Calls active!',
  'upgrade.calls.activatedBody':
    'You can now also route calls over the relay and avoid revealing your IP address.',
  'upgrade.calls.payInvoice': 'Pay this Lightning invoice{amount} to turn on calls.',
  'upgrade.calls.loadErr': 'Activation is unavailable right now.',
  'upgrade.calls.pitch':
    '1:1 calls are [[encrypted end to end]] and do not go through any server. With an active plan you unlock the [[Flectos relay]]: calls connect even behind the most restrictive networks, and you can hide your IP address from the contact. You pay in Lightning, with no account.',
  'upgrade.calls.noPlan':
    'Without a plan calls still work in most cases, but not when one of the two networks is too restrictive. If you have your own TURN server you can use it for free: it is configured below.',
  'upgrade.calls.perDay': '{price} sat/day',
  'upgrade.period.1d': '1 day',
  'upgrade.period.1w': '1 week',
  'upgrade.period.1m': '1 month',
  'upgrade.period.1y': '1 year',

  // ── Upgrade: inbox relay ──────────────────────────────────────────────────
  'upgrade.inbox.title': 'Turn on the relay inbox',
  'upgrade.inbox.activated': 'Inbox active!',
  'upgrade.inbox.activatedBody': 'Your messages will be kept with guaranteed retention.',
  'upgrade.inbox.payInvoice': 'Pay this Lightning invoice{amount} to turn on the inbox.',
  'upgrade.inbox.loadErr': 'Inbox activation is unavailable right now.',
  'upgrade.inbox.pitch':
    'A personal relay with [[guaranteed retention]]: your messages stay available even if the other relays discard them. You pay in Lightning, with no account.',
  'upgrade.inbox.tier.plus': 'Plus',
  'upgrade.inbox.tier.base': 'Base',
  'upgrade.inbox.tier.yearly': 'yearly',
  'upgrade.inbox.tier.monthly': 'monthly',
  // La durata è una voce SOLA con plurale: l'italiano dice «1 giorno» e
  // «2 giorni», l'inglese «1 day» e «2 days», e `Intl.PluralRules` sceglie.
  // Il codice precedente scriveva `${d} giorni` e avrebbe detto «1 giorni».
  'upgrade.inbox.retention.year': 'Retention: up to 1 year',
  'upgrade.inbox.retention.days': {
    one: 'Retention: {count} day',
    other: 'Retention: {count} days',
  },

  // ── Upgrade: spazio Blossom ───────────────────────────────────────────────
  'upgrade.space.title': 'Increase your space',
  'upgrade.space.activated': 'Space activated!',
  'upgrade.space.activatedBody': 'You now have {label} of encrypted space.',
  'upgrade.space.payInvoice': 'Pay this Lightning invoice{amount} to turn on {label}.',
  'upgrade.space.loadErr': 'Buying space is unavailable right now.',
  'upgrade.space.pitch':
    'Encrypted space for your blobs (attachments and backups). You pay in Lightning, with no account.',
  'upgrade.space.trialName': 'Trial',
  'upgrade.space.trial': 'Trial · {mb} MB',
  'upgrade.space.trialPrice': '{price} / month',
  'upgrade.space.trialBody': 'To try attachments out, 1 month. Or pick the GB below.',
  'upgrade.space.yearly': 'Yearly',
  'upgrade.space.yearlyBonus': '· 2 months free',
  'upgrade.space.monthly': 'Monthly',
  'upgrade.space.howMuch': 'How much space?',
  'upgrade.space.custom': 'Custom',
  'upgrade.space.perYear': '/ year',
  'upgrade.space.perMonth': '/ month',
  'upgrade.space.approxPerMonth': '≈ {price} / month',
  'upgrade.space.invalidGb': 'Enter a number of GB between 1 and {max}.',
  'upgrade.space.buy': 'Buy {gb} GB',

  // ── Chiamate: pulsanti, cronologia, squillo, schermata ────────────────────
  // La cronologia NON si compone per concatenazione: ogni esito è una chiave
  // con `{kind}` e `{duration}`. Il codice precedente costruiva la frase con
  // `${tipo} ${direzione}`, che congela l'ordine delle parole.
  'calls.buttons.blocked': 'Contact blocked',
  'calls.buttons.alreadyInCall': 'A call is already in progress',
  'calls.buttons.voice': 'Voice call',
  'calls.kind.call': 'Call',
  'calls.kind.video': 'Video call',
  'calls.incoming.video': 'Incoming video call',
  'calls.incoming.voice': 'Incoming call',
  'calls.incoming.accept': 'Answer',
  'calls.incoming.reject': 'Decline',
  'calls.relayBlocked.titleOut': 'The call did not start',
  'calls.relayBlocked.titleIn': "You haven't answered yet",
  'calls.relayBlocked.bodyOut':
    "The server that hides your IP address isn't responding. You chose never to show it, so the call was stopped.",
  'calls.relayBlocked.bodyIn':
    "The server that hides your IP address isn't responding. You chose never to show it, so answering was stopped. The call is still ringing.",
  'calls.relayBlocked.cancel': 'Cancel',
  'calls.relayBlocked.proceedOut': 'Call anyway',
  'calls.relayBlocked.proceedIn': 'Answer anyway',
  'calls.relayBlocked.noteOut':
    'If you call anyway, the other person will be able to see your IP address, which shows roughly where you are.',
  'calls.relayBlocked.noteIn':
    'If you answer anyway, the other person will be able to see your IP address, which shows roughly where you are.',
  'calls.incoming.relayNote':
    'By answering, the call goes through the relay: your network address is not revealed to the contact.',
  'calls.incoming.directNote':
    'By answering, your network address becomes visible to the contact, including the one on your local network. If you let it ring, it does not.',
  'calls.history.answeredOut': '{kind} made · {duration}',
  'calls.history.answeredIn': '{kind} received · {duration}',
  'calls.history.missedIn': '{kind} missed',
  'calls.history.missedOut': '{kind} unanswered',
  'calls.history.declinedIn': '{kind} declined',
  'calls.history.declinedOut': '{kind} declined by the recipient',
  'calls.history.cancelled': '{kind} cancelled',
  'calls.history.failed': '{kind} failed',
  'calls.history.relayUnknown': 'Routed over TURN',
  'calls.history.relayExposed':
    'Routed over TURN, but your address had already been shared with the contact',
  'calls.history.relayHidden':
    'Routed over TURN: your address was never revealed to the contact',
  'calls.overlay.ringing': 'Ringing…',
  'calls.overlay.connecting': 'Connecting…',
  'calls.overlay.peerCameraOn': '{name} turned the camera on',
  'calls.overlay.audioDevice': 'Audio device',
  'calls.overlay.chooseAudio': 'Choose the audio device',
  'calls.overlay.outputN': 'Output {n}',
  'calls.overlay.routeRelayHidden': 'Routed over relay, network address not revealed',
  'calls.overlay.routeRelayExposed':
    'Routed over relay, but your address had already been shared',
  'calls.overlay.routeDirect':
    'Direct connection, your network address is visible to the contact',
  'calls.overlay.micOn': 'Unmute microphone',
  'calls.overlay.micOff': 'Mute microphone',
  'calls.overlay.cameraOn': 'Turn the camera off',
  'calls.overlay.cameraOff': 'Turn the camera on',
  'calls.overlay.hangup': 'End call',
  'calls.overlay.switchCamera': 'Switch camera',
  'calls.overlay.minimize': 'Minimize',
  'calls.overlay.expand': 'Return to call',
  'calls.history.callBack': 'Call back',
  'calls.tab.filterAll': 'All',
  'calls.tab.filterMissed': 'Missed',
  'calls.tab.newCall': 'New call',
  'calls.tab.emptyTitle': 'No calls yet',
  'calls.tab.emptyBody': 'Voice and video calls with your contacts will appear here.',
  'calls.tab.emptyMissed': 'No missed calls',
  'calls.tab.searchPlaceholder': 'Search calls…',
  'calls.tab.disabledNotice': 'Calls are turned off in settings.',
  'calls.tab.openSettings': 'Open settings',
  'calls.tab.openChat': 'Open chat with {name}',
  'calls.tab.callVoice': 'Call {name}',
  'calls.tab.callVideo': 'Video call {name}',
  'calls.newModal.title': 'New call',
  'calls.newModal.searchPlaceholder': 'Search contact or paste npub…',
  'calls.newModal.empty': 'No contacts found. Add contacts in Contacts or paste an npub.',
  'calls.newModal.directCall': 'Call this contact',
  // ── Drive cifrato ─────────────────────────────────────────────────────────
  // La pagina dei file. Voce dell'interfaccia, non marketing: si traduce quello
  // che c'è, senza riscrivere.
  //
  // Nota su `[[...]]`: i marcatori senza tipo rendono con il componente passato
  // a `code` (un `<b>` locale). Sono usati dove il testo JSX originale era
  // spezzato da un elemento inline.
  'drive.title': 'Files',
  'drive.backToChats': 'Back to chats',
  'drive.newFolder': 'New folder',
  'drive.uploading': 'Uploading…',
  'drive.uploadFiles': 'Upload files',

  // Briciole di pane e ordinamento.
  'drive.home': 'Home',
  'drive.searchResults': 'Results for “{query}”',
  'drive.sortBy': 'Sort by',
  'drive.sort.name': 'Name',
  'drive.sort.date': 'Date',
  'drive.sort.size': 'Size',
  'drive.sortDirection': 'Sort direction',
  'drive.viewList': 'List view',
  'drive.viewGrid': 'Grid view',
  'drive.searchFiles': 'Search files',

  // Barra della selezione multipla.
  'drive.selected': { one: '{count} selected', other: '{count} selected' },
  'drive.move': 'Move',
  'drive.download': 'Download',
  'drive.delete': 'Delete',
  'drive.clearSelection': 'Clear selection',

  // Avanzamento. Due chiavi e non una con un pezzo opzionale: il conteggio
  // compare solo per i file multi-chunk, e concatenare un frammento opzionale a
  // una frase è esattamente ciò che il glossario vieta (§7).
  'drive.uploadingNamed': 'Uploading “{name}”',
  'drive.uploadingNamedProgress': 'Uploading “{name}” ({index}/{count})',
  'drive.downloadingNamed': 'Downloading “{name}”',

  // Stati vuoti ed errori del manifest.
  'drive.unavailable': 'Drive unavailable',
  'drive.unavailableHint':
    'Signing in with an nsec (local key) is required to encrypt and sync files.',
  'drive.indexNotLoaded': 'Drive index not loaded',
  'drive.errorUnreachable': 'The encrypted manifest cannot be reached on the server right now.',
  'drive.errorNotReadable':
    'The encrypted manifest cannot be read with the current sign-in (often: you changed login method). I already attempted automatic recovery (rollback to the previous manifest plus old keys and escrow) without success.',
  'drive.readOnly':
    'For safety the Drive is [[read-only]]: I upload and change nothing, so your existing files cannot be overwritten.',
  'drive.wait': 'Please wait…',
  'drive.retryRecovery': 'Retry recovery',
  'drive.retry': 'Try again',
  'drive.resetDrive': 'Reset Drive (start over)',
  'drive.loginMethodHint':
    'Tip: for one account, always use [[the same login method]]. Changing sign-in can make data encrypted with the previous one unreadable.',
  'drive.folderEmpty': 'Folder is empty',
  'drive.dropHint':
    'Drag files here or use “Upload files”. They are encrypted on your device.',

  // Allegati delle chat e scadenza.
  'drive.notEncrypted': 'not encrypted',
  'drive.expiring': 'Expiring',
  'drive.expiresIn': {
    one: 'Expires in {count} day',
    other: 'Expires in {count} days',
  },
  'drive.retentionDays': {
    one: 'Deleted after {count} day',
    other: 'Deleted after {count} days',
  },
  'drive.noExpiry': 'No expiry',

  // Cartelle e azioni sulle righe.
  'drive.renameFolder': 'Rename folder',
  'drive.deleteFolder': 'Delete folder',
  'drive.select': 'Select',
  'drive.deselect': 'Deselect',
  'drive.preview': 'Preview',
  'drive.share': 'Share',
  'drive.keepInDrive': 'Keep in Drive',
  'drive.keepInDriveHint': 'Keep in Drive (no expiry)',
  'drive.rename': 'Rename',
  'drive.actions': 'Actions',
  'drive.upgradeStorage': 'Get more storage',
  'drive.activeShares': 'Shares ({count})',
  'drive.sharesTitle': 'Active shares',

  // Modale di condivisione.
  'drive.shareTitle': 'Share “{name}”',
  'drive.sentTo': 'Sent to [[{name}]] as an encrypted message.',
  'drive.done': 'Done',
  'drive.sendToContact': 'Send to a contact',
  'drive.noContacts': 'No contacts saved.',
  'drive.recipientPlaceholder': 'npub1… or name@domain',
  'drive.send': 'Send',
  'drive.orPublicLink': 'Or a public link',
  'drive.copied': 'Copied',
  'drive.copy': 'Copy',
  'drive.createPublicLink': 'Create public link',
  'drive.publicLinkHint':
    'Anyone with the link can download. The key is in the link (after #), never on the server. Revocable from “Shares”.',

  // Condivisioni attive.
  'drive.noActiveShares': 'No active shares.',
  'drive.createdOn': 'Created on {date}',
  'drive.revoke': 'Revoke',
  'drive.revokeHint':
    'Revoking deletes the link and blocks new opens. Anyone who already downloaded the file keeps their copy.',

  // Spostamento multiplo e annullamento dell'eliminazione.
  'drive.moveTitle': {
    one: 'Move {count} file into…',
    other: 'Move {count} files into…',
  },
  'drive.undoDeleted': { one: '{count} file deleted', other: '{count} files deleted' },
  'drive.undo': 'Undo',

  // Dialoghi nativi del browser (`confirm`/`prompt`): lì non si può rendere un
  // elemento React, quindi si usano i segnaposto e non `Trans`.
  'drive.confirmDeleteFiles': {
    one: 'Delete {count} file?',
    other: 'Delete {count} files?',
  },
  'drive.confirmDeleteFile': 'Delete “{name}”?',
  'drive.confirmDeleteFolder': 'Delete the folder “{name}” and all its contents?',
  'drive.promptNewName': 'New name',
  'drive.promptNewFolderName': 'New folder name',
  'drive.promptFolderName': 'Folder name',
  // Qui NON si nomina la cartella: vedi la nota nel rapporto di questo step. La
  // cartella reale si chiama `/allegati` ed è quella che l'utente legge
  // nell'elenco, quindi in inglese la frase la descrive invece di darle un nome
  // che a schermo non compare.
  'drive.resetConfirm':
    'Reset the Drive? The current index (unreadable with this sign-in) will be replaced by an empty Drive. Files you uploaded by hand will no longer be listed, but the chat attachments folder rebuilds itself from the chats. Proceed?',

  // Avvisi in fondo alla pagina (note).
  'drive.kept': '“{name}” kept in the Drive: it will no longer expire.',
  'drive.uploaded': { one: '{count} uploaded', other: '{count} uploaded' },
  'drive.tooLarge': {
    one: '{count} too large (max {max} GB)',
    other: '{count} too large (max {max} GB)',
  },
  'drive.failedUploads': { one: '{count} failed', other: '{count} failed' },
  'drive.quotaFull': 'storage full',
  'drive.uploadWaiting': 'waiting: the server asks to retry in {sec}s',
  'drive.uploadResumable': 'the next attempt resumes where it stopped, without re-uploading the parts already sent',
  'drive.recoverNoKey':
    'No key to recover on this device: the Drive was encrypted with another sign-in whose local data is no longer present.',
  'drive.recoverFailed': 'Recovery failed. Try again.',
  'drive.resetFailed': 'Reset failed. Try again.',
  'drive.previewFailed': 'Preview of “{name}” failed.',
  'drive.linkFailed': 'Creating the link for “{name}” failed.',
  'drive.sendFailed': 'Sending to {name} failed.',
  'drive.nip05NotFound': 'NIP-05 not found or unreachable.',
  'drive.invalidRecipient': 'Invalid recipient: use an npub or name@domain (NIP-05).',
  'drive.tooLargeForBrowser':
    '“{name}” ({size} GB) is too large to download in this browser. Use Chrome or Edge on desktop, which stream to disk.',
  'drive.downloadFailed': 'Download of “{name}” failed.',

  // ── Admin: audit dei promemoria NIP-05 ────────────────────────────────────
  // Pagina di servizio per l'operatore. Non è marketing e non è interfaccia
  // utente: si traduce fedelmente, incluso il linguaggio tecnico.
  'admin.title': 'NIP-05 reminder audit',
  'admin.signInHint': 'Sign in with the service account (admin) to see the notices sent.',
  'admin.signIn': 'Sign in',
  'admin.subtitle': 'Service expiry reminders. Not visible in the mailbox (no self-copy).',
  'admin.forbiddenTitle': 'Access denied.',
  'admin.forbiddenBody':
    'This pubkey is not among the service admins (ADMIN_PUBKEYS). Sign in with the authorised account.',

  'admin.stat.sentTotal': 'Sent (total)',
  'admin.stat.last30': 'Last 30 days',
  'admin.stat.late': 'Late',
  'admin.stat.failed': 'Failed',

  'admin.pending.title': 'Late / not yet delivered ({count})',
  'admin.pending.hint':
    'Names nearing expiry whose due notice is not recorded as delivered. If an entry stays here for over an hour, the cron cannot reach the recipient (no OK relay).',
  'admin.pending.stageNotice': 'notice at {stage}',
  'admin.pending.expires': 'expires {date}',
  'admin.pending.attempts': {
    one: '{count} failed attempt',
    other: '{count} failed attempts',
  },

  'admin.filter.placeholder': 'Filter by name',
  'admin.filter.action': 'Filter',
  'admin.filter.export': 'Export the loaded rows to CSV',

  'admin.empty.filtered': 'No reminder recorded for “{name}@{domain}”.',
  'admin.empty.none': 'No reminder sent yet.',

  'admin.table.owner': 'Name / owner',
  'admin.table.outcome': 'Outcome',
  'admin.table.threshold': 'Threshold',
  'admin.table.updated': 'Updated',
  // Nome di protocollo: identico nelle due lingue, ma resta nel dizionario come
  // ogni altra etichetta che l'utente legge.
  'admin.table.relay': 'Relay',
  'admin.outcome.sent': 'sent',
  'admin.outcome.failed': 'failed',

  'admin.loadFailed': 'Loading failed.',
  'admin.copyNpub': 'Copy npub',
  'admin.copied': 'copied',
  'admin.stage.days': { one: '{count} day', other: '{count} days' },
  'admin.loadMore': 'Load more',
  'admin.endOfList': 'End of list.',
  'admin.backToApp': 'Back to the app',

  // ── Messaggi d'errore dell'API ────────────────────────────────────────────
  // La chiave è il CODICE STABILE che l'API restituisce in `error` (vedi
  // `functions/lib/codici.ts`): server e client restano allineati perché la
  // chiave e il codice sono la stessa stringa, e non esiste un secondo elenco
  // di frasi da tenere sincronizzato.
  //
  // Il valore che l'API manda in `dettaglio` finisce nel segnaposto indicato:
  // `{kind}`, `{verb}`, `{stato}`, `{min}`, `{max}`, `{conferma}`.
  'api.REQUEST_BODY_INVALID': 'Invalid JSON body.',
  'api.REQUEST_NAME_REQUIRED': 'Required field: "name".',
  'api.REQUEST_NAME_AND_PUBKEY_REQUIRED': 'Required fields: "name" and "pubkey_hex".',
  'api.REQUEST_ENDPOINT_REQUIRED': 'Required field: "endpoint".',
  'api.AUTH_REPLAY': 'Auth event already used.',
  'api.AUTH_MISSING_HEADER': 'Missing NIP-98 Authorization header.',
  'api.AUTH_MALFORMED': 'Authorization must use the format "Nostr <base64>".',
  'api.AUTH_EVENT_UNDECODABLE': 'NIP-98 event is not decodable (base64/JSON).',
  'api.AUTH_BAD_KIND': 'Expected kind {kind} (NIP-98).',
  'api.AUTH_BAD_SIGNATURE': 'Invalid NIP-98 event signature.',
  'api.AUTH_STALE': 'Auth event expired or not valid yet (timestamp).',
  'api.AUTH_URL_MISMATCH': 'The "u" tag does not match the endpoint.',
  'api.AUTH_METHOD_MISMATCH': 'The "method" tag does not match.',
  'api.AUTH_PAYLOAD_MISMATCH': 'The "payload" tag does not match the body hash.',
  'api.AUTH_PUBKEY_MISMATCH': 'The signature does not match the given pubkey.',
  'api.ACCOUNT_CONFIRM_REQUIRED': 'To proceed, the body must contain {"conferma":"{conferma}"}.',
  'api.ACCOUNT_CONFIRM_WARNING': 'The operation is irreversible: NIP-05 names are revoked and active subscriptions removed without refund. Messages are not involved; they were never on our servers.',
  'api.ACCOUNT_EXPORT_RATE_LIMITED': 'Too many export requests, try again later.',
  'api.ACCOUNT_NOTE_NIP05_REVOKED': 'NIP-05 names were REVOKED, not deleted: a name is a public identifier, and making it immediately re-registrable would hand everyone who wrote to that address to a stranger.',
  'api.ACCOUNT_NOTE_BLOBS_SHARED': 'Blobs shared with other owners stay on disk for them: what is gone is your ownership.',
  'api.ACCOUNT_NOTE_INBOX_EXPIRY': 'If you used the inbox relay, the gift wraps still waiting there expire on their own within 90 days.',
  'api.ACCOUNT_EXPORT_NOTE_MESSAGES': 'Messages are not here because they never were: the server does not receive them in cleartext and has no way to decrypt them.',
  'api.ACCOUNT_EXPORT_NOTE_BLOBS': 'Blob contents are not included: they are ciphertext, and you download them from /blossom/<sha256> with a key only you hold.',
  'api.ACCOUNT_EXPORT_NOTE_PUSH': 'The p256dh/auth keys of push notifications are omitted: they are secrets of your browser, not data about you.',
  'api.ACCOUNT_EXPORT_NOTE_INBOX': 'Any gift wraps waiting in your inbox relay live in a separate service and expire on their own.',
  'api.NIP05_NAME_NOT_FOUND': 'Name not found.',
  'api.NIP05_NAME_TAKEN': 'That name is already registered or reserved.',
  'api.NIP05_TIER_INVALID': 'Invalid tier (expected 1y | 5y | lifetime).',
  'api.NIP05_PUBKEY_INVALID': 'pubkey_hex must be 64 lowercase hex characters.',
  'api.NIP05_RENEW_NOT_OWNER': 'Only the owner can renew this name.',
  'api.NIP05_REVOKE_NOT_OWNER': 'Only the owner can revoke this name.',
  'api.NIP05_RESTORE_NOT_OWNER': 'Only the owner can restore this name.',
  'api.NIP05_ADMIN_ONLY': 'Only an admin can read the reminder log.',
  'api.NIP05_NOT_RENEWABLE_LIFETIME': 'A lifetime name cannot be renewed.',
  'api.NIP05_STATUS_NOT_RENEWABLE': 'Status "{stato}" is not renewable.',
  'api.NIP05_NOT_REVOKED': 'The name is not revoked: nothing to restore.',
  'api.NIP05_RECLAIM_EXPIRED': 'The restore window has expired: register the name again.',
  'api.NIP05_RESERVE_RATE_LIMITED': 'Too many reservations, try again later.',
  'api.NIP05_TOO_MANY_PENDING': 'You have too many reservations awaiting payment: complete one or wait for them to expire.',
  'api.NIP05_NAME_EMPTY': 'The name cannot be empty.',
  'api.NIP05_NAME_TOO_SHORT': 'The name must be at least {min} characters long.',
  'api.NIP05_NAME_TOO_LONG': 'The name can be at most {max} characters long.',
  'api.NIP05_NAME_CHARSET': 'Only lowercase letters, digits, hyphen and underscore are allowed.',
  'api.NIP05_NAME_RESERVED': 'That name is reserved and cannot be registered.',
  'api.ENTITLEMENT_SERVICE_INVALID': 'Invalid service (expected blossom | inbox | push).',
  'api.ENTITLEMENT_TIER_INVALID': 'Invalid tier for this service.',
  'api.ENTITLEMENT_NOT_FOUND': 'No entitlement to renew: use /reserve.',
  'api.ENTITLEMENT_NOT_RENEWABLE_FREE': 'A free tier cannot be renewed as paid.',
  'api.ENTITLEMENT_STATUS_NOT_RENEWABLE': 'Status "{stato}" is not renewable.',
  'api.ENTITLEMENT_ALREADY_ACTIVE': 'Service already active: use /api/entitlement/renew.',
  'api.ENTITLEMENT_RESERVE_RATE_LIMITED': 'Too many reservations, try again later.',
  'api.PAY_UNAVAILABLE': 'Payment temporarily unavailable, try again shortly.',
  'api.PAY_TIER_NOT_PURCHASABLE': 'Tier not purchasable.',
  'api.INVOICE_CREATION_PAUSED': 'New invoices are temporarily paused for maintenance. Try again shortly.',
  'api.TURN_CREDENTIALS_RATE_LIMITED': 'Too many credential requests, try again later.',
  'api.ACCOUNT_DELETE_RATE_LIMITED': 'Too many deletion requests. Try again in an hour.',
  'api.PUSH_REGISTER_RATE_LIMITED': 'Notifications were turned on and off too many times. Try again in an hour.',
  'api.BLOSSOM_UPLOAD_RATE_LIMITED': 'Too many uploads, try again later.',
  'api.BLOSSOM_FREE_TIER_FULL': 'Free space exhausted: move to the trial.',
  'api.BLOSSOM_AUTH_MISSING_HEADER': 'Missing Blossom Authorization header.',
  'api.BLOSSOM_AUTH_MALFORMED': 'Authorization must use the format "Nostr <base64>".',
  'api.BLOSSOM_AUTH_EVENT_UNDECODABLE': 'Blossom event is not decodable (base64/JSON).',
  'api.BLOSSOM_AUTH_BAD_KIND': 'Expected kind {kind} (Blossom).',
  'api.BLOSSOM_AUTH_BAD_SIGNATURE': 'Invalid Blossom event signature.',
  'api.BLOSSOM_AUTH_MISSING_EXPIRATION': 'Missing "expiration" tag.',
  'api.BLOSSOM_AUTH_EXPIRED': 'Auth event expired (expiration).',
  'api.BLOSSOM_AUTH_EXPIRATION_TOO_FAR': 'Expiration too far in the future.',
  'api.BLOSSOM_AUTH_VERB_MISMATCH': 'The "t" tag is not "{verb}".',
  'api.BLOSSOM_AUTH_BLOB_MISMATCH': 'No "x" tag matches the blob hash.',
  'api.BLOSSOM_AUTH_SERVER_MISMATCH': 'This token was issued for another server.',
  'api.PUSH_SUBSCRIPTION_INVALID': 'Invalid Web Push subscription.',
  'api.PUSH_FCM_NOT_CONFIGURED': 'Google notifications are not available on this server.',
  'auth.identity.passkey.secretLabel': "Re-enter your nsec to add a passkey",
  'auth.identity.passkey.secretHint': "Your key stays in the signing worker during normal use. Adding a passkey requires the nsec you saved when creating this identity.",
  'upgrade.resumePending': "Resume previous plan",
  'api.ENTITLEMENT_PENDING_TIER_CONFLICT': "An unpaid invoice already exists for another plan. Resume that plan or wait for the invoice to expire before choosing a different one.",
  'settings.inbox.storage.full': "Inbox full: new messages are being refused. Free up space in settings; existing history is preserved.",
  'nip05.policy.fallback': 'Cached name policy {version}. Prices and availability will be confirmed by the server when you request an invoice.',
  'chat.history.today': 'Today',
  'chat.history.yesterday': 'Yesterday',
  'chat.history.openReply': 'Open quoted message',
  'chat.history.missing': 'Message no longer available',
  'ui.loading': 'Loading…',
  'chat.history.retry': 'Could not load messages. Retry',
  'nip05.policy.refresh': 'Refresh name policy',
  'beta.badge': 'Beta · Android, Desktop & iOS',
  'beta.title': 'Download Flectos (Beta)',
  'invite.page.title': 'You were invited to Flectos',
  'invite.page.subtitle': 'End-to-end encrypted messaging on Nostr. Open Flectos to start chatting right away.',
  'invite.page.openWeb': 'Open on Flectos Web',
  'invite.page.downloadAndroid': 'Download Android Beta app',
  'invite.page.privacyNote': 'No phone number or email required. Your keys stay on your device.',
  'invite.page.invalidTitle': 'Invalid invite link',
  'invite.page.invalidBody': 'This link does not contain a valid Flectos public key.',
  'invite.page.goHome': 'Go to Flectos',
  'beta.subtitle': 'Choose how to install Flectos: signed Android APK, our personal F-Droid repository (FOSS), GitHub/Obtainium, Desktop apps (Linux, Windows, macOS), or the Web App on iPhone and iPad.',
  'beta.unavailable.title': 'No beta release published yet',
  'beta.unavailable.body': 'The Android beta download channel is not active yet. Try again shortly.',
  'beta.version': 'Latest version: {version}',
  'beta.published': 'Published on {date}',
  'beta.recommended': 'Recommended',
  'beta.directPlay.title': 'directPlay (with Google notifications)',
  'beta.directPlay.desc': 'Includes Google FCM wake-ups alongside UnifiedPush and direct connection, plus built-in automatic updates. Best choice for most Android phones.',
  'beta.directFoss.title': 'directFoss (Google-free)',
  'beta.directFoss.desc': 'Zero Google code. Uses UnifiedPush or direct connection, with built-in automatic updates. Ideal for GrapheneOS, LineageOS or de-Googled devices.',
  'beta.downloadApk': 'Download APK ({size})',
  'beta.shaCopied': 'SHA-256 copied',
  'beta.steps.title': 'How to install',
  'beta.steps.one': 'Download the APK that matches your phone above.',
  'beta.steps.two': 'Open the downloaded file and allow installation from your browser when Android prompts you.',
  'beta.steps.three': 'Done: from the next release onward, Flectos notifies you directly inside the app and verifies the SHA-256 before updating.',
  'beta.requirements': 'Requires Android 8.0+ (64-bit arm64-v8a). Both variants share the same signing key and app ID, so you can switch cleanly.',
  'beta.github.badge': 'GitHub · Obtainium',
  'beta.github.title': 'Download from GitHub or update with Obtainium',
  'beta.github.desc': 'Prefer downloading from GitHub or tracking updates with Obtainium? Every Android release (with SHA256SUMS and Sigstore attestation) is published on the official repository.',
  'beta.github.openReleases': 'Open GitHub Releases',
  'beta.github.openRepo': 'Source code (GitHub)',
  'beta.github.obtainiumUrlLabel': 'Repository URL for Obtainium',
  'beta.github.stepOne': 'Install and open Obtainium, then tap “Add App”.',
  'beta.github.stepTwo': 'Paste the URL https://github.com/mimmosowlo/flectos-android.',
  'beta.github.stepThree': 'Tap “Add”: Obtainium fetches the latest Android release and tracks future updates automatically.',
  'beta.ios.title': 'On iPhone or iPad?',
  'beta.ios.body': 'On iPhone and iPad, Flectos works as an installable Web App (PWA) through Safari, with push notifications and instant updates without the App Store:',
  'beta.ios.step1': 'Open flectos.com in Safari on your iPhone or iPad.',
  'beta.ios.step2': 'Tap the Share button (square with upward arrow).',
  'beta.ios.step3': 'Choose “Add to Home Screen”, confirm, and launch Flectos from the Home Screen icon to enable notifications.',
  'beta.ios.openWeb': 'Open Flectos Web App',
  'beta.fdroid.badge': 'F-Droid · Personal repository',
  'beta.fdroid.title': 'Install via F-Droid',
  'beta.fdroid.desc': 'Prefer managing updates with F-Droid, Droid-ify or Neo Store? Add the official Flectos FOSS repository (zero Google services, signed index).',
  'beta.fdroid.openApp': 'Add to F-Droid',
  'beta.fdroid.repoUrlLabel': 'Repository URL',
  'beta.fdroid.fingerprintLabel': 'SHA-256 fingerprint',
  'beta.fdroid.copyUrl': 'Copy URL',
  'beta.fdroid.urlCopied': 'URL copied',
  'beta.fdroid.copyFingerprint': 'Copy fingerprint',
  'beta.fdroid.fingerprintCopied': 'Fingerprint copied',
  'beta.fdroid.qrAlt': 'QR code to add the Flectos F-Droid repository',
  'beta.fdroid.qrCaption': 'Scan with F-Droid or your camera',
  'beta.fdroid.stepOne': 'Open F-Droid, Droid-ify or Neo Store and go to Settings → Repositories → Add.',
  'beta.fdroid.stepTwo': 'Scan the QR code above, tap “Add to F-Droid”, or paste the URL and SHA-256 fingerprint.',
  'beta.fdroid.stepThree': 'Refresh repositories and install FLECTOS (FOSS build).',
  'beta.fdroid.sameSignatureNote': 'Uses the same signing key and app ID as all other Android builds: if Flectos is already installed, you can switch to the FOSS build via F-Droid without losing data.',
  'beta.nav.label': 'Download sections',
  'beta.nav.android': 'Android (APK)',
  'beta.nav.fdroid': 'F-Droid',
  'beta.nav.github': 'GitHub / Obtainium',
  'beta.nav.desktop': 'Desktop',
  'beta.nav.ios': 'iPhone / iPad',
  'beta.desktop.badge': 'Desktop · Linux · Windows · macOS',
  'beta.desktop.title': 'Flectos for Desktop (Beta)',
  'beta.desktop.desc': 'Dedicated desktop app with system notifications, local lock (PIN and OS keychain), and the exact same offline-first interface as Flectos Web.',
  'beta.desktop.downloadLatest': 'Download latest release',
  'beta.desktop.openRepo': 'Source code (GitHub)',
  'beta.desktop.targets.linux': 'Linux: AppImage (x86_64)',
  'beta.desktop.targets.windows': 'Windows: .exe installer (x64)',
  'beta.desktop.targets.macos': 'macOS: .dmg (Apple Silicon & Intel)',
  'beta.desktop.noteLinux': 'Linux: mark the downloaded .AppImage file as executable and run it.',
  'beta.desktop.noteWindows': 'Windows (unsigned Beta): if SmartScreen appears, click More info → Run anyway.',
  'beta.desktop.noteMacos': 'macOS (unsigned Beta): System Settings → Privacy & Security → Open Anyway.',
  'beta.desktop.checksumNote': 'Every Desktop release on GitHub includes SHA256SUMS so you can verify package integrity.',

  // ── Messaggi salvati (note a sé stessi) ───────────────────────────────────
  'chat.savedMessages.title': 'Saved Messages',
  'chat.savedMessages.subtitle': 'Private notes · synced across your devices',
  'chat.savedMessages.shortDesc': 'Notes, links, and encrypted files for yourself',
  'chat.savedMessages.empty': 'Write notes, save links, or send files to yourself: everything is end-to-end encrypted and synced across your devices.',

  // ── Desktop (Electron) ───────────────────────────────────────────────────
  'desktop.common.cancel': 'Cancel',
  'desktop.common.confirm': 'Confirm',
  'desktop.common.save': 'Save',
  'desktop.common.reset': 'Reset',
  'desktop.keychain.savedBadge': 'Saved in OS keychain',
  'desktop.keychain.revealUnavailable': 'Could not read the key from the system keychain. Verify it is unlocked or use your saved nsec backup.',
  'desktop.keychain.revealPinPrompt': 'Enter your local PIN or password to reveal your nsec:',
  'desktop.keychain.revealPinConfirm': 'Verify and show',
  'desktop.lock.title': 'Flectos is locked',
  'desktop.lock.body': 'Enter your local PIN or password to unlock your session.',
  'desktop.lock.pinLabel': 'Local PIN or password',
  'desktop.lock.pinPlaceholder': 'PIN or password',
  'desktop.lock.unlock': 'Unlock',
  'desktop.lock.wrongPin': 'Incorrect PIN or password.',
  'desktop.lock.rateLimited': 'Too many attempts. Try again in {seconds}s.',
  'desktop.lock.forgotPin': 'Forgot PIN? Reset local vault',
  'desktop.lock.resetConfirmBody': 'This removes the saved keys and PIN from this computer and signs you out. Make sure you have your nsec backup.',
  'desktop.lock.resetConfirm': 'Reset and sign out',
  'desktop.security.title': 'Desktop security',
  'desktop.security.keychainTitle': 'System keychain',
  'desktop.security.keychainReady': 'Protected by OS secure storage ({backend}).',
  'desktop.security.keychainUnavailable': 'No OS keyring detected. Set a local PIN below to keep your keys encrypted on this computer.',
  'desktop.security.pinTitle': 'Local PIN / password lock',
  'desktop.security.pinActive': 'Required to reopen Flectos after closing or auto-locking.',
  'desktop.security.pinInactive': 'Add an optional local lock on top of your system keychain.',
  'desktop.security.enablePin': 'Enable PIN',
  'desktop.security.changePin': 'Change',
  'desktop.security.disablePin': 'Disable',
  'desktop.security.lockNow': 'Lock now',
  'desktop.security.autoLockTitle': 'Auto-lock after inactivity',
  'desktop.security.autoLockDesc': 'Automatically locks Flectos when the computer is idle.',
  'desktop.security.autoLockOff': 'Off',
  'desktop.security.autoLockMinutes': '{minutes} min',
  'desktop.security.currentPinPlaceholder': 'Current PIN or password',
  'desktop.security.newPinPlaceholder': 'New PIN or password (min. 4 characters)',
  'desktop.security.confirmPinPlaceholder': 'Confirm new PIN or password',
  'desktop.security.pinTooShort': 'PIN or password must be at least 4 characters.',
  'desktop.security.pinMismatch': 'PIN or password entries do not match.',
  'desktop.security.pinError': 'Could not update the local PIN.',
  'desktop.security.pinEnabledOk': 'Local PIN lock enabled.',
  'desktop.security.pinChangedOk': 'Local PIN updated.',
  'desktop.security.pinDisabledOk': 'Local PIN lock disabled.',
  'desktop.app.title': 'Desktop app',
  'desktop.app.autoLaunchTitle': 'Launch at startup',
  'desktop.app.autoLaunchDesc': 'Start Flectos automatically in the background when you sign in to your computer.',
  'desktop.app.trayTitle': 'Keep running in background',
  'desktop.app.trayDesc': 'Closing the window keeps Flectos in the system tray to deliver instant notifications without push servers.',
  'desktop.update.available': 'Flectos {version} is available',
  'desktop.update.later': 'Later',
  'desktop.update.download': 'Download',
  'desktop.update.checkTitle': 'Check for updates',
  'desktop.update.checkDesc': 'Current version: {version}. Checks GitHub Releases without sending personal data.',
  'desktop.update.checkNow': 'Check now',
  'desktop.update.checking': 'Checking…',
  'desktop.update.upToDate': 'You are on the latest version ({version}).',
  'desktop.update.checkFailed': 'Could not check for updates right now.',
  'desktop.backend.title': 'Optional Flectos services server',
  'desktop.backend.desc': 'Used for optional NIP-05 registration, managed Blossom, TURN calls, and plans. Reload the app after changing.',
  'desktop.backend.invalid': 'Enter a valid https:// origin (for example https://flectos.com).',
  'desktop.backend.saved': 'Server origin saved. Reload or restart Flectos to apply.',
  'desktop.passkey.loginButton': 'Sign in with Passkey',
  'desktop.passkey.sasLabel': 'Verification code',
  'desktop.passkey.sasHint': 'Check that this code matches the one shown in Flectos Desktop.',
  'desktop.passkey.desktopStep': 'Finish passkey sign-in in your browser, then paste the one-time code below.',
  'desktop.passkey.tokenPlaceholder': 'flectos-handoff-v1:…',
  'desktop.passkey.pasteAndSignIn': 'Paste & Sign in',
  'desktop.passkey.copyLink': 'Copy browser link',
  'desktop.passkey.linkCopied': 'Link copied',
  'desktop.passkey.startFailed': 'Could not open the browser for passkey sign-in.',
  'desktop.passkey.pasteRequired': 'Copy the sign-in code from your browser or paste it above.',
  'desktop.passkey.expired': 'This sign-in request expired. Start again from Flectos Desktop.',
  'desktop.passkey.invalidToken': 'Invalid or mismatched sign-in code. Try starting again.',
  'desktop.passkey.pageTitle': 'Sign in to Flectos Desktop',
  'desktop.passkey.pageBody': 'Use your existing passkey on flectos.com to securely transfer your identity to Flectos Desktop.',
  'desktop.passkey.invalidLink': 'Invalid sign-in link. Start passkey sign-in again from Flectos Desktop.',
  'desktop.passkey.browserUnsupported': 'This browser does not support passkeys with PRF. Open this link in Chrome, Edge, or Safari.',
  'desktop.passkey.unlockButton': 'Unlock with Passkey',
  'desktop.passkey.privacyNote': 'Your private key is encrypted directly for your desktop session and never sent to any server.',
  'desktop.passkey.authorizedTitle': 'Passkey verified',
  'desktop.passkey.authorizedBody': 'Your encrypted one-time sign-in code is ready. Paste it into Flectos Desktop to finish signing in.',
  'desktop.passkey.copyCode': 'Copy sign-in code',
  'desktop.passkey.codeCopied': 'Code copied',
  'desktop.passkey.closeTabHint': 'Once signed in on desktop, you can close this tab.',
} satisfies Record<string, TranslationValue>

/**
 * Le chiavi valide, derivate dal dizionario inglese.
 *
 * È l'unico posto da cui nascono: aggiungere una voce qui la rende subito
 * disponibile in `t()` e obbligatoria in tutte le altre lingue.
 */
export type TranslationKey = keyof typeof en

/** Il nome della lingua nella lingua stessa. Non si traduce mai. */
export const label = 'English'
