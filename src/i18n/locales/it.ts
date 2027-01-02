// Dizionario italiano.
//
// Il tipo `Record<TranslationKey, TranslationValue>` non è decorativo: elenca
// le chiavi di `en.ts` e PRETENDE che tutte esistano qui, senza aggiungerne di
// proprie. Se si traduce una stringa e ci si dimentica di questa metà, il
// build si ferma — invece di mostrare una chiave grezza a schermo, che è il
// modo in cui questo difetto arriva in produzione in quasi tutti i progetti.
//
// Tipografia (GLOSSARIO-i18n.md §4): apostrofo tipografico `’` e caporali
// `«...»`, mai il trattino lungo. L'italiano attuale era incoerente (11
// apostrofi dritti contro 3 tipografici): qui si normalizza.
import type { TranslationValue } from '../types'
import type { TranslationKey } from './en'

export const it: Record<TranslationKey, TranslationValue> = {
  // ── Selettore di lingua ───────────────────────────────────────────────────
  'settings.language.title': 'Lingua',
  'settings.language.subtitle':
    'La scelta resta su questo dispositivo e non viene mai inviata a un relay.',
  'settings.language.legend': 'Lingua dell’interfaccia',

  // ══════════════════════════════════════════════════════════════════════════
  // Impostazioni.
  //
  // Testo italiano di partenza, non una ritraduzione dall'inglese. Gli
  // apostrofi sono `’` tipografici e le caporali `«...»` (GLOSSARIO §4). Gli id
  // interni delle tab (`chiamate`, `rete`, `spazio`) restano in italiano nel
  // codice: sono confrontati con `===` e non sono testo utente.
  // ══════════════════════════════════════════════════════════════════════════
  'settings.title': 'Impostazioni',

  'settings.tab.privacy': 'Privacy',
  'settings.tab.calls': 'Chiamate',
  'settings.tab.network': 'Rete',
  'settings.tab.storage': 'Spazio',
  'settings.tab.about': 'Info',

  'settings.save': 'Salva',
  'settings.reset': 'Ripristina',
  'settings.delete': 'Elimina',
  'settings.copy': 'Copia',
  'settings.copied': 'Copiato',
  'settings.retry': 'Riprova',
  'settings.hide': 'Nascondi',
  'settings.why': 'Perché',
  'settings.exposes.badge': 'ti espone',

  'settings.plan.annual': 'annuale',
  'settings.plan.monthly': 'mensile',

  // ── Riga di postura ───────────────────────────────────────────────────────
  'settings.posture.summary': {
    one: '1 impostazione ti espone, in {tabs}.',
    other: '{count} impostazioni ti espongono, in {tabs}.',
  },
  'settings.posture.clear':
    '[[Nessuna impostazione ti espone.]] Le opzioni che rivelano qualcosa su di te sono tutte disattivate.',
  'settings.posture.dismissAria': 'Nascondi l’avviso per questa volta',
  'settings.posture.dismissTitle': 'Nascondi per questa volta',
  'settings.posture.label.avatars': 'Avatar caricati da server esterni',
  'settings.posture.label.relayDiscovery': 'Ricerca profili sui relay altrui',
  'settings.posture.label.preview': 'Anteprima dei messaggi in elenco',
  'settings.posture.label.notificationText': 'Testo del messaggio nella notifica',
  'settings.posture.label.pushAll': 'Notifiche di tutte le identità',
  'settings.posture.label.atRestOff': 'Dati locali non cifrati su questo dispositivo',
  'settings.posture.label.atRestDegraded':
    'Cifratura locale attiva ma non sbloccata: dati in chiaro',
  'settings.posture.label.thirdPartyMedia': 'Media pubblici su un server di terzi',
  'settings.posture.label.callsAnyone': 'Chiunque può farti squillare',
  'settings.posture.label.callsIp': 'Indirizzo di rete visibile a chi chiami',

  // ── Notifiche ─────────────────────────────────────────────────────────────
  'settings.notifications.title': 'Notifiche',
  'settings.notifications.unsupported':
    'Le notifiche non sono supportate su questo browser.',
  'settings.notifications.denied':
    'Notifiche bloccate. Per abilitarle, modifica i permessi nelle impostazioni del browser.',
  'settings.notifications.request': 'Chiedi permesso notifiche',
  'settings.notifications.messages': 'Notifiche dei messaggi',
  'settings.notifications.preview.title': 'Testo del messaggio nella notifica',
  'settings.notifications.preview.on': 'Il messaggio compare sulla schermata di blocco.',
  'settings.notifications.preview.off': 'La notifica dice solo «Nuovo messaggio».',

  // ── Utenti bloccati ───────────────────────────────────────────────────────
  'settings.blocked.title': 'Utenti bloccati',
  'settings.blocked.note':
    'Il blocco è locale a questo dispositivo e non viene pubblicato sui relay.',
  'settings.blocked.unblock': 'Sblocca',

  // ── Debug NIP-46 ──────────────────────────────────────────────────────────
  'settings.nip46.title': 'Debug NIP-46',
  'settings.nip46.copy': 'Copia log',
  'settings.nip46.copied': 'Copiato!',
  'settings.nip46.clear': 'Pulisci',
  'settings.nip46.empty':
    'Nessun log, invia un messaggio per catturare la traccia NIP-46',
  'settings.nip46.note':
    'Log in tempo reale delle operazioni del signer. I più recenti in cima. Invia un messaggio, poi copia la traccia qui sotto.',

  // ── Aspetto ──────────────────────────────────────────────────────────────
  'settings.appearance.title': 'Aspetto',
  'settings.appearance.chatPattern.title': 'Motivo sottile nello sfondo chat',
  'settings.appearance.chatPattern.desc':
    'Trama leggera sullo sfondo delle conversazioni (il nero AMOLED resta preservato in tema scuro).',

  // ── Privacy ───────────────────────────────────────────────────────────────
  'settings.privacy.whatOthersKnow.title': 'Cosa possono sapere gli altri',
  'settings.privacy.whatOthersKnow.subtitle':
    'Informazioni che escono da questo dispositivo verso persone o server esterni.',

  'settings.privacy.avatars.title': 'Carica avatar da URL esterne',
  'settings.privacy.avatars.on':
    'Il server che ospita l’immagine vede il tuo indirizzo di rete.',
  'settings.privacy.avatars.off': 'Nessun server esterno viene contattato per le immagini.',
  'settings.privacy.avatars.why':
    'Un avatar remoto è un’immagine scaricata dal server di chi l’ha pubblicata: aprendo una chat, quel server registra il tuo indirizzo IP e l’orario. Spento, gli avatar esterni non vengono caricati e al loro posto compare l’iniziale.',

  'settings.privacy.relayDiscovery.title': 'Cerca profili sui relay altrui',
  'settings.privacy.relayDiscovery.on':
    'Flectos contatta anche i relay annunciati dagli altri utenti.',
  'settings.privacy.relayDiscovery.off': 'Flectos usa solo i relay che conosci già.',
  'settings.privacy.relayDiscovery.why':
    'Per caricare un profilo, Flectos può interrogare i relay che quella persona dichiara nel proprio NIP-65. Chi volesse rilevare il tuo indirizzo IP può dichiarare un relay che controlla: gli basta che tu apra la sua chat. Spento, si usano solo relay noti. L’invio dei messaggi non cambia in nessuno dei due casi.',

  'settings.privacy.onRelays.title': 'Cosa finisce sui relay',
  'settings.privacy.onRelays.subtitle':
    'Sempre cifrato e leggibile solo da te. Serve a ritrovare le stesse cose sugli altri tuoi dispositivi.',

  'settings.privacy.contacts.title': 'Rubrica',
  'settings.privacy.contacts.switch': 'Sincronizza la rubrica',
  'settings.privacy.contacts.synced': 'Sincronizzata.',
  'settings.privacy.contacts.localOnly': 'Resta solo su questo dispositivo.',
  'settings.privacy.contacts.why':
    'Pubblica una rubrica cifrata (NIP-51 kind:30000). Non usa la contact list pubblica di Nostr: il tuo grafo sociale non diventa leggibile da nessuno.',

  'settings.privacy.nicknames.title': 'Soprannomi',
  'settings.privacy.nicknames.switch': 'Sincronizza i soprannomi',
  'settings.privacy.nicknames.synced': 'Sincronizzati.',
  'settings.privacy.nicknames.localOnly': 'Restano solo su questo dispositivo.',
  'settings.privacy.nicknames.why':
    'Pubblica una mappa cifrata dei soprannomi (NIP-78). All’attivazione unisce quelli locali con quelli già sincronizzati, invece di sovrascriverli.',

  'settings.privacy.blocklist.title': 'Elenco dei bloccati',
  'settings.privacy.blocklist.switch': 'Sincronizza l’elenco dei bloccati',
  'settings.privacy.blocklist.synced': 'Sincronizzato.',
  'settings.privacy.blocklist.localOnly': 'Resta solo su questo dispositivo.',
  'settings.privacy.blocklist.why':
    'Pubblica la lista dei blocchi cifrata (NIP-51 kind:10000). Con una postura di privacy stretta si può preferire che nemmeno una lista cifrata esista sui relay: in quel caso lascia spento.',

  'settings.privacy.deviceOnly.title': 'Solo su questo dispositivo',
  'settings.privacy.preview.title': 'Anteprima dei messaggi in elenco',
  'settings.privacy.preview.on':
    'Chi guarda lo schermo legge l’ultimo messaggio senza aprire la chat.',
  'settings.privacy.preview.off': 'L’ultimo messaggio appare come •••',

  // FL-06: cifratura at-rest accesa ma NON sbloccata. Il testo deve dire tre cose:
  // che i dati non stanno andando in chiaro, che c'e' una coda, e che si puo'
  // ritentare. Il chiaro resta possibile, ma come scelta esplicita.
  'settings.privacy.atRestDegraded.title': 'Cifratura accesa ma bloccata',
  'settings.privacy.atRestDegraded.body':
    'Questo dispositivo non riesce a sbloccare la chiave at-rest adesso. Messaggi e chiavi di gruppo restano in attesa: NON vengono scritti qui in chiaro. La coda è solo in memoria e si perde ricaricando, chiudendo o uscendo dall’app.',
  'settings.privacy.atRestDegraded.queued': {
    zero: 'Niente in attesa',
    one: '{count} scrittura in attesa',
    other: '{count} scritture in attesa',
  },
  'settings.privacy.atRestDegraded.reason': 'Motivo: {reason}',
  'settings.privacy.atRestDegraded.retry': 'Riprova',
  'settings.privacy.atRestDegraded.retrying': 'Tentativo…',
  'settings.privacy.atRestDegraded.plaintext': 'Salva in chiaro',
  'settings.privacy.atRestDegraded.plaintextWhy':
    'Usalo solo se il signer continua a fallire: abbassa la protezione per questa sessione.',
  'settings.privacy.encryptRemote.title': 'Cifra i dati anche con signer esterno',
  'settings.privacy.encryptRemote.on':
    'Attivo. Richiede una conferma del signer all’avvio.',
  'settings.privacy.encryptRemote.off':
    'I dati locali sono in chiaro su questo dispositivo.',
  'settings.privacy.encryptRemote.why':
    'Cifra messaggi e metadati in IndexedDB con una chiave custodita cifrata dal tuo signer NIP-07 o NIP-46. Disattivandolo, i dati vengono riportati in chiaro: chi accede al dispositivo può leggerli senza il signer.',

  'settings.privacy.wipe.title': 'Elimina i dati locali di questa identità',
  'settings.privacy.wipe.description':
    'Messaggi, gruppi, chiavi di gruppo, inviti e storico chiamate salvati su questo dispositivo.',
  'settings.privacy.wipe.why':
    'Il logout lascia i dati in locale per non doverli riscaricare al rientro. Questa azione li rimuove davvero. Messaggi e gruppi si ricostruiscono dai relay al prossimo accesso; lo storico chiamate no, è solo locale. L’identità e la chiave non vengono toccate.',
  'settings.privacy.wipe.confirm':
    'Eliminare messaggi, gruppi e storico chiamate salvati su questo dispositivo?\n\nL’identità resta. Messaggi e gruppi si ricostruiscono dai relay; lo storico chiamate no.',
  'settings.privacy.wipe.busy': 'Elimino…',
  'settings.privacy.wipe.done': 'Dati locali eliminati.',
  'settings.privacy.wipe.failed': 'Eliminazione fallita.',

  'settings.privacy.export.title': 'Scarica i dati che conserviamo su di te',
  'settings.privacy.export.description':
    'Nomi NIP-05, abbonamenti, elenco dei file caricati, dispositivi per le notifiche.',
  'settings.privacy.export.why':
    'Sono i dati che stanno sui nostri server, diversi dal backup (che esporta i tuoi dati locali cifrati). I messaggi non ci sono perché non li abbiamo mai avuti in chiaro.',
  'settings.privacy.export.button': 'Scarica',
  'settings.privacy.export.busy': 'Preparo…',
  'settings.privacy.export.done': 'Export scaricato.',
  'settings.privacy.export.failed': 'Export fallito.',

  'settings.privacy.accountDelete.title': 'Elimina i dati che conserviamo su di te',
  'settings.privacy.accountDelete.description':
    'Irreversibile. I nomi NIP-05 vengono revocati e gli abbonamenti attivi rimossi, senza rimborso.',
  'settings.privacy.accountDelete.why':
    'Rimuove dai nostri server registro dei nomi, abbonamenti (riferimenti di pagamento compresi), file caricati e dispositivi per le notifiche. La tua identità Nostr e i messaggi non sono coinvolti: non sono mai stati nostri. Prima di procedere ti viene scaricata una copia.',
  'settings.privacy.accountDelete.confirm':
    'Eliminare tutto ciò che i server di Flectos conservano su di te?\n\nI nomi NIP-05 vengono REVOCATI e gli abbonamenti attivi rimossi, senza rimborso. L’operazione è irreversibile.\n\nTi verrà scaricata una copia finale dei dati.',
  'settings.privacy.accountDelete.done':
    'Dati dell’account rimossi: {names} nomi revocati, {subs} abbonamenti, {files} proprietà di file, {devices} dispositivi. Copia finale scaricata.',
  'settings.privacy.accountDelete.failed': 'Eliminazione fallita.',
  'settings.privacy.accountDelete.cleanupPending': 'Dati dell’account rimossi: {names} nomi revocati, {subs} abbonamenti, {files} proprietà di file, {devices} dispositivi. La rimozione fisica dei file non condivisi è accodata e non è ancora confermata. Copia finale scaricata.',
  'settings.privacy.accountDelete.cleanupBlocked': 'Dati dell’account rimossi: {names} nomi revocati, {subs} abbonamenti, {files} proprietà di file, {devices} dispositivi. La rimozione fisica dei file è accodata, ma il servizio di pulizia non è configurato. Contatta l’assistenza. Copia finale scaricata.',

  // ── Media (tab Spazio) ────────────────────────────────────────────────────
  'settings.media.title': 'Media',
  'settings.media.compress.title': 'Comprimi foto prima dell’invio',
  'settings.media.compress.on':
    'Ridimensiona le foto fino a 1920 px (JPEG) e rimuove i metadati EXIF/GPS prima della cifratura (GIF e documenti restano invariati).',
  'settings.media.compress.off':
    'Spento: le foto partono a risoluzione originale; i metadati EXIF/GPS restano comunque rimossi di default (puoi inviare l’originale intatto dall’anteprima).',
  'settings.media.compress.switch': 'Comprimi foto prima dell’invio',
  'settings.media.upload.label': 'Server per i media pubblici',
  'settings.media.upload.note':
    'Foto dei gruppi e avatar salgono [[in chiaro]]. Gli allegati delle chat no: quelli sono cifrati e vanno su Blossom.',
  'settings.media.blossom.label': 'Server Blossom',
  'settings.media.blossom.note':
    'Media CIFRATI end-to-end delle chat (il server vede solo ciphertext).',
  'settings.media.blossom.fallbackLabel': 'Server Blossom di riserva (BUD-03)',
  'settings.media.blossom.fallbackNote':
    'Usati come fallback in download quando il server primario non risponde, con verifica SHA-256. Pubblicati come kind:10063.',
  'settings.media.blossom.fallbackPlaceholder': 'https://blossom.example',
  'settings.media.blossom.fallbackAdd': 'Aggiungi',
  'settings.media.blossom.fallbackRemove': 'Rimuovi',
  'settings.media.blossom.fallbackInvalid': 'Inserisci un URL https:// pubblico valido.',
  'settings.media.blossom.autoMirror': 'Replica automatica degli upload sui server di riserva (BUD-04)',
  'settings.media.blossom.publishList': 'Pubblica lista server (kind:10063)',
  'settings.media.blossom.published': 'Lista server pubblicata ({count} relay).',
  'settings.media.blossom.publishFailed': 'Impossibile pubblicare la lista server.',
  'settings.media.retention.label': 'Conserva gli allegati delle chat per',
  'settings.media.retention.note':
    'Trascorso il periodo, gli allegati (inviati e ricevuti) vengono eliminati dalla cartella [[allegati]] del Drive e da Blossom. Il conteggio parte dalla data del messaggio.',
  'settings.media.retention.days': 'giorni',
  'settings.media.retention.never': 'Mai',
  'settings.media.retention.note2':
    'I file caricati direttamente nel Drive non scadono mai. Sposta un allegato fuori dalla cartella [[allegati]] («Conserva nel Drive») per tenerlo per sempre.',

  // ── Spazio: uso e gestione dei blob ───────────────────────────────────────
  'settings.storage.heading': 'Spazio',
  'settings.storage.error': 'Impossibile leggere l’uso dello spazio.',
  'settings.storage.legend.other': 'Media/altro',
  'settings.storage.upgrade': 'Aumenta lo spazio',
  'settings.storage.free.title': 'Libera spazio',
  'settings.storage.plan.free': 'Piano gratuito',
  'settings.storage.plan.gbAnnual': '{gb} GB · annuale',
  'settings.storage.plan.gbMonthly': '{gb} GB · mensile',

  'settings.storage.type.backup': 'Backup',
  'settings.storage.type.driveIndex': 'Indice Drive',
  'settings.storage.type.share': 'Condivisione',
  'settings.storage.type.file': 'File / allegato',
  'settings.storage.manager.intro':
    'Elenco dei blob sul tuo Blossom. [[Backup]] e [[Indice Drive]] correnti sono protetti. Attenzione: «File / allegato» può essere sia un file del Drive sia un media inviato in chat, regolati su dimensione e data (ordina per [[data]] per raggruppare un upload Drive).',
  'settings.storage.manager.sort': 'Ordina:',
  'settings.storage.manager.sortSize': 'Dimensione',
  'settings.storage.manager.sortDate': 'Data',
  'settings.storage.manager.error': 'Impossibile leggere l’elenco dei blob.',
  'settings.storage.manager.empty': 'Nessun blob presente.',
  'settings.storage.manager.select': 'Seleziona',
  'settings.storage.manager.inUse': '· in uso',
  'settings.storage.manager.deleting': 'Elimino…',
  'settings.storage.manager.deleteSelected': 'Elimina {count} · libera {size}',
  'settings.storage.manager.selectPrompt': 'Seleziona elementi da eliminare',
  'settings.storage.manager.deleteAll':
    'Elimina tutto (tranne backup e indice Drive)',
  'settings.storage.manager.confirmDelete': {
    one: 'Eliminare {count} elemento ({size})? L’operazione non è annullabile.',
    other: 'Eliminare {count} elementi ({size})? L’operazione non è annullabile.',
  },
  'settings.storage.manager.confirmDeleteAll': {
    one: 'Eliminare TUTTO ({count} elemento, {size})?\n\nInclude i media inviati/ricevuti in chat e i file del Drive. Backup e indice Drive correnti restano intatti. Operazione NON annullabile.',
    other:
      'Eliminare TUTTO ({count} elementi, {size})?\n\nInclude i media inviati/ricevuti in chat e i file del Drive. Backup e indice Drive correnti restano intatti. Operazione NON annullabile.',
  },

  // ── Backup & Sync ─────────────────────────────────────────────────────────
  'settings.backup.heading': 'Backup & Sync',
  'settings.backup.ago.now': 'poco fa',
  'settings.backup.ago.minutes': {
    one: '{count} min fa',
    other: '{count} min fa',
  },
  'settings.backup.ago.hours': {
    one: '{count} h fa',
    other: '{count} h fa',
  },
  'settings.backup.ago.days': {
    one: '{count} g fa',
    other: '{count} g fa',
  },
  'settings.backup.unavailable.title': 'Backup non disponibile ora',
  'settings.backup.unavailable.body':
    'La chiave di cifratura non è ancora risolta (login in corso o signer non raggiungibile). Riprova tra poco: appena la chiave canonica del Drive è disponibile, il backup si abilita.',
  'settings.backup.lastTitle': 'Ultimo backup',
  'settings.backup.never': 'mai',
  'settings.backup.running': 'Backup in corso…',
  'settings.backup.now': 'Fai backup ora',
  'settings.backup.first': 'Crea il primo backup',
  'settings.backup.restoring': 'Ripristino…',
  'settings.backup.restore': 'Ripristina',
  'settings.backup.done': 'Backup completato · {size}',
  'settings.backup.quotaFull':
    'Spazio esaurito: il backup supera il piano gratuito (5 MiB).',
  'settings.backup.failed': 'Backup non riuscito. Riprova tra poco.',
  'settings.backup.restored':
    'Messaggi ripristinati: {messages}. Gruppi ripristinati: {groups}.',
  'settings.backup.noBackup': 'Nessun backup trovato per questa identità.',
  'settings.backup.newerVersion':
    'Backup creato con una versione più recente: aggiorna l’app per ripristinarlo.',
  'settings.backup.legacy':
    'Backup v1 creato dall’altra piattaforma: aggiorna quell’app e crea un nuovo backup, poi riprova.',
  'settings.backup.otherIdentity':
    'Questo backup appartiene a un’altra identità: non può essere ripristinato qui.',
  'settings.backup.undecryptable':
    'Backup non decifrabile: nessuna chiave disponibile corrisponde a quella con cui è stato creato.',
  'settings.backup.restoreFailed': 'Ripristino non riuscito. Riprova tra poco.',
  'settings.backup.auto.title': 'Backup automatico',
  'settings.backup.auto.subtitle': 'Ogni ~6 ore, se ci sono nuove conversazioni',
  'settings.backup.note':
    'Il backup è cifrato sul tuo dispositivo: il server vede solo dati illeggibili. Per ripristinarlo su un altro device o sull’app Android accedi con la [[stessa identità]]: la chiave è quella canonica del Drive, condivisa tra piattaforme.',

  // ── Inbox relay ───────────────────────────────────────────────────────────
  'settings.inbox.heading': 'Inbox relay',
  'settings.inbox.intro':
    'Un relay personale con retention garantita: i tuoi messaggi restano disponibili anche se gli altri relay li scartano.',
  'settings.inbox.unknown': 'Impossibile verificare il piano',
  'settings.inbox.unverifiable': 'Non verificabile',
  'settings.inbox.active': 'Attiva',
  'settings.inbox.inactive': 'Non attiva',
  'settings.inbox.plan.none': 'Non attiva',
  'settings.inbox.plan.plus': 'Plus',
  'settings.inbox.plan.plusAnnual': 'Plus · annuale',
  'settings.inbox.plan.plusMonthly': 'Plus · mensile',
  'settings.inbox.plan.base': 'Base',
  'settings.inbox.plan.baseAnnual': 'Base · annuale',
  'settings.inbox.plan.baseMonthly': 'Base · mensile',
  'settings.inbox.reason.hostMissing':
    'L’indirizzo del relay inbox non è configurato su questo dispositivo: riprovare non aiuta, va reimpostato in Rete → Inbox.',
  'settings.inbox.reason.failed':
    'Verifica non riuscita. Il piano nel nostro database non è toccato: è la verifica a non essere arrivata.',
  'settings.inbox.reason.failedDetail':
    'Verifica non riuscita ({detail}). Il piano nel nostro database non è toccato: è la verifica a non essere arrivata.',
  'settings.inbox.reason.unknownError': 'errore sconosciuto',
  'settings.inbox.stale': 'Stato non aggiornato: l’ultima verifica non è riuscita.',
  'settings.inbox.receive.title': 'Ricevi su questo relay',
  'settings.inbox.receive.note':
    'Spegnendolo, i messaggi tornano a passare solo dai tuoi relay: non perdi il piano, ma perdi la retention garantita e i messaggi inviati mentre sei offline possono andare persi.',
  'settings.inbox.receive.aria': 'Ricevi sull’inbox relay',
  // FL-01: budget dei messaggi da SCONOSCIUTI. Quando lo spazio finisce il relay
  // elimina i piu' vecchi invece di rifiutare i nuovi: il limite e' visibile e c'e'
  // un'azione di recupero. Testi brevi: stanno in una riga di stato.
  'settings.inbox.storage.title': "Spazio messaggi cifrati",
  'settings.inbox.storage.usage': '{used} MB di {budget} MB',
  'settings.inbox.storage.checking': 'Controllo…',
  'settings.inbox.storage.evicted': {"one": "Rimosso automaticamente in passato: {count} messaggio", "other": "Rimossi automaticamente in passato: {count} messaggi"},
  'settings.inbox.storage.note': "Quando lo spazio è pieno, i nuovi messaggi vengono rifiutati e lo storico è conservato. La pulizia elimina soltanto messaggi che questo dispositivo decifra come provenienti da persone fuori rubrica. Le proprie copie, i gruppi e i contenuti non classificabili restano.",
  'settings.inbox.storage.action': 'Svuota i messaggi da sconosciuti',
  'settings.inbox.storage.confirm': "Eliminare da questo relay i messaggi decifrati da persone non presenti nella rubrica di questo dispositivo?",
  'settings.inbox.storage.purging': 'Svuotamento…',
  'settings.inbox.storage.done': 'Eliminati {count} messaggi',
  'settings.inbox.storage.failed': 'Non è stato possibile svuotare la casella. Riprova.',
  'settings.inbox.url.note':
    'URL del tuo relay (usabile in altri client Nostr con NIP-42):',
  'settings.inbox.changePlan': 'Cambia piano / rinnova',
  'settings.inbox.activate': 'Attiva l’inbox',

  // ── Chiamate ──────────────────────────────────────────────────────────────
  'settings.calls.receive.title': 'Ricevere chiamate',
  'settings.calls.voice.title': 'Chiamate vocali',
  'settings.calls.voice.on': 'Il tuo dispositivo può squillare.',
  'settings.calls.voice.off':
    'Le chiamate in arrivo vengono ignorate senza alcuna risposta.',
  'settings.calls.voice.why':
    'Da spente non parte nemmeno un rifiuto: chi ti chiama non riceve niente, quindi non può dedurre che sei online. È la ragione per cui il rifiuto silenzioso è diverso dal rifiuto esplicito.',
  'settings.calls.video.title': 'Videochiamate',
  'settings.calls.video.on': 'Puoi avviare e ricevere video.',
  'settings.calls.video.off':
    'La fotocamera non viene mai richiesta. Chi ti chiama in video ti raggiunge come chiamata vocale.',
  'settings.calls.who.title': 'Chi può chiamarti',
  'settings.calls.who.contacts':
    'Le chiamate da chi non è in rubrica vengono ignorate in silenzio.',
  'settings.calls.who.everyone':
    'Chiunque conosca la tua chiave pubblica può far squillare il tuo dispositivo.',
  'settings.calls.who.why':
    'Poter far squillare un dispositivo è già un’informazione: da una risposta rapida o da un rifiuto si capisce che quella persona è online e sveglia. Con «solo rubrica» gli sconosciuti non ricevono nulla, nemmeno un rifiuto.',
  'settings.calls.who.contactsButton': 'Rubrica',
  'settings.calls.who.everyoneButton': 'Chiunque',

  'settings.calls.address.title': 'Il tuo indirizzo di rete',
  'settings.calls.address.subtitle':
    'Chiamare qualcuno gli rivela dove sei, anche l’indirizzo nella tua rete locale, a meno che la chiamata non passi da un relay.',
  'settings.calls.hideStrangers.title': 'Nascondilo a chi non è in rubrica',
  'settings.calls.hideStrangers.switch':
    'Nascondi il mio indirizzo a chi non è in rubrica',
  'settings.calls.hideStrangers.noRelay':
    'Nessun relay disponibile: tutte le chiamate sono dirette.',
  'settings.calls.hideStrangers.direct':
    'Con i contatti salvati resta la connessione diretta, più veloce.',
  'settings.calls.hideStrangers.allDirect': 'Tutte le chiamate sono dirette.',
  'settings.calls.hideStrangers.why':
    'L’indirizzo esce nel momento in cui chiami, prima ancora che l’altro risponda, e non si può richiamare indietro. Averlo automatico verso gli sconosciuti evita di doversene ricordare ogni volta. Senza un relay disponibile l’opzione non ha effetto: la chiamata parte comunque, ma in diretta.',
  'settings.calls.hideAlways.title': 'Nascondilo sempre',
  'settings.calls.hideAlways.switch': 'Nascondi sempre il mio indirizzo',
  'settings.calls.hideAlways.on':
    'Anche con i contatti salvati. Connessione un po’ più lenta. Se il server non risponde, la chiamata si ferma e ti chiede cosa fare.',
  'settings.calls.hideAlways.off':
    'Con i contatti salvati la connessione resta diretta.',
  'settings.calls.reason.plan':
    'Richiede il piano Chiamate, oppure un tuo server TURN.',
  'settings.calls.reason.offline': 'Server relay non raggiungibile in questo momento.',
  'settings.calls.reason.none': 'Nessun server relay configurato su questo ambiente.',
  'settings.calls.relay.title': 'Relay',
  'settings.calls.upgrade.body':
    'Le chiamate funzionano già. Con il piano [[Chiamate]] sblocchi il relay Flectos: si agganciano anche dietro le reti più chiuse, e puoi nascondere il tuo indirizzo.',
  'settings.calls.upgrade.seePlans': 'Vedi i piani',
  'settings.calls.relayInUse.title': 'Relay in uso',
  'settings.calls.relayInUse.override': 'Il tuo server TURN.',
  'settings.calls.relayInUse.flectos': 'Relay Flectos.',
  'settings.calls.relayInUse.none': 'Nessuno, solo STUN.',
  'settings.calls.turn.title': 'Server TURN personale',
  'settings.calls.turn.none': 'Nessuno, si usa il relay di Flectos.',
  'settings.calls.turn.urlPlaceholder': 'turns:esempio.com:5349',
  'settings.calls.turn.userPlaceholder': 'utente',
  'settings.calls.turn.passwordPlaceholder': 'password',
  'settings.calls.turn.saved': 'Salvato!',
  'settings.calls.turn.note':
    'Il server relay vede con chi parli e per quanto, mai il contenuto: audio e video sono cifrati end-to-end. Le credenziali restano su questo dispositivo.',

  // ── Relay ─────────────────────────────────────────────────────────────────
  'settings.relays.section': 'Relay',
  'settings.relays.add': 'Aggiungi relay',
  'settings.relays.addButton': 'Aggiungi',
  'settings.relays.error.scheme': 'L’URL deve iniziare con wss://',
  'settings.relays.error.duplicate': 'Relay già presente',
  'settings.relays.active': {
    one: 'Relay attivo ({count})',
    other: 'Relay attivi ({count})',
  },
  'settings.relays.reset': 'Ripristina default',
  'settings.relays.cannotRemove': 'Devi avere almeno un relay',
  'settings.relays.remove': 'Rimuovi',
  'settings.relays.removeAria': 'Rimuovi relay',
  'settings.relays.retentionDays': '{count} gg',

  // ── Notifiche push ────────────────────────────────────────────────────────
  'settings.push.title': 'Notifiche push (app chiusa)',
  'settings.push.subtitle':
    'Ti avvisa dei nuovi messaggi anche ad app chiusa. Il push è vuoto: il server non vede nulla.',
  'settings.push.error.activate':
    'Impossibile attivare il push (permesso negato o servizio non disponibile).',
  'settings.push.error.generic': 'Operazione non riuscita. Riprova.',
  'settings.push.all.title': 'Notifiche di tutte le identità',
  'settings.push.all.on':
    'Il server delle notifiche capisce che le tue identità sono la stessa persona.',
  'settings.push.all.off': 'Ricevi solo le notifiche dell’identità attiva.',
  'settings.push.all.why':
    'Legare lo stesso endpoint push a più pubkey dice al gateway che quelle identità condividono un dispositivo. È l’unico posto in cui identità separate diventano collegabili da un osservatore esterno.',
  'settings.push.all.note':
    'Le altre identità cominceranno a notificare dopo che ci sarai passato almeno una volta: la registrazione va firmata con la loro chiave.',
  'settings.push.test.action': 'Invia notifica di test (tra 5s)',
  'settings.push.test.sending': 'Invio test…',
  'settings.push.test.scheduled': 'Test programmato tra 5s: puoi chiudere o mettere in background l’app ora.',
  'settings.push.test.failed': 'Impossibile inviare il test. Prova a spegnere e riaccendere le notifiche.',

  // ── Info: identità, garanzie, sostegno ────────────────────────────────────
  'settings.identity.title': 'La tua identità',
  'settings.identity.publicKey': 'Chiave pubblica',
  'settings.identity.copyPublicKey': 'Copia la chiave pubblica',
  'settings.identity.inviteLink.title': 'Link personale di invito',
  'settings.identity.inviteLink.desc': 'Manda questo link a un amico: può aprire Flectos e iniziare a chattare con te in un tocco.',
  'settings.identity.inviteLink.action': 'Condividi link',
  'settings.identity.inviteLink.copied': 'Link copiato',
  'settings.identity.inviteLink.shareText': 'Scrivimi in privato su Flectos',
  'settings.identity.login.title': 'Come accedi',
  'settings.identity.login.nip07':
    'Estensione del browser (NIP-07). La chiave privata non entra mai in Flectos.',
  'settings.identity.login.nip46':
    'Signer remoto (NIP-46). La chiave privata resta nel tuo bunker.',
  'settings.identity.login.local':
    'Chiave sul dispositivo. Non viene mai inviata a nessuno.',
  'settings.protected.title': 'Cosa è protetto comunque',
  'settings.protected.subtitle':
    'Garanzie che non dipendono da nessuna impostazione.',
  'settings.protected.messages.title': 'Messaggi e chiamate',
  'settings.protected.messages.body':
    'Cifrati end-to-end. I relay vedono solo un involucro: non il testo, non chi scrive a chi.',
  'settings.protected.attachments.title': 'Allegati',
  'settings.protected.attachments.body':
    'Cifrati su questo dispositivo prima di partire. Il server di archiviazione conserva byte che non può leggere.',
  'settings.protected.identity.title': 'Identità',
  'settings.protected.identity.body':
    'Nessun numero di telefono, nessuna email. La tua identità è una chiave, e la generi tu.',
  'settings.support.title': 'Sostieni Flectos',
  'settings.support.body':
    'Flectos è gratuito e senza pubblicità. Se ti è utile, puoi sostenerlo con dei sats via Lightning.',
  'settings.support.button': 'Sostieni con dei sats',

  // ── Avviso «disponibile in un'altra lingua» ───────────────────────────────
  'langBanner.alsoAvailable': 'Questa pagina è disponibile anche in {language}.',
  'langBanner.switch': 'Passa a {language}',
  'langBanner.dismiss': 'Chiudi',

  // ── Messaggi di errore condivisi ───────────────────────────────────────────
  // Testo ORIGINALE, non una ritraduzione dall'inglese. Un messaggio prodotto
  // dallo stesso percorso in più moduli vive in UNA chiave sola: «Nessun relay
  // configurato.» compariva in sei file, e sei copie sono sei traduzioni da
  // tenere allineate.
  'errors.noRelay': 'Nessun relay configurato.',
  'errors.unknown': 'errore sconosciuto',
  'errors.http': 'Errore {status}',
  'errors.noRelayAccepted.backupPointer': 'Nessun relay ha accettato il puntatore di backup.',
  'errors.noRelayAccepted.drivePointer': 'Nessun relay ha accettato il puntatore del drive.',
  'errors.noRelayAccepted.contacts': 'Nessun relay ha accettato la rubrica.',
  'errors.noRelayAccepted.mute': 'Nessun relay ha accettato la mute list.',
  'errors.noRelayAccepted.nicknames': 'Nessun relay ha accettato i soprannomi.',
  'errors.noRelayAccepted.profile':
    'Nessun relay ha accettato l’aggiornamento del profilo.',
  'errors.workerNotLoaded': 'CryptoWorker non caricato (ricarica la pagina)',

  // ── Notifiche di sistema ───────────────────────────────────────────────────
  'notifications.newMessage': 'Nuovo messaggio',
  'notifications.incomingCall': 'Chiamata in arrivo',
  'notifications.incomingVideoCall': 'Videochiamata in arrivo',
  'notifications.missedCall': 'Chiamata persa',

  // ── Chiamate ───────────────────────────────────────────────────────────────
  'calls.media.denied': 'permesso negato. Consenti l’accesso {device} {remedy}',
  'calls.media.missing': 'nessun dispositivo disponibile: manca {device}.',
  'calls.media.busy': 'un’altra applicazione sta già usando {device}.',
  'calls.media.toMic': 'al microfono',
  'calls.media.toMicCam': 'al microfono e alla fotocamera',
  'calls.media.toCam': 'alla fotocamera',
  'calls.media.theMic': 'il microfono',
  'calls.media.theMicCam': 'il microfono o la fotocamera',
  'calls.media.theCam': 'la fotocamera',
  'calls.media.remedyStart': 'dall’icona a sinistra dell’indirizzo, poi ricarica la pagina.',
  'calls.media.remedyInCall': 'dall’icona a sinistra dell’indirizzo, poi riprova.',
  'calls.error.signalUndelivered': 'segnale non recapitato a nessun relay',
  'calls.error.offerNeedsSdp': 'fromIncomingOffer richiede un 25050 con SDP',
  'calls.error.acceptFailed': 'Impossibile accettare la chiamata: {reason}',
  'calls.error.cameraOff': 'Fotocamera non attivata: {reason}',
  'calls.error.micLost': 'Microfono interrotto, l’altra persona non ti sente: {reason}',
  'calls.error.renegotiationFailed': 'Rinegoziazione fallita: {reason}',
  'calls.error.renegotiationUnsuccessful': 'Rinegoziazione non riuscita: {reason}',
  'calls.error.mediaNotReady': 'chiamata chiusa prima che i media fossero pronti',
  'calls.error.connectionLost': 'Connessione persa',
  'calls.error.connectionNotEstablished': 'Connessione non stabilita',
  'calls.error.noPublicPath': 'Rete non compatibile: il server STUN non risponde, quindi non c’è nessun indirizzo pubblico da dare all’altro. Di solito è un blocco della rete o del firewall.',
  'calls.error.recoveryFailed': 'Recupero della connessione fallito: {reason}',
  'calls.error.alreadyInCall': 'C’è già una chiamata in corso.',
  'calls.error.startFailed': 'Impossibile avviare la chiamata: {reason}',
  'calls.notReady':
    'Le chiamate non sono ancora pronte: la connessione ai relay si sta avviando. Riprova fra qualche secondo.',

  // ── Drive, allegati, backup ────────────────────────────────────────────────
  'drive.error.manifestUnreadable': 'verifica manifest: blob non rileggibile ({status})',
  'drive.error.manifestVerifyFailed':
    'verifica manifest: decifratura/validazione fallita dopo l’upload',
  'drive.error.keyMissing': 'Drive non disponibile: chiave assente.',
  'drive.error.downloadFailed': 'download fallito',
  'drive.error.readOnly':
    'Drive in sola lettura: manifest non caricato. Non carico per non sovrascrivere i file esistenti.',
  'drive.error.manifestSaveFailed': 'salvataggio manifest fallito',
  'drive.error.shareLinkInvalid': 'Link di condivisione non valido.',
  'drive.error.shareInvalid': 'Condivisione non valida.',
  'drive.error.shareNotFound': 'Condivisione non trovata o revocata.',
  'backup.error.keyMissing': 'Backup non disponibile: chiave di cifratura non presente.',
  'backup.error.restoreKeyMissing':
    'Restore non disponibile: chiave di cifratura non presente.',

  // ── Accesso, chiavi, identità ──────────────────────────────────────────────
  'auth.error.prfUnsupported':
    'Sblocco biometrico non disponibile qui: la passkey non è presente/sincronizzata su questo dispositivo (e non viaggia via QR/«usa un altro dispositivo»). Accedi con la nsec e attiva la passkey da Impostazioni su QUESTO dispositivo, oppure usa un device dove la passkey è già sincronizzata (stesso account iCloud/Google).',
  'auth.error.passkeyMismatch': 'La passkey non corrisponde all’account selezionato',
  'auth.error.keyInconsistent': 'Chiave decifrata incoerente',
  // FL-31: il signer NIP-46 ha risposto con un evento che non è quello richiesto.
  // Il campo dice QUALE controllo ha fallito, per un bug report.
  'auth.error.nip46ResponseMismatch': 'Il signer ha restituito un evento diverso da quello richiesto ({campo}). Firma annullata.',
  'auth.error.passkeyIdentityUnknown': 'Impossibile determinare l’identità della passkey',
  'auth.error.keyBackupMissing': 'Backup della chiave non trovato, registra di nuovo la passkey',
  'auth.error.dbKeyInvalid': 'DB key non valida (attesi 32 byte hex)',
  'auth.error.formatInvalid': 'Formato non valido',
  'auth.error.privKeyCorrupted': 'Chiave privata corrotta: lunghezza errata',
  'auth.error.noNostrExtension': 'Nessuna estensione Nostr trovata',
  'auth.error.pubkeyFromExtensionInvalid':
    'Pubkey non valida ricevuta dall’estensione (atteso 64 hex)',
  'auth.error.dbOpenTimeout': 'nessuna risposta dopo {seconds}s (un’altra scheda di Flectos aperta?)',
  'auth.error.keyNotSet': 'Chiave non impostata',

  // ── NIP-05: validazione del nome ───────────────────────────────────────────
  'nip05.validate.nameRequired': 'Inserisci un nome.',
  'nip05.validate.tooShort': 'Almeno {min} caratteri.',
  'nip05.validate.tooLong': 'Massimo {max} caratteri.',
  'nip05.validate.charset': 'Solo lettere minuscole, cifre, - e _.',

  // ── Posizione condivisa ────────────────────────────────────────────────────
  'location.precision.exact': 'Esatta',
  'location.precision.approx': 'Approssimata',
  'location.precision.city': 'Città',

  // ── Cambio di identità di un contatto ──────────────────────────────────────
  'identity.field.nome': 'il nome',
  'identity.field.foto': 'l’immagine del profilo',
  'identity.field.nip05': 'l’identificatore verificato',
  'identity.change': {
    one: 'È cambiato {fields}.',
    other: 'Sono cambiati {fields}.',
  },
  'identity.change.and': ' e ',

  // ── Schermata di errore fatale ─────────────────────────────────────────────
  'app.fatal.globalError': 'Errore globale',
  'app.fatal.reactError': 'Errore React',
  'app.fatal.unhandledRejection': 'Errore non gestito',
  'app.fatal.reload': 'Ricarica app',
  'app.fatal.safariDocUrl':
    '(Safari riporta URL documento, la fonte reale potrebbe essere un bundle JS)',

  // ── Rete, media, NIP-46 ────────────────────────────────────────────────────
  'relay.error.invalidUrl': 'URL relay non valido: richiesto wss://<hostname>',
  'nostr.error.noAuthSigner': 'nessun metodo di firma AUTH disponibile',
  'nostr.error.publishFailed': 'Publish fallito su tutti i relay: {errors}',
  'nostr.error.noDmRelayList': 'nessun kind:10050',
  'nostr.delivery.noDmRelay': 'nessun DM-relay trovato',
  'nostr.delivery.discoveryFailed': 'discovery fallita: {reason}',
  'nostr.error.callSignalingFailed':
    'Signaling chiamata non pubblicato su nessun relay: {errors}',
  'nostr.error.nip46SessionInactive': 'Sessione NIP-46 non attiva, riaccedi',
  'nostr.error.nip07Unavailable': 'Estensione NIP-07 non disponibile',
  'nostr.error.atRestLocked': 'Cifratura at-rest non sbloccata: riprova più tardi',
  'nostr.error.atRestKeyUnrecoverable':
    'DB-key at-rest non recuperabile ora (signer/relay non disponibili): nessuna chiave nuova generata, riprovo al prossimo avvio',
  'nostr.error.driveKeyUnknown':
    'Drive esistente con chiave non conoscibile da questo login remoto: nessun escrow generato (anti-ombreggiamento)',
  'nostr.inbox.resumedFromPublishedList':
    'inbox ripresa dalla tua lista relay pubblicata',
  'blossom.auth.upload': 'Upload media cifrato',
  'blossom.auth.delete': 'Elimina blob',
  'blossom.auth.list': 'Elenca blob',
  'blossom.error.uploadFailed': 'Upload Blossom fallito: {status} - {body}',
  'blossom.error.deleteFailed': 'Delete Blossom fallito: {status} - {body}',
  'blossom.error.listFailed': 'List Blossom fallito: {status} - {body}',
  'blossom.error.noValidUrl': 'Risposta Blossom senza URL valido: {body}',
  'nip96.error.uploadFailed': 'Upload fallito: {status} - {body}',
  'nip96.error.invalidFileUrl': 'URL file non valido restituito dal server: {url}',
  'nip96.error.noUrlInResponse':
    'Risposta server non contiene URL valido. Body: {body}',
  'media.error.downloadFailed': 'Download media fallito: {status}',
  'media.error.integrityFailed':
    'Integrità media non valida: il file non corrisponde all’hash del messaggio',
  'media.error.tooLarge': 'L’allegato supera il limite di 100 MiB.',
  'media.error.invalidKey': 'Metadati di cifratura dell’allegato non validi.',
  'crypto.error.blobTooShort': 'blob cifrato troppo corto',

  // ── Errori che nascono fuori dai componenti ───────────────────────────────
  // Il worker di crypto non conosce la lingua: manda un codice, e la frase
  // si compone qui. Vedi `lib/crypto/workerClient.ts`.
  'crypto.noKeyInMemory': 'Nessuna chiave caricata nel worker.',

  'errors.callStoreNotConfigured': 'Le chiamate non sono configurate su questo dispositivo.',

  'drive.folder.attachments': 'Allegati delle chat',

  // ── Landing pubblica ──────────────────────────────────────────────────────
  // Testo originale, non una ritraduzione dall'inglese. Gli apostrofi sono
  // normalizzati a `’` (GLOSSARIO §4.2): prima erano incoerenti, 11 dritti
  // contro 3 tipografici.
  'landing.skipToContent': 'Vai al contenuto',
  'landing.betaBadge': 'Beta',

  'landing.nav.main': 'Principale',
  'landing.nav.features': 'Benefici',
  'landing.nav.preview': 'Anteprima',
  'landing.nav.platforms': 'Piattaforme',
  'landing.nav.faq': 'FAQ',
  'landing.nav.howItWorks': 'Come funziona',
  'landing.nav.openApp': 'Apri Flectos',
  'landing.nav.donate': 'Sostieni',

  'landing.hero.badge': 'Beta · Già funzionante e in miglioramento continuo',
  'landing.hero.titleLead': 'Scrivi, chiama e condividi.',
  'landing.hero.titleAccent': 'Solo tra voi.',
  'landing.hero.body':
    'Messaggi, note vocali, chiamate e file vengono protetti sul tuo dispositivo prima di partire. Nessun numero di telefono, nessuna email, niente pubblicità e nessun tracciamento.',
  'landing.hero.ctaPrimary': 'Apri subito Flectos',
  'landing.hero.ctaSecondary': 'Scarica per Android e Desktop',
  'landing.hero.microcopy': 'Gratis · Nessun numero né email · Nessuna installazione',
  'landing.hero.orbAlt': 'Scultura orbitale in vetro viola satinato con bolla di chat e scudo fluttuanti',
  'landing.hero.floatChipTitle': 'Privato fin dall’inizio',
  'landing.hero.floatChipSub': 'Protetto sul tuo dispositivo',

  'landing.benefits.eyebrow': 'Ogni giorno',
  'landing.benefits.title': 'Tutto ciò che usi ogni giorno, più sereno.',
  'landing.benefits.sub':
    'Un’esperienza semplice e familiare, con protezioni concrete già pronte all’uso.',
  'landing.benefits.chat.title': 'Chat, gruppi e note vocali',
  'landing.benefits.chat.body':
    'Scrivi uno a uno o in gruppi privati in cui scegli quali inviti accettare. Invia vocali con pausa, ripresa e velocità regolabile, fissa i messaggi utili in cima, salva le bozze solo sul dispositivo e tieni separate le richieste di sconosciuti.',
  'landing.benefits.chat.alt': 'Nuvole di chat 3D in vetro satinato viola e perla con barre audio arrotondate',
  'landing.benefits.calls.title': 'Chiamate vocali e video',
  'landing.benefits.calls.body':
    'Chiama i tuoi contatti a voce o in video e passa dall’uno all’altro durante la conversazione. Puoi accettare chiamate solo dai contatti salvati con rifiuto silenzioso, tenere lo storico sincronizzato e nascondere il tuo indirizzo di rete quando vuoi più riservatezza.',
  'landing.benefits.calls.alt': 'Cornetta viola e lente fotocamera in vetro satinato dentro un anello verde morbido',
  'landing.benefits.drive.title': 'File, foto e spazio personale (Drive)',
  'landing.benefits.drive.body':
    'Invia foto e documenti protetti prima del caricamento. Luogo e dettagli nascosti delle foto vengono rimossi in automatico. Organizza i file in cartelle, crea link privati e salva un backup delle chat per cambiar dispositivo con serenità.',
  'landing.benefits.drive.alt': 'Cartella 3D traslucida in vetro viola con fogli bianchi e piccolo lucchetto opaco',
  'landing.benefits.access.title': 'Accesso rapido e contatti verificabili',
  'landing.benefits.access.body':
    'Inizia in pochi secondi senza moduli di registrazione. Sblocca con Passkey, gestisci più profili separati, controlla di parlare davvero con la persona giusta tramite codice QR e ricevi un avviso se un contatto cambia nome o foto.',
  'landing.benefits.access.pill1': 'Accesso con Passkey',
  'landing.benefits.access.pill2': 'Verifica QR',
  'landing.benefits.access.pill3': 'Multi-account',
  'landing.benefits.access.pill4': 'Avvisi cambio profilo',

  'landing.preview.eyebrow': 'Interfaccia reale',
  'landing.preview.title': 'Guarda com’è fatto Flectos.',
  'landing.preview.sub':
    'Pulito, veloce e familiare sia in tema chiaro sia in tema scuro — fedele all’app vera.',
  'landing.preview.tabsLabel': 'Sezioni dell’anteprima',
  'landing.preview.tab.chats': 'Chat',
  'landing.preview.tab.calls': 'Chiamate',
  'landing.preview.tab.drive': 'Drive',
  'landing.preview.windowTitle': 'Flectos',
  'landing.preview.privateBadge': 'Protetto',
  'landing.preview.meName': 'Sara',
  'landing.preview.contact1': 'Anna',
  'landing.preview.contact2': 'Marco',
  'landing.preview.groupName': 'Famiglia',
  'landing.preview.draftPrefix': 'Bozza:',
  'landing.preview.draftBody': 'porto il dolce…',
  'landing.preview.savedName': 'Messaggi salvati',
  'landing.preview.savedSub': 'Appunti solo per te',
  'landing.preview.requestsChip': 'Richieste · 2',
  'landing.preview.callsAll': 'Tutte',
  'landing.preview.callsMissed': 'Perse',
  'landing.preview.callMissedLabel': 'Chiamata vocale persa',
  'landing.preview.callVideoLabel': 'Videochiamata · 06:12',
  'landing.preview.verifiedBadge': 'Verificata',
  'landing.preview.chatSubtitle': 'Conversazione privata',
  'landing.preview.pinnedLabel': 'Fissato:',
  'landing.preview.pinnedText': 'Cena venerdì alle 20',
  'landing.preview.msg1': 'Confermiamo per venerdì sera?',
  'landing.preview.msg2': 'Sì! Ti mando subito la foto.',
  'landing.preview.photoClean': 'Foto inviata · dettagli nascosti rimossi',
  'landing.preview.inputPlaceholder': 'Scrivi un messaggio privato…',
  'landing.preview.callStatus': 'In chiamata · 04:18',
  'landing.preview.callBadgeProtected': 'Indirizzo di rete protetto',
  'landing.preview.callBadgeContacts': 'Solo contatti',
  'landing.preview.driveTitle': 'Drive personale',
  'landing.preview.driveSub': 'Cartelle ordinate e backup privati',
  'landing.preview.driveSearch': 'Cerca in tutte le cartelle…',
  'landing.preview.folder1': 'Allegati',
  'landing.preview.folder1Meta': 'Dalle tue chat',
  'landing.preview.folder2': 'Foto viaggio',
  'landing.preview.folder2Meta': '18 elementi',
  'landing.preview.file1': 'Itinerario.pdf',
  'landing.preview.file1Meta': 'File protetto',
  'landing.preview.shareTitle': 'Link privato di condivisione',
  'landing.preview.shareBody': 'Il codice per aprire il file resta dentro il link stesso e non arriva mai allo spazio di archiviazione.',
  'landing.preview.shareBadge': 'Link privato',

  'landing.platforms.eyebrow': 'Piattaforme',
  'landing.platforms.title': 'Usa Flectos dove preferisci.',
  'landing.platforms.sub':
    'Inizia subito dal browser oppure installa le app dedicate per Android e Desktop.',
  'landing.platforms.imageAlt': 'Composizione 3D minimale di schermo desktop, portatile e smartphone collegati da un arco viola',
  'landing.platforms.betaBanner':
    'Web, Android e Desktop sono tutti in Beta: già utilizzabili ogni giorno e aggiornati di continuo.',

  'landing.platforms.web.title': 'Web',
  'landing.platforms.web.desc':
    'Apri Flectos subito da qualsiasi browser moderno su telefono o computer, senza installare nulla.',
  'landing.platforms.web.cta': 'Apri nel browser',
  'landing.platforms.web.iosSummary': 'Hai iPhone o iPad? Aggiungilo alla Home',
  'landing.platforms.web.iosBody':
    'Apri flectos.com in Safari per usarlo come app con notifiche. Nota: su iPhone e iPad per ricevere chiamate serve tenere l’app aperta.',
  'landing.platforms.web.iosStep1': 'Apri flectos.com in Safari.',
  'landing.platforms.web.iosStep2': 'Tocca Condividi (quadrato con freccia) in basso.',
  'landing.platforms.web.iosStep3': 'Tocca Aggiungi alla schermata Home e conferma.',

  'landing.platforms.android.title': 'Android',
  'landing.platforms.android.desc':
    'App nativa per telefoni Android moderni (Android 8.0 o successivo) con squillo a schermo bloccato, blocco biometrico e notifiche in background flessibili.',
  'landing.platforms.android.note':
    'Su /beta trovi APK firmati con auto-aggiornamento, repository F-Droid ufficiale (FOSS) e GitHub/Obtainium.',
  'landing.platforms.android.ctaPrimary': 'Apri download Android',
  'landing.platforms.android.ctaSecondary': 'Tutte le release su GitHub',

  'landing.platforms.desktop.title': 'Desktop',
  'landing.platforms.desktop.desc':
    'App dedicata per Linux, Windows e macOS (Apple Silicon e Intel) che resta attiva in background con notifiche di sistema e blocco locale.',
  'landing.platforms.desktop.linuxNote': 'Linux: rendi eseguibile il file scaricato e avvialo.',
  'landing.platforms.desktop.windowsNote': 'Windows (Beta non firmata): se compare l’avviso, clicca Ulteriori informazioni → Esegui comunque.',
  'landing.platforms.desktop.macosNote': 'macOS (Beta non firmata): Impostazioni di Sistema → Privacy e sicurezza → Apri comunque.',
  'landing.platforms.desktop.checksumNote':
    'Ogni release include un codice di controllo per verificare l’integrità del file.',
  'landing.platforms.desktop.ctaPrimary': 'Scarica l’ultima release',
  'landing.platforms.desktop.ctaSecondary': 'Codice sorgente su GitHub',

  'landing.trust.eyebrow': 'Fiducia e privacy',
  'landing.trust.title': 'Pensato per meritare la tua fiducia, senza chiederla alla cieca.',
  'landing.trust.sub':
    'Le tue conversazioni restano tra chi partecipa. Nessuna profilazione, niente pubblicità e codice sorgente pubblico.',
  'landing.trust.imageAlt': 'Scudo 3D in vetro satinato che racchiude una chiave geometrica viola e verde smeraldo',
  'landing.trust.p1.title': 'Protetti sul dispositivo',
  'landing.trust.p1.body':
    'Messaggi, foto e file vengono chiusi in sicurezza prima di lasciare telefono o computer.',
  'landing.trust.p2.title': 'Zero tracciamento',
  'landing.trust.p2.body':
    'Niente cookie, zero statistiche, niente pubblicità e nessun numero o email richiesti.',
  'landing.trust.p3.title': 'Verificabile da tutti',
  'landing.trust.p3.body':
    'Il codice sorgente è pubblico e controllabile per Web, Android e Desktop.',
  'landing.trust.techCta': 'Approfondisci nella pagina tecnica',
  'landing.trust.privacyLink': 'Informativa Privacy',
  'landing.trust.supportTitle': 'Sostieni Flectos',
  'landing.trust.supportBody':
    'Niente pubblicità, nessuna vendita di dati e nessun piano obbligatorio. Se Flectos ti è utile ogni giorno, puoi sostenere lo sviluppo con un contributo libero.',
  'landing.trust.supportCta': 'Sostieni il progetto',

  'landing.faq.eyebrow': 'Domande frequenti',
  'landing.faq.title': 'Risposte chiare prima di iniziare.',
  'landing.faq.q1': 'Cosa significa che Flectos è in Beta?',
  'landing.faq.a1':
    'Web, Android e Desktop funzionano già per chattare, chiamare e condividere file ogni giorno. Sono in Beta perché continuiamo a rifinire i dettagli e migliorare l’esperienza con aggiornamenti frequenti.',
  'landing.faq.q2': 'Flectos è gratis? Ci sono servizi opzionali?',
  'landing.faq.a2':
    'Sì. Chat, gruppi, chiamate dirette e uno spazio iniziale gratuito per i file sono gratis e senza pubblicità. Solo i servizi extra opzionali — come spazio Drive aggiuntivo, casella personale sempre attiva, protezione indirizzo in chiamata o un nome @flectos.com — si attivano a consumo, senza abbonamento obbligatorio.',
  'landing.faq.q3': 'Serve un numero di telefono o email? E se perdo la mia chiave?',
  'landing.faq.a3':
    'Non servono né numero né email. Quando inizi, il dispositivo crea una chiave personale che appartiene solo a te. Non essendoci un archivio centrale degli account, non possiamo recuperare una chiave smarrita: salvala al sicuro quando richiesto e aggiungi se vuoi una Passkey per entrare comodamente.',
  'landing.faq.q4': 'Posso usarlo su più dispositivi insieme?',
  'landing.faq.a4':
    'Sì. Accedi con la tua chiave personale o Passkey su Web, Android e Desktop. Lo storico delle chiamate resta sincronizzato e puoi attivare un backup protetto per portare messaggi, gruppi e impostazioni su un nuovo dispositivo.',
  'landing.faq.q5': 'Come vengono gestiti messaggi, foto, file e bozze?',
  'landing.faq.a5':
    'Tutto viene protetto sul tuo dispositivo prima dell’invio. Luogo e dettagli nascosti delle foto vengono rimossi in automatico, le bozze restano nell’archivio protetto locale del dispositivo e puoi impostare scadenze automatiche o eliminare i tuoi messaggi (le copie già salvate su altri dispositivi non si possono cancellare a distanza).',
  'landing.faq.q6': 'Con chi posso scrivere e come verifico che sia la persona giusta?',
  'landing.faq.a6':
    'Condividi il tuo link personale o codice QR con amici e familiari: entrambi dovete usare Flectos (o un’app aperta compatibile). Ogni contatto ha un codice univoco e un QR da confrontare di persona, e Flectos ti avvisa se cambia nome o foto profilo.',

  'landing.footer.tagline': '© {year} Flectos · Messaggistica privata open-source',
  'landing.footer.betaNote': 'Versione di prova già funzionante e in miglioramento continuo su Web, Android e Desktop.',
  'landing.footer.nav': 'Collegamenti a piè di pagina',
  'landing.footer.colPlatforms': 'Piattaforme',
  'landing.footer.colProject': 'Progetto',
  'landing.footer.colLegal': 'Note legali',
  'landing.footer.web': 'Web App (Beta)',
  'landing.footer.android': 'Android (Beta)',
  'landing.footer.desktop': 'Desktop (Beta)',
  'landing.footer.howItWorks': 'Come funziona',
  'landing.footer.privacy': 'Privacy',
  'landing.footer.terms': 'Termini',
  'landing.footer.security': 'Sicurezza',
  'landing.footer.githubWeb': 'Web su GitHub',
  'landing.footer.githubAndroid': 'Android su GitHub',
  'landing.footer.githubDesktop': 'Desktop su GitHub',

  // ── Pagine legali ─────────────────────────────────────────────────────────
  // Testo originale delle pagine legali. La traduzione inglese è FEDELE: qui
  // resta l’italiano di partenza, con gli apostrofi tipografici `’` e le
  // caporali `«...»` (GLOSSARIO-i18n.md §4). Le forme tronche del sorgente
  // (`e'`, `perche'`, `identita'`) sono scritte per esteso: era una necessità
  // dell’escaping in JSX, non una scelta di stile.
  'legal.skipToContent': 'Vai al contenuto',
  'legal.nav.main': 'Principale',
  'legal.draft':
    'Documento in [[bozza]]: il contenuto è stato verificato contro il funzionamento del servizio, ma non è ancora stato sottoposto a revisione legale.',
  'legal.lastUpdated': 'Ultimo aggiornamento: {date}',
  'legal.backHome': '← Torna alla home',

  'legal.privacy.title': 'Informativa sulla privacy',
  'privacy.intro':
    'Flectos è un client di messaggistica per il protocollo Nostr, progettato per raccogliere [[il minor numero di dati possibile]]. Questa pagina spiega cosa succede ai tuoi dati quando usi l’applicazione, inclusi i casi in cui [[alcuni tuoi dati arrivano su server nostri]]: succede se compri un nome NIP-05, usi lo spazio blob, le notifiche push o l’inbox relay. Sono servizi opzionali: senza, dai ai nostri server solo il traffico web di una qualsiasi pagina.',
  'privacy.summary.title': 'In breve',
  'privacy.summary.noPersonal':
    'Non chiediamo né conserviamo email, numeri di telefono o nomi reali.',
  'privacy.summary.noAccount':
    'Non abbiamo un account: la tua identità è una coppia di chiavi crittografiche.',
  'privacy.summary.noTracking':
    'Non usiamo cookie di tracciamento né strumenti di analisi di terze parti.',
  'privacy.summary.e2e':
    'I messaggi sono cifrati end-to-end: non possiamo leggerli.',
  'privacy.summary.paid':
    'I servizi a pagamento (NIP-05, blob, chiamate, inbox) richiedono alcuni dati sui nostri server: sono elencati uno per uno più sotto, con per quanto li conserviamo.',
  'privacy.device.title': 'Dati trattati sul tuo dispositivo',
  'privacy.device.body':
    'Chiavi, messaggi, bozze, contatti, impostazioni e cache vengono trattati [[localmente sul tuo dispositivo]] (archiviazione del browser sul web o database SQLCipher sull’app Android). Anche la rimozione dei metadati EXIF e GPS dalle foto e la cifratura di ogni allegato avvengono sul dispositivo prima dell’invio. Questi dati non vengono inviati a noi in chiaro; cancellando i dati del sito o disinstallando l’app li rimuovi.',
  'privacy.relays.title': 'Dati che transitano sui relay',
  'privacy.relays.lead':
    'Per consegnare i messaggi, Flectos li pubblica su [[relay Nostr]]: server indipendenti, non gestiti da Flectos, che tu stesso puoi scegliere e cambiare nelle impostazioni. I messaggi privati sono cifrati (NIP-17/NIP-44), quindi i relay vedono solo dati cifrati e non il contenuto. Ogni relay ha una propria politica di conservazione, sulla quale Flectos non ha controllo.',
  'privacy.relays.metadata':
    'I relay non possono leggere i tuoi messaggi, ma vedono [[a chi]] sono indirizzati e [[quando]]: l’indirizzamento non è cifrabile, perché serve al relay per consegnare. Su un relay a cui il tuo client si autentica, cosa che accade quando il relay lo richiede, quell’informazione è collegabile alla tua identità.',
  'privacy.calls.title': 'Chiamate',
  'privacy.calls.transport':
    'Audio e video di una chiamata viaggiano [[direttamente fra i due dispositivi]], cifrati, e non passano da noi. Quando una connessione diretta non è possibile, e succede spesso dietro certe reti, passano da un server TURN, che inoltra pacchetti cifrati senza poterli leggere ma vede gli indirizzi IP dei due capi.',
  'privacy.calls.signature':
    'La parte da conoscere è un’altra: per far squillare il telefono dell’altra persona, il tuo client pubblica sui relay una [[raffica di eventi]] cifrati. Il contenuto resta illeggibile, ma la forma no: un relay riconosce che è una chiamata, verso chi, a che ora e per quanto è durata. Con i messaggi succede in misura minore, perché sono radi; una chiamata lascia una firma temporale inconfondibile.',
  'privacy.calls.mitigation':
    'Se questo ti riguarda, puoi ridurre il numero di osservatori togliendo dalle impostazioni i relay che non ti servono: la chiamata verrà pubblicata su meno server. Il costo è che qualche chiamata potrebbe non agganciarsi al primo tentativo.',
  'privacy.key.title': 'Chiave privata',
  'privacy.key.unrecoverable':
    'La tua chiave privata (nsec) è il tuo unico mezzo d’accesso e [[non è recuperabile]]. A seconda del metodo di accesso resta sul tuo dispositivo, in un’estensione del browser, in un signer remoto da te scelto, oppure protetta da biometria (passkey). Flectos non ne conserva una copia e non può ripristinarla se la perdi.',
  'privacy.key.biometric':
    'Lo [[sblocco biometrico]] funziona in modo diverso nei due client, e la differenza riguarda i tuoi dati. [[Sul web]], una copia della chiave [[cifrata]] viene pubblicata sui relay che hai configurato: è ciò che ti permette di entrare da un dispositivo nuovo con la sola passkey. Senza il tuo biometrico quella copia è inutilizzabile, e nessuno all’infuori di te può decifrarla, Flectos compresa. Disattivandolo ne chiediamo la cancellazione, ma i relay sono servizi indipendenti e non sono tenuti a onorarla. [[Sull’app Android]] non esce niente dal telefono: la chiave resta nell’archivio cifrato del sistema, protetta dal Keystore di Android, e non viene pubblicata da nessuna parte.',
  // ── Acquisto: la presa d'atto sul recesso ────────────────────────────────
  // Vedi `components/ui/RinunciaRecesso.tsx`. Sono DUE dichiarazioni in una
  // frase sola, e servono entrambe perché l'eccezione dell'art. 59(1)(o) valga.
  'acquisto.rinuncia':
    'Chiedo che il servizio sia [[attivato subito]] e prendo atto che, una volta attivato, [[perdo il diritto di recesso]] di 14 giorni. Vedi i [[Termini di servizio]].',

  'privacy.controller.title': 'Titolare del trattamento',
  'privacy.controller.body':
    'Il titolare del trattamento dei dati descritti in questa pagina è [[{name}]]. Recapito: {contact}. Per le richieste sui tuoi diritti resta valido anche l’indirizzo indicato in fondo a questa pagina.',
  'privacy.cookies.title': 'Cookie e tracciamento',
  'privacy.cookies.body':
    'Flectos non utilizza cookie di profilazione né tracker pubblicitari. Viene usato solo lo spazio di archiviazione locale del browser necessario al funzionamento dell’app (es. la sessione e le impostazioni). Nessuno strumento di analisi è attivo, nemmeno di prima parte.',
  'privacy.servers.title': 'Cosa trattiamo sui nostri server',
  'privacy.servers.intro':
    'I servizi sotto sono opzionali. Quando li usi, i dati elencati arrivano su infrastruttura gestita da noi (Cloudflare, vedi oltre). La colonna «conservazione» è quello che i nostri sistemi fanno davvero, non un proposito.',
  'privacy.table.service': 'Servizio',
  'privacy.table.data': 'Dati',
  'privacy.table.retention': 'Conservazione',
  'privacy.table.nip05.service': 'NIP-05 (nome a pagamento)',
  'privacy.table.nip05.data':
    'nome, chiave pubblica, stato, scadenza, riferimento della transazione di pagamento',
  'privacy.table.nip05.retention':
    'Finché il nome è attivo. Prenotazioni non pagate e finestre di grazia scadute vengono rimosse dai controlli periodici. I nomi revocati restano in registro come revocati, così che l’indirizzo non diventi subito registrabile da un estraneo.',
  'privacy.table.plans.service': 'Abbonamenti e pagamenti',
  'privacy.table.plans.data':
    'chiave pubblica, servizio, importo, identificatore della transazione Lightning',
  'privacy.table.plans.retention':
    'Le prenotazioni non concluse scadono. Le transazioni concluse restano finché l’account esiste, e servono a sapere che cosa hai attivato e fino a quando; cancellando l’account spariscono con lui. Un identificatore Lightning è collegabile alla transazione reale: è l’unico punto in cui la tua identità pseudonima si lega a un pagamento.',
  'privacy.table.blob.service': 'Spazio blob (allegati, backup, Drive)',
  'privacy.table.blob.data':
    'file [[cifrati dal tuo dispositivo]] (non leggibili da noi, caricati con nome e tipo neutri senza nome file originale), hash, dimensione, proprietario, data di caricamento',
  'privacy.table.blob.retention':
    'Finché l’abbonamento è attivo. Puoi cancellare i singoli file dall’app; alla scadenza o alla cancellazione account vengono rimossi, salvo siano condivisi con altri proprietari (per loro restano).',
  'privacy.table.push.service': 'Notifiche push',
  'privacy.table.push.data':
    'indirizzo di consegna del browser (o token FCM / endpoint UnifiedPush su Android), chiavi di cifratura della sottoscrizione Web Push, chiave pubblica',
  'privacy.table.push.retention':
    'Finché la sottoscrizione è valida. Rimossa a ogni nuova registrazione, a errori di consegna o con la cancellazione account. I contenuti delle notifiche sono vuoti: solo un segnale di sveglia.',
  'privacy.table.inbox.service': 'Inbox relay (opzionale)',
  'privacy.table.inbox.data':
    'messaggi in arrivo [[cifrati]], orario e dimensione',
  'privacy.table.inbox.retention':
    'Massimo 90 giorni con il piano Base, fino a 12 mesi con il piano Plus; poi scadono da soli. Serve a togliere ai relay di terzi i metadati del destinatario, non ad aggiungere i nostri.',
  'privacy.table.reminders.service': 'Promemoria di scadenza',
  'privacy.table.reminders.data': 'nome, scadenza, esito dell’invio',
  'privacy.table.reminders.retention':
    'Finché l’account esiste. Serve a capire se un avviso è arrivato.',
  'privacy.table.abuse.service': 'Prevenzione abusi',
  'privacy.table.abuse.data':
    'contatori di richieste per chiave pubblica e per indirizzo IP',
  'privacy.table.abuse.retention': '24 ore.',
  'privacy.legalBasis':
    'Base giuridica: i dati dei servizi che hai attivato, riferimenti di pagamento compresi, sono trattati per esecuzione del contratto (art. 6.1.b GDPR); i contatori anti-abuso per legittimo interesse (art. 6.1.f), e l’interesse è proteggere l’infrastruttura da un uso che la logori a danno di tutti gli altri utenti — senza quei contatori una sola chiave potrebbe saturare il servizio. Nessun dato è usato per profilazione o marketing.',
  'privacy.serverNoContent':
    'I contenuti dei messaggi non transitano mai dai nostri server, in nessun servizio: l’inbox e i blob ricevono solo cifrati che non possiamo decifrare.',
  'privacy.processors.title': 'Chi lavora per noi (responsabili del trattamento)',
  'privacy.processors.cloudflare':
    '[[Cloudflare]], hosting dell’app, database D1, storage dei blob cifrati, inbox (Durable Objects), server TURN per le chiamate. Vede gli indirizzi IP nelle richieste web e i dati sopracitati come nostro processore.',
  'privacy.processors.acinq':
    '[[ACINQ (phoenixd)]], nodo Lightning che incassa i pagamenti e tiene il proprio registro delle transazioni.',
  'privacy.processors.push':
    '[[Servizi push del browser o del sistema]] (Google/FCM, Mozilla, Apple, o il distributor UnifiedPush che scegli su Android), consegnano il segnale di notifica. Il contenuto è vuoto, vedono solo che il tuo dispositivo ha ricevuto una sveglia da noi.',
  'privacy.processors.relays':
    '[[Gestori dei relay Nostr]], non sono nostri responsabili: sono terzi indipendenti, ognuno con la propria informativa.',
  // FL-14, FL-39, FL-55, FL-57, FL-58, FL-71, FL-72, FL-74: i limiti che
  // conosciamo e che riguardano l'utente. Sono dichiarazioni CONSERVATIVE — dicono
  // cosa non è protetto — e ognuna dice cosa l'utente può fare, dove può farlo.
  // Se un giorno un fix toglie il limite, questa voce va aggiornata CON il fix,
  // non dopo: `privacy.limits.cache` è già stata riscritta una volta così.
  'privacy.limits.title': 'Cosa proteggiamo, e cosa no',
  'privacy.limits.lead':
    'Questa sezione elenca i limiti che conosciamo e che riguardano te. Non sono difetti da correggere in silenzio: sono cose che conviene sapere per decidere cosa scrivere e quanto proteggere la tua chiave. Dove c’è qualcosa che puoi fare, è scritto.',
  'privacy.limits.fs':
    'La cifratura dei messaggi (NIP-44) protegge il contenuto mentre viaggia e mentre è conservato, ma [[non ha forward secrecy]]: la chiave che decifra un messaggio è quella della tua identità, e resta la stessa. Se un giorno la tua chiave privata viene compromessa, chi la ottiene può decifrare [[anche i messaggi vecchi]], se ne conserva una copia. È una proprietà del protocollo, non una scelta di Flectos: la conoscono tutti i client NIP-17.',
  'privacy.limits.stun':
    'Per stabilire una chiamata, i due dispositivi devono scoprire come raggiungersi. Nella configurazione predefinita questo passa anche da un servizio [[di terzi]] (stun.cloudflare.com), che quindi vede gli indirizzi IP dei due capi. Puoi cambiare o rimuovere i server nella configurazione delle chiamate: con meno server qualcuna potrebbe non agganciarsi al primo tentativo.',
  'privacy.limits.notifiche':
    'Il titolo della notifica contiene il [[nome risolto del mittente]], quindi è visibile nella schermata di blocco. Se questo ti riguarda, disattiva le notifiche di Flectos dalle impostazioni di sistema: l’app continua a funzionare, semplicemente non ti avvisa.',
  'privacy.limits.grafo':
    'Il database locale è cifrato, ma [[al suo interno]] le colonne che identificano con chi parli sono in chiaro: chi riesce ad aprire il database vede il grafo delle conversazioni, non solo i singoli messaggi. Lo diciamo perché «database cifrato» e «grafo cifrato» non sono la stessa cosa.',
  'privacy.limits.cache':
    'Quando apri o vedi in anteprima un file (media delle chat, anteprime del Drive), Flectos lo decifra: [[per mostrarlo deve esistere in chiaro da qualche parte]]. Sul sito quel «qualche parte» è la memoria della pagina: non scriviamo copie decifrate su disco, e spariscono chiudendo la scheda o uscendo (un file che scarichi tu, invece, resta dove lo salvi). Su Android sono file veri, in una cache dell’app: si svuotano al [[blocco dell’app]], al logout e con «cancella tutti i dati locali», ma mentre l’app è sbloccata esistono in chiaro sul dispositivo.',
  'privacy.limits.push':
    'Se attivi le notifiche push, il server conserva l’endpoint del servizio di notifica e le due chiavi che servono a cifrare il contenuto del push. Sono dati [[in chiaro]] nel nostro database: chi ottenesse accesso al server potrebbe usarli per inviare notifiche a quel dispositivo. Il contenuto del messaggio non passa da lì (il push è vuoto: serve solo a svegliare l’app), e disattivando le notifiche la registrazione viene rimossa.',
  'privacy.limits.inbox':
    'Per leggere i messaggi conservati mentre eri offline, il client chiede il tuo inbox a un indirizzo che [[contiene la tua pubkey]] (…/<pubkey>). Il gestore di quel relay impara quindi quale identità sta leggendo, oltre a quando. È il costo di un inbox che funziona senza consegnare la chiave al server; se preferisci, puoi disattivare l’inbox e ricevere i messaggi solo dai relay che scegli.',
  'privacy.limits.esterni':
    'Le immagini di profilo e dei gruppi hanno un indirizzo scelto da chi le pubblica, e caricarle direbbe a quel server il tuo IP. Per questo l’app, [[per impostazione predefinita]], non le carica da host esterni e ti chiede un consenso esplicito quando apri un link di condivisione che punta altrove. Le connessioni di rete sono ristrette agli host che l’app deve contattare per funzionare, non a un elenco chiuso di domini: la difesa è il consenso, non l’allowlist.',
  'privacy.limits.atrest':
    'Sull’app Android il database è cifrato, ma la chiave che lo apre sta nel portachiavi del dispositivo e [[non è legata a un gesto tuo]]: non chiede un’impronta, un volto o un PIN, ed è per questo che l’app può leggere e scrivere anche in secondo piano. La cifratura difende il [[file]] (telefono spento, copia dei dati, backup), non l’app in esecuzione: chi esegue codice con i permessi dell’app, o chi prende il telefono sbloccato con l’app aperta, vede quello che vede l’app. Il blocco dell’app chiude la schermata e cancella le copie decifrate, ma [[non fa sparire la chiave]] dal dispositivo: per quello serve il logout, che la cancella.',
  'privacy.limits.scoperta':
    'Per cercare i profili di chi non è ancora un contatto, il client tiene alcuni relay di scoperta che non hai scelto tu e che non puoi rimuovere. A quei relay l’app non manda più le sottoscrizioni dei tuoi messaggi privati né le tue liste cifrate, ma manda ancora i [[messaggi di gruppo]] e la [[segnalazione delle chiamate]]: sono le due cose che fra persone su relay diversi si incontrano solo lì. Il sito, per ricevere i messaggi inviati da client di terzi, manda loro anche la sottoscrizione dei messaggi cifrati.',
  'privacy.rights.title': 'I tuoi diritti (GDPR)',
  'privacy.rights.body':
    'Dalla schermata delle impostazioni puoi [[esportare]] tutti i dati che deteniamo sulla tua chiave pubblica (art. 15 e 20) e [[cancellare il tuo account]] (art. 17): nomi revocati, abbonamenti, blob, notifiche, log rimossi, e ti viene restituita una copia finale di ciò che è stato eliminato. La richiesta è firmata con la tua chiave, quindi serve solo l’accesso all’app: nessuna email di verifica.',
  'privacy.rights.warning':
    'Attenzione: la cancellazione è irreversibile e fa perdere i servizi già pagati. Non è un rimborso e non lo sostituisce: se hai diritto di recedere da un acquisto, vedi la sezione apposita dei [[Termini di servizio]]. I messaggi non sono coinvolti, non sono mai stati sui nostri server. Per i dati presenti sui relay valgono le politiche dei rispettivi gestori.',
  // ── Art. 13(1)(f): i trasferimenti fuori dall'UE ────────────────────────
  // Nessuno dei fornitori è europeo, e l'informativa non lo diceva: è
  // l'elemento dell'art. 13 che mancava in modo più vistoso. Va dichiarato che
  // avvengono E con quale garanzia — non basta elencare i responsabili.
  'privacy.transfers.title': 'Trasferimenti fuori dall’Unione europea',
  'privacy.transfers.body':
    'I fornitori elencati qui sopra hanno sede o infrastruttura anche [[fuori dallo Spazio economico europeo]], negli Stati Uniti. Il trasferimento avviene sulla base della [[decisione di adeguatezza]] della Commissione europea per il quadro UE-USA sulla privacy dei dati, dove il fornitore vi aderisce, oppure delle [[clausole contrattuali standard]] approvate dalla Commissione. Puoi chiederci copia delle garanzie in essere scrivendo al recapito indicato in fondo a questa pagina.',

  // ── Art. 13(2)(d): il reclamo all'autorità di controllo ─────────────────
  'privacy.rights.others':
    'Oltre a questi hai il diritto di chiedere la [[rettifica]] dei dati inesatti (art. 16), la [[limitazione]] del trattamento (art. 18) e di [[opporti]] al trattamento fondato sul legittimo interesse, cioè ai contatori anti-abuso (art. 21).',
  'privacy.rights.complaint':
    'Se ritieni che il trattamento violi il Regolamento puoi proporre [[reclamo al Garante per la protezione dei dati personali]] (garanteprivacy.it) o all’autorità di controllo dello Stato in cui risiedi.',

  // ── Art. 13(2)(f) e art. 37: dire che NON ci sono ───────────────────────
  // Non è obbligatorio nominare un DPO che non esiste, ma dichiararne
  // l'assenza toglie una domanda a chi legge — e a chi verifica.
  'privacy.noDpoNoAuto':
    'Non è stato nominato un responsabile della protezione dei dati: il trattamento non rientra fra i casi in cui il Regolamento lo impone (art. 37). Non esiste alcun processo decisionale automatizzato né profilazione (art. 22): nessuna decisione che ti riguardi viene presa da un algoritmo.',
  'privacy.contacts.title': 'Contatti',
  'privacy.contacts.body':
    'Per richieste relative alla privacy: [[privacy@flectos.com]].',
  'privacy.prevalence':
    'In caso di conflitto o divergenza fra la versione italiana e quella inglese, fa fede la versione italiana.',

  'legal.terms.title': 'Termini di servizio',
  'terms.intro':
    'Usando Flectos accetti questi termini. Flectos è un software libero fornito [[così com’è]]: i tuoi messaggi non li ospita nessuno, nessuno li rivende, e nessuno garantisce un servizio continuativo. I servizi opzionali a pagamento li gestisce il titolare indicato nell’[[informativa privacy]]. Leggi con attenzione: la responsabilità della tua chiave e dei tuoi messaggi è tua.',
  'terms.what.title': 'Cos’è Flectos',
  'terms.what.body':
    'Flectos è un’interfaccia (client) per il protocollo decentralizzato Nostr. Non è un servizio centralizzato: non hostiamo i tuoi messaggi e non controlliamo i relay su cui transitano. Flectos ti mette in condizione di usare la rete Nostr in modo cifrato e privato.',
  'terms.key.title': 'La tua chiave, la tua responsabilità',
  'terms.key.soleAccess':
    'La chiave privata è l’unico modo per accedere al tuo account: custodiscila tu.',
  'terms.key.lost':
    'Se la perdi, [[non è recuperabile]] e perderai l’accesso ai messaggi.',
  'terms.key.compromised':
    'Se viene compromessa, chi la possiede può impersonarti e leggere i tuoi messaggi.',
  'terms.acceptable.title': 'Uso accettabile',
  'terms.acceptable.body':
    'Ti impegni a non usare Flectos per attività illecite, per molestare altri utenti o per diffondere contenuti vietati dalla legge applicabile. Sei l’unico responsabile dei contenuti che pubblichi e invii.',
  'terms.relays.title': 'Relay di terze parti',
  'terms.relays.body':
    'I messaggi transitano su relay gestiti da soggetti indipendenti, con proprie regole e disponibilità. Flectos non garantisce la consegna, la persistenza o la disponibilità dei relay e non risponde del loro operato.',
  'terms.warranty.title': 'Assenza di garanzie',
  'terms.warranty.body':
    'Il software è fornito «così com’è», senza garanzie di alcun tipo. Nei limiti consentiti dalla legge, Flectos e i suoi autori non sono responsabili per perdita di dati, di chiavi o di messaggi, né per danni derivanti dall’uso o dall’impossibilità d’uso dell’applicazione.',
  'terms.license.title': 'Software libero',
  'terms.license.body':
    'Flectos è rilasciato sotto licenza [[MIT]]. Il repository pubblico non è ancora aperto: quando lo sarà, questa pagina indicherà dove consultare il codice, controllarlo e contribuire.',
  'terms.law.title': 'Legge applicabile e foro competente',
  'terms.law.body':
    'Questi termini sono regolati dalla legge italiana. Per ogni controversia è competente il foro di {court}, fatte salve le norme inderogabili che riconoscono al consumatore il foro del proprio luogo di residenza o domicilio.',
  'terms.withdrawal.title': 'Diritto di recesso',
  'terms.withdrawal.body':
    'Se acquisti come consumatore hai [[quattordici giorni]] per recedere da un acquisto fatto a distanza, senza doverne dare motivo (art. 52 del Codice del consumo). I servizi di Flectos sono però contenuto digitale che viene attivato [[subito]]: per questo, prima di ogni pagamento ti chiediamo di dichiarare che vuoi l’attivazione immediata e che sai di perdere il recesso una volta attivo il servizio (art. 59, comma 1, lettera o). Se non lo dichiari, l’acquisto non parte.',
  'terms.withdrawal.how':
    'Finché non hai reso quella dichiarazione, o se il servizio non è stato attivato, puoi recedere scrivendo a [[privacy@flectos.com]] dalla chiave con cui hai comprato: rimborsiamo in sat l’importo pagato, sulla fattura Lightning che ci indichi.',

  'terms.changes.title': 'Modifiche ai termini',
  'terms.changes.body':
    'Questi termini possono essere aggiornati. L’uso continuato dell’applicazione dopo una modifica costituisce accettazione della versione aggiornata.',
  'terms.prevalence':
    'In caso di conflitto o divergenza fra la versione italiana e quella inglese, fa fede la versione italiana.',

  'legal.security.title': 'Segnalare una vulnerabilità',
  'security.intro.body':
    'Se hai trovato un problema di sicurezza in Flectos, vogliamo saperlo. Questa pagina dice come segnalarlo, cosa aspettarti e cosa ti chiediamo di non fare. È il documento a cui punta il campo [[Policy]] del nostro [[security.txt]].',
  'security.report.title': 'Come segnalare',
  'security.report.contact':
    'Scrivi a [[security@flectos.com]]. Se preferisci, puoi contattarci su Nostr con un messaggio cifrato: in quel caso il contenuto non passa da nessuna casella di posta.',
  'security.report.details':
    'Aiuta molto ricevere: cosa hai osservato, i passi per riprodurlo, la versione o il commit, la piattaforma (web, PWA iOS o Android), e l’impatto che ritieni abbia. Un proof-of-concept minimo vale più di una descrizione lunga.',
  'security.expect.title': 'Cosa aspettarti',
  'security.expect.ack':
    'Una conferma di ricezione entro [[10 giorni lavorativi]].',
  'security.expect.triage':
    'Una prima valutazione (se lo consideriamo un problema, e quanto grave) entro [[30 giorni]] dalla conferma.',
  'security.expect.updates':
    'Aggiornamenti mentre lavoriamo alla correzione, e un avviso quando è pubblicata.',
  'security.expect.credit':
    'Il credito pubblico nel commit o nelle note di rilascio, se lo desideri. Puoi anche chiedere di restare anonimo.',
  'security.expect.noreward':
    'Flectos è un progetto piccolo e [[non ha un programma di ricompense]]: non offriamo denaro per le segnalazioni. Preferiamo dirlo qui piuttosto che lasciartelo scoprire dopo.',
  'security.disclosure.title': 'Divulgazione',
  'security.disclosure.window':
    'Ti chiediamo di darci un margine ragionevole per correggere prima di rendere pubblico il dettaglio, indicativamente [[90 giorni]], meno se il problema è già sfruttato o se la correzione esce prima. Se non ti rispondiamo entro i tempi scritti sopra, considerati libero di pubblicare: il silenzio è un nostro problema, non un vincolo per te.',
  'security.disclosure.commits':
    'Quando una segnalazione porta a una correzione, la descriviamo per esteso nel messaggio di commit e nelle note di rilascio (consultabili pubblicamente appena aperto il repository).',
  'security.dont.title': 'Cosa ti chiediamo di non fare',
  'security.dont.data':
    'Non accedere, modificare o cancellare dati di altre persone. Se durante una prova ti imbatti in dati altrui, fermati e diccelo.',
  'security.dont.dos':
    'Non degradare il servizio: niente test di carico o denial-of-service.',
  'security.dont.social':
    'Niente ingegneria sociale verso utenti o collaboratori, né accesso fisico.',
  'security.dont.own':
    'Prova sulla tua identità e sui tuoi dati. Creare un account di prova è gratuito e istantaneo.',
  'security.dont.legalaid':
    'Se rispetti queste condizioni e resti dentro il perimetro dichiarato qui sotto, non intraprenderemo azioni legali nei tuoi confronti per la ricerca svolta, e considereremo la segnalazione fatta in buona fede. Due limiti che non dipendono da noi: questo impegno vale solo per noi e non può vincolare i fornitori su cui il servizio gira ([[Cloudflare]], [[ACINQ]], i gestori dei relay), e non copre condotte comunque vietate dalla legge, come l’accesso ai dati di altre persone o l’interruzione del servizio.',
  'security.scope.title': 'Cosa rientra',
  'security.scope.body':
    'Il client web e la PWA ([[flectos.com]]), l’app Android — distribuita come APK firmato fuori dagli store — e i servizi che gestiamo noi sotto [[flectos.com]]: identificatori NIP-05, storage Blossom, inbox relay, credenziali TURN e gateway delle notifiche.',
  'security.out.title': 'Cosa non rientra',
  'security.out.relays':
    'I [[relay Nostr di terzi]]. Sono servizi indipendenti che non controlliamo: vanno segnalati a chi li gestisce.',
  'security.out.protocol':
    'Le [[proprietà note del protocollo]] Nostr, per esempio il fatto che i metadati di un evento siano visibili ai relay a cui viene pubblicato. Se pensi che stiamo esponendo più del necessario, però, quello ci interessa.',
  'security.out.scanners':
    'I risultati di scanner automatici senza un impatto dimostrato, e le segnalazioni che riguardano solo la configurazione di header o versioni di librerie senza uno sfruttamento concreto.',
  'security.prevalence':
    'In caso di conflitto o divergenza fra la versione italiana e quella inglese, fa fede la versione italiana.',

  // ══════════════════════════════════════════════════════════════════════════
  // Ultime route pubbliche: NIP-05, invito a un gruppo, file condiviso.
  // Testo italiano di partenza, non una ritraduzione dall’inglese: le tre
  // pagine sono di servizio, quindi la traduzione è fedele e asciutta. Gli
  // apostrofi sono `’` tipografici e le caporali `«...»` (GLOSSARIO §4), mai il
  // trattino lungo. Le voci con elementi inline usano i marcatori `[[...]]`.
  // ══════════════════════════════════════════════════════════════════════════

  // ── NIP-05: titolo, intestazioni e stato ──────────────────────────────────
  'nip05.modal.title': 'NIP-05 @flectos.com',
  'nip05.title': 'Registra il tuo NIP-05',
  'nip05.duration.label': 'Durata',
  'nip05.anotherName.label': 'Registra un altro nome',
  'nip05.name.label': 'Nome',
  'nip05.name.placeholder': 'mario',
  'nip05.names.title': 'I miei nomi',
  'nip05.names.refresh': 'Aggiorna',
  'nip05.names.refreshing': 'Aggiorno…',
  'nip05.current': '● È il tuo NIP-05 attuale',

  'nip05.status.checking': 'Controllo disponibilità…',
  'nip05.status.reserved': 'Nome riservato.',
  'nip05.status.taken': 'Già registrato.',
  'nip05.status.free': 'Disponibile.',
  'nip05.action.reserve': 'Prenota nome',
  'nip05.action.reserving': 'Firma e prenotazione…',
  'nip05.action.renew': 'Rinnova',
  'nip05.action.revoke': 'Revoca',
  'nip05.action.restore': 'Ripristina',
  'nip05.action.setNip05': 'Usa come mio NIP-05',
  'nip05.action.generateInvoice': 'Genera invoice',
  'nip05.action.confirm': 'Conferma',
  'nip05.action.confirmRevoke': 'Conferma revoca',
  'nip05.action.cancel': 'Annulla',
  'nip05.waitingKey': 'Attendo la chiave…',
  'nip05.backToApp': 'Torna all’app',

  'nip05.done.activated': 'Nome attivato!',
  'nip05.done.renewed': 'Nome rinnovato!',
  'nip05.done.activatedBody': 'Ora puoi usarlo come tuo identificativo NIP-05.',
  'nip05.done.renewedBody': 'La scadenza è stata estesa.',
  'nip05.done.myNames': 'I miei nomi',

  'nip05.pay.title': 'Quasi fatto',
  'nip05.pay.renewTitle': 'Rinnovo in attesa',
  'nip05.pay.invoice': 'Paga questa invoice Lightning [[{amount}]] per ',
  'nip05.pay.activate': 'attivare il nome.',
  'nip05.pay.extend': 'estendere il nome.',
  'nip05.pay.tapQr': 'Tocca il QR per aprire il wallet, oppure copia l’invoice qui sotto.',
  'nip05.pay.qrAria': 'Apri l’invoice nel wallet Lightning',
  'nip05.pay.qrAlt': 'QR dell’invoice Lightning',
  'nip05.pay.copied': 'Invoice copiata',
  'nip05.pay.copy': '(copia)',
  'nip05.pay.ownershipMissing': 'Il nome è attivo, ma non risulta tra i tuoi nomi. Non è una conferma di acquisto: puoi tornare alla lista per verificarlo. Continueremo a controllare fino alla scadenza della fattura.',
  'nip05.pay.expired': 'La fattura è scaduta. Torna ai tuoi nomi per verificarne lo stato prima di riprovare.',
  'nip05.pay.waiting': 'In attesa del pagamento… (~{minutes} min)',
  'nip05.pay.pendingRenew': 'Rinnovo valido ancora [[~{minutes} min]].',
  'nip05.pay.pendingReserve': 'Prenotazione valida ancora [[~{minutes} min]].',
  'nip05.pay.inactive':
    'Il pagamento Lightning non è ancora attivo: l’operazione resta in attesa e scade da sola.',
  'nip05.pay.cancelToNames': 'Annulla e torna ai miei nomi',
  'nip05.pay.cancelToApp': 'Annulla e torna all’app',

  'nip05.activated':
    'Ottieni [[nome@flectos.com]] per la tua identità Nostr. Serve la firma con la tua chiave: accedi per continuare.',
  'nip05.activated.signIn': 'Accedi a Flectos',
  'nip05.chooseName': 'Scegli il nome per la tua identità [[@{domain}]].',

  'nip05.state.active.lifetime': 'Attivo · a vita',
  'nip05.state.active.expires': 'Attivo · scade {date}',
  'nip05.state.grace.until': 'Scaduto · rinnovabile fino al {date}',
  'nip05.state.grace': 'Scaduto · in grace',
  'nip05.state.pending.expires': 'In attesa di pagamento · scade tra ~{minutes} min',
  'nip05.state.pending': 'In attesa di pagamento',
  'nip05.state.revoked.until': 'Revocato · ripristinabile fino al {date}',
  'nip05.state.revoked': 'Revocato',

  'nip05.pending.hint': 'Scade da sola se non paghi, poi torna riprenotabile.',
  'nip05.revoke.confirm':
    'Revocare [[{name}@{domain}]]? Sparirà dal nostr.json. Per qualche giorno potrai ri-registrarlo solo tu, poi tornerà libero per tutti. Non è rimborsabile.',
  'nip05.setNip05.confirm':
    'Impostare [[{name}@{domain}]] come tuo identificativo NIP-05? Pubblica un aggiornamento del profilo (kind:0) sui tuoi relay.',

  'nip05.tier.1y': '1 anno',
  'nip05.tier.5y': '5 anni',
  'nip05.tier.lifetime': 'A vita',
  'nip05.tier.1y.hint': 'Rinnovabile',
  'nip05.tier.5y.hint': 'Meno rinnovi',
  'nip05.tier.lifetime.hint': 'Per sempre',
  'nip05.sats': '{amount} sat',
  'nip05.pay.method': 'Pagamento in sats via Lightning. Il nome si attiva subito dopo il pagamento.',

  'nip05.info.summary': 'Come funziona e termini',
  'nip05.info.whatLead': 'Cos’è.',
  'nip05.info.what':
    'Ottieni un identificativo leggibile [[nome@flectos.com]] legato alla tua chiave Nostr, verificabile da qualsiasi client. Il nome è tuo (legato alla tua pubkey), ma è servito sul dominio flectos.com: stai usando un’identità su un dominio gestito da noi.',
  'nip05.info.paymentLead': 'Pagamento.',
  'nip05.info.payment':
    'In sats via Lightning. È una misura anti-spam, non un abbonamento: l’importo non è rimborsabile.',
  'nip05.info.durationLead': 'Durata e rinnovo.',
  'nip05.info.duration':
    'Ogni nome ha una scadenza (a vita = nessuna). Dopo la scadenza c’è un periodo in cui solo tu puoi rinnovarlo; passato quello, il nome torna registrabile da chiunque.',
  'nip05.info.revokeLead': 'Revoca e ripristino.',
  'nip05.info.revoke':
    'Puoi revocare un nome quando vuoi; per qualche giorno puoi ancora ripristinarlo, poi diventa libero per tutti.',
  'nip05.info.privacyLead': 'Privacy.',
  'nip05.info.privacy':
    'Nessun dato personale: registriamo solo la tua pubkey. Niente email, niente profilazione.',
  'nip05.info.remindersLead': 'Promemoria di scadenza.',
  'nip05.info.reminders':
    'Prima della scadenza ricevi un avviso come messaggio privato cifrato (NIP-17), inviato [[esclusivamente]] da questo account ufficiale:',
  'nip05.info.distrust': 'Diffida di promemoria che arrivano da altri mittenti.',
  'nip05.info.questions': 'Domande? [[{email}]]',

  'nip05.error.loadNames': 'Impossibile caricare i tuoi nomi.',
  'nip05.error.reserve': 'Prenotazione non riuscita.',
  'nip05.error.renew': 'Rinnovo non riuscito.',
  'nip05.error.revoke': 'Revoca non riuscita.',
  'nip05.error.restore': 'Ripristino non riuscito.',
  'nip05.error.setNip05': 'Impostazione del NIP-05 non riuscita.',
  'nip05.notice.renewed': 'Il pagamento precedente per [[{name}@{domain}]] è stato accreditato. Nessuna nuova fattura creata.',
  'nip05.notice.restored': '[[{name}@{domain}]] ripristinato.',
  'nip05.notice.set': '[[{name}@{domain}]] è ora il tuo NIP-05.',

  // ── Invito a un gruppo ────────────────────────────────────────────────────
  'groupJoin.title': 'Invito al gruppo',
  'groupJoin.invited':
    'Sei stato invitato a unirsi a [[«{groupName}»]]. Effettua il login per continuare.',
  'groupJoin.signIn': 'Accedi a Flectos',
  'groupJoin.open': 'Apri Flectos',
  'groupJoin.processing': 'Adesione in corso…',
  'groupJoin.elaborating': 'Elaborazione invito…',
  'groupJoin.backToApp': 'Torna all’app',
  'groupJoin.signInShort': 'Accedi',
  'groupJoin.error.invalidLink': 'Link non valido: ID gruppo mancante o malformato.',
  'groupJoin.error.invalidLinkShort': 'Link non valido.',
  'groupJoin.error.requestSent':
    'Richiesta inviata! L’admin del gruppo riceverà una notifica e potrà aggiungerti.',
  'groupJoin.error.legacy':
    'Questo invito usa un formato non più supportato: la chiave del gruppo viaggiava nel link. Chiedi all’amministratore un invito nuovo.',
  'groupJoin.error.noAdmin': 'Link incompleto: manca il contatto dell’amministratore.',
  'groupJoin.error.joinFailed': 'Errore durante l’adesione al gruppo.',

  // ── File condiviso (/s/:sha) ──────────────────────────────────────────────
  'share.title': 'File condiviso · cifrato E2EE',
  'share.error.incomplete': 'Link di condivisione incompleto.',
  'share.error.invalid': 'Link di condivisione non valido.',
  // FL-33: il link porta un host scelto da chi l'ha mandato, e contattarlo
  // rivela al suo gestore l'IP di chi apre. Si chiede prima.
  'share.consent.title': 'Questo link scarica da un altro server',
  'share.consent.body': 'Per aprirlo, il browser deve contattare {host}. Chi gestisce quel server vede il tuo indirizzo IP e che hai aperto questo link.',
  'share.consent.confirm': 'Apri comunque',
  'share.consent.cancel': 'Annulla',
  'share.error.consentDenied': 'Apertura annullata: non è stata contattata nessuna rete esterna.',
  'share.error.open': 'Impossibile aprire la condivisione.',
  'share.error.download': 'Download non riuscito.',
  'share.error.preview': 'Anteprima non riuscita.',
  'share.hostedOn': 'Ospitato su',
  'share.preview': 'Anteprima',
  'share.download': 'Scarica',
  'share.wait': 'Attendere…',
  'share.keyNotice': 'La chiave di decifratura è nel link e non viene mai inviata al server.',

  // ══════════════════════════════════════════════════════════════════════════
  // Area di accesso e identità (Step 3B).
  //
  // ATTENZIONE: queste voci italiane sono anche i selettori dei test e2e
  // (`e2e/harness.mjs`, `e2e/lingua.mjs`, `e2e/accesso.mjs`,
  // `e2e/personali.mjs`). «Nuova», «Chiave», «Accedi», «Genera nuova identità»,
  // «Reinserisci la chiave privata», «Mostra», «Proteggi con biometria e
  // entra», «Entra senza passkey», «Sblocca…», «La mia identità», «Modifica
  // profilo», «Nome visualizzato», «Salva», «Esci e cambia identità» restano
  // identiche parola per parola: qui si corregge solo l’apostrofo, mai le
  // parole.
  // ══════════════════════════════════════════════════════════════════════════

  'auth.brand.taglineLead': 'Parla libero,',
  'auth.brand.taglineAccent': 'resta invisibile',
  'auth.brand.e2e': 'Cifratura end-to-end (NIP-17)',
  'auth.brand.noServer': 'Nessun server centrale',
  'auth.brand.noPersonal': 'Nessun numero, nessun dato personale',
  'auth.subtitle': 'Messaggistica privata, nessun server centrale',

  'auth.help.summary': 'Nuovo su Flectos? Come funziona l’accesso',
  'auth.help.body':
    'Su Flectos non c’è registrazione: niente email, niente numero di telefono. La tua identità è una [[chiave crittografica]] che vive sul tuo dispositivo. La chiave [[pubblica]] (npub) è come il tuo indirizzo, da condividere; la chiave [[privata]] (nsec) è la password segreta che apre il tuo account, non condividerla con nessuno.',
  'auth.help.firstTime':
    'Se è la prima volta scegli [[Nuova]] e generi le chiavi in un istante. Se hai già un’identità Nostr, usa una delle altre opzioni qui sotto.',

  'auth.biometric.enter': 'Entra con passkey',
  'auth.biometric.unlocking': 'Sblocco…',
  'auth.biometric.orOther': 'oppure accedi con un altro metodo',
  'auth.biometric.failed': 'Sblocco biometrico fallito',

  'auth.tab.new': 'Nuova',
  'auth.tab.import': 'Chiave',
  'auth.tab.extension': 'Estensione',
  'auth.tab.remote': 'Remoto',

  'auth.new.body':
    'Genera una nuova coppia di chiavi. Prima di entrare dovrai salvare la chiave privata (nsec), [[non è recuperabile]].',
  'auth.new.help.summary': 'Cosa significa “coppia di chiavi”?',
  'auth.new.help.body':
    'Flectos crea due chiavi legate tra loro: [[npub]] (pubblica, il tuo identificativo da condividere) e [[nsec]] (privata, segreta).',
  'auth.new.help.warning':
    'Nessuno può recuperarle per te: se perdi la nsec perdi l’accesso ai messaggi. Per questo, subito dopo, ti chiediamo di salvarla in un gestore di password.',
  'auth.new.generate': 'Genera nuova identità',

  'auth.import.body':
    'Hai già un’identità Nostr? Incolla la tua chiave privata (nsec) per accedere.',
  'auth.import.keyLabel': 'Chiave privata (nsec)',
  'auth.import.placeholder': 'nsec1...',
  'auth.import.help.summary': 'Cos’è la nsec? È sicuro incollarla qui?',
  'auth.import.help.body':
    'La [[nsec]] è la tua chiave privata, quella che inizia con “nsec1…”. Equivale alla password del tuo account Nostr.',
  'auth.import.help.privacy':
    'Resta solo sul tuo dispositivo e non viene inviata a nessun server. Incollala solo su siti di cui ti fidi: chiunque la ottenga può impersonarti. Se preferisci non digitarla, usa un’estensione o un signer remoto (tab “Estensione” e “Remoto”).',
  'auth.import.submit': 'Accedi',
  'auth.import.loading': 'Accesso in corso…',
  'auth.import.invalid': 'nsec non valido. Controlla e riprova.',
  'auth.error.access': 'Accesso non riuscito',

  'auth.extension.body':
    'Usa Alby, nos2x o un’altra estensione NIP-07. La chiave privata non entra mai nell’app.',
  'auth.extension.help.summary': 'Cos’è un’estensione NIP-07?',
  'auth.extension.help.body':
    'È un componente aggiuntivo del browser (es. [[Alby]] o [[nos2x]]) che custodisce la tua chiave e firma gli accessi al posto tuo.',
  'auth.extension.help.advice':
    'Il vantaggio: la chiave privata resta nell’estensione e Flectos non la vede mai. È il metodo consigliato su desktop se hai già un’estensione installata.',
  'auth.extension.connect': 'Connetti estensione',
  'auth.extension.failed': 'Errore estensione',

  'auth.remote.body':
    'Firma da remoto con un signer NIP-46 (nsec.app, Amber, nsecbunker…). La chiave privata resta nel signer. L’affidabilità dipende dal signer: alcuni (es. nsec.app) possono essere intermittenti. Su iOS web valuta lo sblocco con passkey.',
  'auth.remote.help.summary': 'Cos’è un signer remoto (NIP-46)?',
  'auth.remote.help.body':
    'Un [[signer]] è un’app o un servizio (es. [[Amber]] su Android, [[nsec.app]] sul web) che conserva la tua chiave e approva gli accessi da remoto. Flectos non vede mai la chiave.',
  'auth.remote.help.how':
    'Hai due modi: incollare il codice [[bunker://]] (o un indirizzo tipo nome@dominio) fornito dal signer, oppure generare un codice [[nostrconnect]] qui e autorizzarlo dal signer.',
  'auth.remote.bunker.label': 'URI bunker o indirizzo NIP-05 del signer',
  'auth.remote.bunker.placeholder': 'bunker://… oppure nome@dominio',
  'auth.remote.bunker.connect': 'Connetti con bunker',
  'auth.remote.connectFailed': 'Connessione al signer fallita',
  'auth.remote.connectFailedNostr': 'Connessione nostrconnect fallita',
  'auth.remote.or': 'oppure',
  'auth.remote.generate': 'Genera codice nostrconnect',
  'auth.remote.authorize':
    'Autorizza nel tuo signer. Sullo stesso telefono usa il pulsante; da un altro dispositivo inquadra il QR.',
  'auth.remote.openInSigner': 'Apri nel signer',
  'auth.remote.qrAlt': 'QR nostrconnect',
  'auth.remote.copyCode': 'Copia codice',
  'auth.remote.waiting': 'In attesa del signer…',
  'auth.connecting': 'Connessione…',
  'auth.copied': 'Copiato',
  'auth.copy': 'Copia',

  'auth.backup.back': 'Indietro',
  'auth.backup.title': 'Salva la tua chiave privata',
  'auth.backup.step': 'Passo 2 di 2',
  'auth.backup.warning.title': 'Questa chiave non viene salvata sul dispositivo',
  'auth.backup.warning.body':
    'Se la perdi, [[non potrai più accedere ai tuoi messaggi]]. Copiala ora in un gestore di password.',
  'auth.backup.label': 'Chiave privata (nsec)',
  'auth.backup.hideKey': 'Nascondi chiave',
  'auth.backup.showKey': 'Mostra chiave',
  'auth.backup.hide': 'Nascondi',
  'auth.backup.show': 'Mostra',
  'auth.backup.copied': 'Copiata',
  'auth.backup.copy': 'Copia',
  'auth.backup.confirm':
    'Ho salvato la chiave privata in un posto sicuro e capisco che non è recuperabile.',
  'auth.backup.activating': 'Attivazione…',
  'auth.backup.protect': 'Proteggi con biometria e entra',
  'auth.backup.skip': 'Entra senza passkey',
  'auth.backup.enter': 'Entra in Flectos',
  'auth.backup.enrollFailed': 'Attivazione passkey fallita',

  'auth.identity.title': 'La mia identità',
  'auth.identity.loginVia': 'Login via {method}',
  'auth.identity.method.generated': 'chiave generata',
  'auth.identity.method.nsec': 'nsec importato',
  'auth.identity.method.nip07': 'estensione NIP-07',
  'auth.identity.method.nip46': 'signer remoto (NIP-46)',
  'auth.identity.edit': 'Modifica profilo',
  'auth.identity.qrHint': 'Scansiona con un client Nostr per scriverti',
  'auth.identity.qrDownload': 'Scarica QR',
  'auth.identity.publicKey': 'Chiave pubblica (npub)',
  'auth.identity.nip05.label': 'Nome NIP-05',
  'auth.identity.nip05.manage': 'Registra o rinnova un nome',
  'auth.identity.nip05.register': 'Registra nome @flectos.com',
  'auth.identity.nip05.body':
    'Un identificativo leggibile [[nome@flectos.com]] al posto dell’npub, verificabile da qualsiasi client Nostr.',
  'auth.identity.privateKey': 'Chiave privata (nsec), non condividere mai',
  'auth.identity.warnSave': 'Salva questa chiave: non è memorizzata sul dispositivo.',
  'auth.identity.passkey.label': 'Sblocco biometrico',
  'auth.identity.passkey.on': 'Attivo, sblocchi con Face ID / impronta',
  'auth.identity.passkey.disable': 'Disabilita',
  'auth.identity.passkey.enable': 'Proteggi con passkey (Face ID / impronta)',
  'auth.identity.passkey.activating': 'Attivazione…',
  'auth.identity.passkey.body':
    'Cifra la chiave e la sblocca col biometrico, niente più reinserimento della nsec ad ogni apertura. La chiave resta esportabile.',
  'auth.identity.passkey.relays':
    'Una copia cifrata finisce anche sui tuoi relay, ed è ciò che ti fa entrare da un dispositivo nuovo con la sola passkey. Senza il tuo biometrico è inerte. Disabilitando ne chiediamo la cancellazione, ma un relay non è tenuto a onorarla: consideralo un dato uscito.',
  'auth.identity.passkey.enableFailed': 'Attivazione fallita',
  'auth.identity.passkey.revealHint':
    'Per rivelare la chiave qui, abilita prima una passkey (sblocco biometrico). L’hai comunque già salvata alla creazione dell’account.',
  'auth.identity.passkey.revealCancelled': 'Rivelazione annullata o passkey non disponibile.',
  'auth.identity.adminAudit': 'Audit reminder inviati',
  'auth.identity.logout.confirm': 'Conferma logout',
  'auth.identity.logout.bullet1': 'Rimuove la chiave privata dalla sessione',
  'auth.identity.logout.bullet2': 'I dati locali restano per il prossimo accesso',
  'auth.identity.logout.bullet3': 'L’account resta nello switcher per rientrare',
  'auth.identity.logout.bullet4': 'Chiude le connessioni ai relay',
  'auth.identity.logout.button': 'Esci',
  'auth.identity.logout.cancel': 'Annulla',
  'auth.identity.logout.open': 'Esci (logout)',

  'auth.profile.title': 'Modifica profilo',
  'auth.profile.cancel': 'Annulla',
  'auth.profile.saving': 'Salvataggio…',
  'auth.profile.save': 'Salva',
  'auth.profile.banner': 'Cambia banner',
  'auth.profile.avatar': 'Cambia avatar',
  'auth.profile.loading': 'Caricamento…',
  'auth.profile.field.displayName': 'Nome visualizzato',
  'auth.profile.field.displayName.ph': 'Come vuoi essere chiamato',
  'auth.profile.field.username': 'Username',
  'auth.profile.field.username.ph': 'nomeutente',
  'auth.profile.field.bio': 'Bio',
  'auth.profile.field.bio.ph': 'Qualcosa su di te',
  'auth.profile.field.avatarUrl': 'Avatar (URL)',
  'auth.profile.field.bannerUrl': 'Banner (URL)',
  'auth.profile.field.nip05': 'NIP-05',
  'auth.profile.field.lud16': 'Lightning (lud16)',
  'auth.profile.field.website': 'Sito web',
  'auth.profile.placeholder.url': 'https://…',
  'auth.profile.placeholder.nip05': 'nome@dominio.com',
  'auth.profile.placeholder.lud16': 'nome@wallet.com',
  'auth.profile.uploadFailed': 'Upload dell’immagine fallito. Controlla la connessione.',
  'auth.profile.saveFailed': 'Salvataggio del profilo fallito',

  'auth.restore.title': 'Reinserisci la chiave privata',
  'auth.restore.body':
    'Per ricevere i messaggi è necessaria la tua chiave privata. Non viene mai salvata su disco, va reinserita ad ogni apertura.',
  'auth.restore.biometric': 'Sblocca con biometria',
  'auth.restore.orKey': 'oppure reinserisci la chiave',
  'auth.restore.label.nsec': 'Chiave nsec',
  'auth.restore.label.nsecHex': 'Chiave nsec o hex',
  'auth.restore.placeholder': 'nsec1...',
  'auth.restore.submit': 'Sblocca e ricevi messaggi',
  'auth.restore.logout': 'Esci e cambia identità',
  'auth.restore.error.otherIdentity': 'La passkey sblocca un’altra identità',
  'auth.restore.error.format': 'Formato non valido',
  'auth.restore.error.corrupt': 'Chiave corrotta (lunghezza errata)',
  'auth.restore.error.invalid': 'Inserisci una nsec valida o una chiave hex a 64 caratteri',
  'auth.restore.error.mismatch': 'Chiave errata: non corrisponde all’identità salvata',
  'auth.restore.error.unknown': 'Errore sconosciuto',

  'auth.accounts.title': 'Account',
  'auth.accounts.remove.confirm':
    'Rimuovere l’account? I suoi dati locali verranno cancellati.',
  'auth.accounts.remove': 'Rimuovi',
  'auth.accounts.remove.aria': 'Rimuovi account',
  'auth.accounts.cancel': 'Annulla',
  'auth.accounts.locked': 'richiede la nsec',
  'auth.accounts.biometric': 'sblocco biometrico',
  'auth.accounts.switch': 'Passa a',
  'auth.accounts.signIn': 'Accedi',
  'auth.accounts.add': '＋ Aggiungi account',
  'auth.accounts.error.switch': 'Cambio account fallito',
  'auth.accounts.error.remove': 'Rimozione fallita',
  // ── Chat: campo di scrittura, allegati e ridimensionamento ────────────────
  'chat.attachment': 'Allegato',
  'chat.mediaKind.attachment': 'allegato',
  'chat.mediaKind.audio': 'audio',
  'chat.input.outOfSpace': 'Spazio esaurito: l’{kind} supera lo spazio disponibile.',
  'chat.input.tooLarge': 'Il file è troppo grande da allegare. Scegli un file più piccolo di 100 MiB.',
  'chat.input.offline': 'Nessuna connessione: ri-allega l’{kind} quando torni online.',
  'chat.input.uploadFailed': 'Invio {kind} non riuscito. Ri-allegalo e riprova.',
  'chat.input.uploadUnavailable':
    'Invio allegati non disponibile con questo accesso. Accedi con chiave privata o signer remoto.',
  'chat.input.cancelReply': 'Annulla risposta',
  'chat.input.dismissError': 'Chiudi errore',
  'chat.input.attachFile': 'Allega file',
  'chat.input.shareLocation': 'Condividi posizione',
  'chat.input.placeholderLocked': 'Login con nsec per inviare messaggi',
  'chat.input.placeholder': 'Scrivi un messaggio…',
  'chat.input.uploading': 'Caricamento in corso',
  'chat.input.uploadingShort': 'Caricamento…',
  'chat.input.send': 'Invia',
  'chat.attachPreview.title': 'Invia allegato',
  'chat.attachPreview.titleNumbered': 'Invia allegato ({current}/{total})',
  'chat.attachPreview.compress': 'Comprimi foto',
  'chat.attachPreview.compressOn': 'Max 1920 px, JPEG (peso ridotto)',
  'chat.attachPreview.compressOff': 'Risoluzione originale',
  'chat.attachPreview.stripMetadata': 'Rimuovi metadati (EXIF / GPS)',
  'chat.attachPreview.stripMetadataOn': 'Elimina posizione GPS e dati fotocamera prima della cifratura',
  'chat.attachPreview.stripMetadataOff': 'Invia il file originale intatto con i metadati',
  'chat.attachPreview.send': 'Invia',
  'chat.attachPreview.cancel': 'Annulla',
  'chat.shareTarget.title': 'Condividi su Flectos',
  'chat.shareTarget.drive': 'Carica su Flectos Drive',
  'chat.shareTarget.driveSubtitle': 'Cartella cifrata su Drive',
  'chat.shareTarget.groupsSection': 'Gruppi',
  'chat.shareTarget.chatsSection': 'Chat',
  'chat.shareTarget.multipleFiles': '{count} file · {name}',
  'chat.shareTarget.limitNotice': 'Sono stati caricati solo i primi {max} file condivisi.',
  'chat.shareTarget.empty': 'Nessuna altra chat ancora. Salva nei Messaggi salvati o apri prima una chat.',
  'chat.gallery.title': 'Media e file',
  'chat.searchInChat': 'Cerca nella chat',
  'chat.searchInChatPlaceholder': 'Cerca in questa conversazione…',
  'chat.searchPrev': 'Risultato precedente',
  'chat.searchNext': 'Risultato successivo',
  'chat.gallery.photos': 'Foto',
  'chat.gallery.audioVideo': 'Audio e video',
  'chat.gallery.files': 'File',
  'chat.gallery.emptyPhotos': 'Nessuna foto condivisa in questa chat.',
  'chat.gallery.emptyAudioVideo': 'Nessun vocale o video condiviso in questa chat.',
  'chat.gallery.emptyFiles': 'Nessun file condiviso in questa chat.',
  'chat.gallery.jumpToMessage': 'Vai al messaggio',
  // ── Chat: lista conversazioni, inviti e ricerca ───────────────────────────
  'chat.media.image': 'Immagine',
  'chat.media.video': 'Video',
  'chat.media.audio': 'Audio',
  'chat.nicknameBadge': 'nick',
  'chat.empty.title': 'Nessuna conversazione',
  'chat.empty.body': 'Condividi il tuo QR o incolla la npub di un contatto',
  'chat.empty.start': 'Inizia una chat',
  'chat.backupBanner.title': 'Backup cifrato trovato',
  'chat.backupBanner.body': 'Salvato {when}. Ripristina tutte le tue chat e i gruppi su questo dispositivo.',
  'chat.backupBanner.dismiss': 'Non ora',
  'chat.sections.moveDown': 'Sposta {label} in basso',
  'chat.sections.moveUp': 'Sposta {label} in alto',
  'chat.sections.moveDownShort': 'Sposta in basso',
  'chat.sections.moveUpShort': 'Sposta in alto',
  'chat.search.placeholder': 'Cerca chat e messaggi…',
  'chat.search.clear': 'Cancella ricerca',
  'chat.search.noResults': 'Nessuna chat o messaggio per «{query}»',
  'chat.filter.all': 'Tutte',
  'chat.nav.chats': 'Chat',
  'chat.nav.calls': 'Chiamate',
  'chat.filter.unread': 'Non lette',
  'chat.filter.groups': 'Gruppi',
  'chat.filter.emptyUnread': 'Nessuna chat non letta',
  'chat.filter.requests': 'Richieste',
  'chat.filter.archived': 'Archiviate',
  'chat.filter.allArchived': 'Tutte le chat sono archiviate',
  'chat.requests.bannerTitle': 'Richieste di messaggio',
  'chat.requests.bannerSubtitle': {
    one: '{count} conversazione da chi non è in rubrica',
    other: '{count} conversazioni da chi non è in rubrica',
  },
  'chat.requests.listHint':
    'Messaggi ricevuti da chi non è nella tua rubrica. Apri una richiesta per accettarla o bloccarla.',
  'chat.requests.chatTitle': 'Richiesta di messaggio',
  'chat.requests.chatBody':
    'Questo contatto non è nella tua rubrica. Rispondere o accettare sposterà la chat nell’elenco principale.',
  'chat.requests.accept': 'Accetta',
  'chat.requests.blockAndDelete': 'Blocca ed elimina',
  'chat.invites.title': 'Inviti ai gruppi',
  'chat.invites.from': 'Invito da {name}',
  'chat.invites.becomesAdmin':
    'Accettando, [[{name}]] diventa l’admin di questo gruppo nella tua vista.',
  'chat.invites.declaresMembers':
    'L’invito dichiara anche gli altri membri, eventuali altri admin inclusi: accettare significa fidarsi di quella lista così com’è.',
  'chat.invites.accept': 'Accetta',
  'chat.invites.decline': 'Rifiuta',
  'chat.section.groups': 'Gruppi',
  'chat.section.private': 'Chat private',
  'chat.section.inMessages': 'Nei messaggi',
  'chat.group.meta': '{members} · {access}',
  'chat.group.members': { one: '{count} membro', other: '{count} membri' },
  'chat.group.access.open': 'aperto',
  'chat.group.access.closed': 'chiuso',
  'chat.group.type.small': 'Gruppo',
  'chat.group.type.encrypted': 'Gruppo cifrato',
  'chat.group.badge': 'gruppo',
  'chat.conv.options': 'Opzioni conversazione con {name}',
  'chat.conv.deleteConfirm': 'Eliminare questa conversazione?',
  'chat.conv.delete': 'Elimina conversazione',
  'chat.conv.deleteShort': 'Elimina',
  'chat.conv.cancel': 'Annulla',
  'chat.conv.block': 'Blocca utente',
  'chat.conv.pin': 'Fissa in alto',
  'chat.conv.unpin': 'Rimuovi dai fissati',
  'chat.conv.pinned': 'Fissata in alto',
  'chat.conv.mute': 'Silenzia notifiche',
  'chat.conv.unmute': 'Riattiva notifiche',
  'chat.conv.muted': 'Notifiche silenziate',
  'chat.conv.draftPrefix': 'Bozza:',
  'chat.conv.markUnread': 'Segna come non letta',
  'chat.conv.archive': 'Archivia chat',
  'chat.conv.unarchive': 'Rimuovi dall’archivio',
  'chat.conv.markRead': 'Segna come letta',
  'chat.drop.hint': 'Rilascia i file qui per allegarli',
  'chat.quickSwitcher.title': 'Vai a una chat',
  'chat.quickSwitcher.placeholder': 'Cerca contatto, gruppo o npub…',
  'chat.quickSwitcher.empty': 'Nessuna chat o contatto trovato',
  'chat.quickSwitcher.groupBadge': 'Gruppo',
  'chat.quickSwitcher.contactBadge': 'Contatto',
  'chat.quickSwitcher.hint': '↑↓ sposta · Invio apri · Esc chiudi',
  // ── Chat: bolla del messaggio, media e menu ───────────────────────────────
  'chat.bubble.imageRemoved': '[immagine rimossa]',
  'chat.bubble.loadImage': 'Carica immagine',
  'chat.bubble.loadAudio': 'Carica audio',
  'chat.bubble.audioSpeed': 'Velocità di riproduzione',
  'chat.audio.play': 'Riproduci messaggio vocale',
  'chat.audio.pause': 'Metti in pausa il messaggio vocale',
  'chat.audio.seek': 'Posizione di riproduzione audio',
  'chat.bubble.loadVideo': 'Carica video',
  'chat.bubble.loadEncrypted.image': 'Carica immagine (cifrata)',
  'chat.bubble.loadEncrypted.audio': 'Carica audio (cifrato)',
  'chat.bubble.loadEncrypted.video': 'Carica video (cifrato)',
  'chat.bubble.loadEncrypted.file': 'Scarica allegato (cifrato)',
  'chat.bubble.downloadFile': 'Scarica file',
  'chat.bubble.riskyFileWarning': 'File potenzialmente rischioso: apri solo se ti fidi del mittente.',
  'chat.bubble.downloadAnyway': 'Scarica comunque',
  'chat.bubble.decrypting': 'Decifro l’allegato…',
  'chat.bubble.decryptFailed': 'Decrittazione media fallita',
  'chat.bubble.mediaRemoved': '[media rimosso: URL non valido]',
  'chat.bubble.options': 'Opzioni messaggio',
  'chat.bubble.retryTitle': 'Invio fallito, tocca per riprovare',
  'chat.bubble.retryAria': 'Invio fallito, riprova',
  'chat.bubble.retry': 'Riprova',
  'chat.bubble.sent': 'Inviato',
  'chat.bubble.reaction.mine': 'La tua reazione',
  'chat.bubble.reaction.contact': 'Reazione del contatto',
  'chat.bubble.reactWith': 'Reagisci con {emoji}',
  'chat.bubble.delivery': 'Dettagli consegna',
  'chat.bubble.copyText': 'Copia testo',
  'chat.bubble.reply': 'Rispondi',
  'chat.bubble.forward': 'Inoltra',
  'chat.bubble.select': 'Seleziona',
  'chat.bubble.pin': 'Fissa messaggio',
  'chat.bubble.unpin': 'Rimuovi dai fissati',
  'chat.pin.bannerTitle': 'Messaggio fissato',
  'chat.pin.bannerTitleCount': 'Messaggio fissato · {current}/{total}',
  'chat.pin.modalTitle': 'Messaggi fissati ({count})',
  'chat.pin.showAll': 'Mostra tutti i messaggi fissati',
  'chat.pin.unpin': 'Rimuovi',
  'chat.pin.pinnedBadge': 'Fissato',
  'chat.bubble.deleteConfirm': 'Eliminare dal dispositivo?',
  'chat.bubble.delete': 'Elimina',
  'chat.bubble.cancel': 'Annulla',
  'chat.bubble.deleteEveryone': 'Elimina per tutti',
  'chat.bubble.deleteEveryone.title':
    'Chiede al destinatario di eliminare la sua copia. Non è garantito.',
  'chat.bubble.lightbox': 'Immagine ingrandita',
  'chat.lightbox.zoomIn': 'Ingrandisci',
  'chat.lightbox.zoomOut': 'Riduci',
  'chat.lightbox.resetZoom': 'Ripristina ingrandimento',
  'chat.lightbox.close': 'Chiudi immagine',
  'chat.selection.count': { one: '{count} selezionato', other: '{count} selezionati' },
  'chat.selection.clear': 'Annulla selezione',
  'chat.selection.copy': 'Copia selezionati',
  'chat.selection.forward': 'Inoltra selezionati',
  'chat.selection.delete': 'Elimina selezionati',
  'chat.selection.deleteConfirm': {
    one: 'Eliminare {count} messaggio da questo dispositivo?',
    other: 'Eliminare {count} messaggi da questo dispositivo?',
  },
  'chat.mentions.title': 'Menziona un membro',
  // ── Chat: finestra della conversazione ────────────────────────────────────
  'chat.timer.off': 'Disattivato',
  'chat.timer.1h': '1 ora',
  'chat.timer.1d': '1 giorno',
  'chat.timer.1w': '1 settimana',
  'chat.error.notSent': 'Messaggio non inviato: tocca «Riprova» sulla bolla.',
  'chat.error.mediaNotSent': 'Media non inviato: tocca «Riprova» sulla bolla.',
  'chat.error.retryFailed': 'Ritrasmissione fallita. Riprova più tardi.',
  'chat.error.locationFailed':
    'Invio posizione fallito. Controlla la connessione e riprova.',
  'chat.unread.label': { one: '{count} non letto', other: '{count} non letti' },
  'chat.scroll.unread': {
    one: '{count} messaggio non letto',
    other: '{count} messaggi non letti',
  },
  'chat.scroll.unreadAria': {
    one: '{count} messaggio non letto, vai all’ultimo',
    other: '{count} messaggi non letti, vai all’ultimo',
  },
  'chat.scroll.latest': 'Vai all’ultimo messaggio',
  'chat.profile.changed.title':
    'Il profilo di questo contatto è cambiato, tocca per vedere cosa',
  'chat.profile.changed': 'Il profilo di questo contatto è cambiato',
  'chat.nip05.verified': 'NIP-05 verificato',
  'chat.nip05.notVerifiable':
    'NIP-05 non verificabile (dominio non risponde o pubkey diversa)',
  'chat.nip05.checking': 'Verifica NIP-05 in corso…',
  'chat.nip05.notVerifiedShort': 'non verificato',
  'chat.nip05.checkingShort': 'verifica in corso',
  'chat.contact.remove': 'Rimuovi dalla rubrica',
  'chat.contact.save': 'Salva in rubrica',
  'chat.dismissError': 'Chiudi errore',
  'chat.forward.title': 'Inoltra a…',
  'chat.contacts.title': 'Contatti',
  'chat.forward.empty': 'Nessuna destinazione disponibile.',
  'chat.forwarded': 'Messaggio inoltrato',
  'chat.nickname.set': 'Imposta soprannome',
  'chat.nickname.placeholder': 'Soprannome…',
  'chat.videoCall': 'Videochiamata',
  'chat.timer.title': 'Messaggi effimeri',
  'chat.loadingMessages': 'Caricamento messaggi…',
  'chat.empty.noMessages': 'Nessun messaggio ancora.',
  'chat.empty.startConversation': 'Inizia la conversazione!',
  'chat.empty.e2e': 'I messaggi sono cifrati end-to-end',
  'chat.nip46.authorize':
    'Apri [[nsec.app]] sul tuo dispositivo e autorizza l’operazione, poi riprova.',
  // ── Chat: guscio, menu account e notifiche ────────────────────────────────
  'chat.accountMenu': 'Menu account',
  'chat.landmark.title': 'Chat di Flectos',
  'chat.landmark.list': 'Conversazioni',
  'chat.landmark.chat': 'Conversazione aperta',
  'chat.sidebar.resize': 'Ridimensiona barra laterale',
  'chat.backToList': 'Torna alla lista',
  'chat.moreActions': 'Altre azioni',
  'chat.nip05.verifiedShort': 'verificato',
  'chat.menu.drive': 'File (Drive)',
  'chat.menu.contacts': 'Rubrica',
  'chat.menu.themeLight': 'Tema chiaro',
  'chat.menu.themeDark': 'Tema scuro',
  'chat.joinRequest': 'Richiesta di accesso da {name}',
  'chat.search.inMessages': 'Cerca nei messaggi',
  'chat.newConversation': 'Nuova conversazione',
  'chat.newConversation.long': 'Avvia nuova conversazione',
  'chat.noOpenConversation': 'Nessuna conversazione aperta',
  'chat.selectConversation': 'Seleziona una chat dalla lista o iniziane una nuova.',
  'chat.newChat': 'Nuova chat',
  // ── Chat: card di file condiviso, posizione, microfono e ricerca ──────────
  'chat.share.fallbackName': 'File condiviso',
  'chat.share.cardSubtitle': 'File condiviso · cifrato E2E',
  'chat.location.previewAria': 'Anteprima posizione',
  'chat.location.fallbackLabel': 'Posizione condivisa',
  'chat.location.accuracy': '· precisione {radius}',
  'chat.location.openInMaps': 'Apri in mappe →',
  'chat.mic.denied': 'Permesso microfono negato. Consenti l’accesso al microfono per registrare.',
  'chat.mic.notFound': 'Nessun microfono disponibile.',
  'chat.mic.busy': 'Il microfono è occupato da un’altra app.',
  'chat.mic.unsupported': 'Impossibile avviare la registrazione su questo browser.',
  'chat.mic.notSupported': 'La registrazione vocale non è supportata su questo browser.',
  'chat.voice.record': 'Tocca per registrare',
  'chat.voice.stop': 'Tocca per fermare',
  'chat.voice.cancel': 'Annulla registrazione',
  'chat.voice.pause': 'Metti in pausa',
  'chat.voice.resume': 'Riprendi',
  'chat.voice.elapsed': 'Registrazione: {time}',
  'search.placeholder': 'Cerca nei messaggi…',
  'search.error': 'Ricerca non riuscita. Prova a modificare il testo cercato.',
  'search.more': 'Mostra altri risultati',
  'search.unknownDate': 'Data non disponibile',
  'search.cancel': 'Annulla',
  'search.hint': 'Digita almeno un carattere per cercare tra i tuoi messaggi locali.',
  'search.noResults': 'Nessun risultato',
  'search.groupBadge': 'gruppo',
  'search.results': { one: '{count} risultato', other: '{count} risultati' },
  'search.conversations': { one: '{count} conversazione', other: '{count} conversazioni' },
  'search.count': '{results} in {conversations}',
  'search.noMatch': 'Nessun messaggio contiene «{query}».',
  'search.ownPrefix': 'Tu ·',
  // ── Chat: verbi condivisi ─────────────────────────────────────────────────
  'chat.action.cancel': 'Annulla',
  'chat.action.close': 'Chiudi',
  'chat.action.save': 'Salva',
  'chat.action.add': 'Aggiungi',
  'chat.action.remove': 'Rimuovi',
  'chat.action.edit': 'Modifica',
  'chat.action.confirm': 'Conferma',
  'chat.action.copy': 'Copia',
  'chat.action.copied': 'Copiato',

  // ── Chat: risoluzione di npub / NIP-05 ────────────────────────────────────
  'chat.resolve.notFound': 'Identità NIP-05 non trovata. Controlla l’identificativo.',
  'chat.resolve.notFoundRetry':
    'Identità NIP-05 non trovata. Controlla l’identificativo e riprova.',
  'chat.resolve.searchFailed':
    'Errore durante la ricerca. Controlla la connessione o l’identificativo.',
  'chat.resolve.searchFailedNip05':
    'Errore durante la ricerca NIP-05. Controlla la connessione.',
  'chat.resolve.notValid': 'npub, pubkey hex o NIP-05 (nome@dominio) non valido.',
  'chat.resolve.invalidEntry':
    'Inserisci un npub1…, una pubkey hex o un identificativo NIP-05 (es. nome@dominio.it).',
  'chat.resolve.invalidEntryRetry':
    'Inserisci un npub1…, una pubkey hex valida o un identificativo NIP-05 (es. nome@dominio.it).',
  'chat.resolve.self': 'Non puoi aggiungere te stesso.',
  'chat.resolve.alreadyAdded': 'Già aggiunto.',

  // ── Chat: dettagli di consegna ────────────────────────────────────────────
  'chat.delivery.title': 'Dettagli consegna',
  'chat.delivery.dmRelays': 'DM-relay del destinatario',
  'chat.delivery.noData': 'Nessun dato.',
  'chat.delivery.noneFound':
    'Nessuno trovato, {source}. Il messaggio è partito solo sui tuoi relay: se il destinatario ha un inbox, non lo riceverà lì.',
  'chat.delivery.published': 'Pubblicato su',
  'chat.delivery.accepted': {
    one: '- {accepted}/{total} accettato',
    other: '- {accepted}/{total} accettati',
  },
  'chat.delivery.noDataSent':
    'Nessun dato: il messaggio è stato inviato prima che l’app venisse aperta, oppure i relay non hanno ancora risposto.',
  'chat.delivery.receivedBy': 'Ricevuto da',
  'chat.delivery.copyNotBack': 'La copia per te non è ancora tornata indietro dai relay.',
  'chat.delivery.noDataLocal':
    'Nessun dato: il messaggio era già in archivio locale da una sessione precedente.',
  'chat.delivery.tracesInMemory':
    'Le tracce vivono solo in memoria e si azzerano ricaricando la pagina.',

  // ── Chat: rubrica ─────────────────────────────────────────────────────────
  'chat.contactsPanel.intro':
    'Salva un contatto con [[npub]], pubkey hex o [[NIP-05]]. La rubrica resta su questo dispositivo.',
  'chat.contactsPanel.placeholder': 'npub1… oppure nome@dominio.it',
  'chat.contactsPanel.empty': 'Nessun contatto salvato',
  'chat.contactsPanel.chat': 'Chat',

  // ── Chat: nuova conversazione ─────────────────────────────────────────────
  'chat.newChatModal.tabPrivate': 'Chat privata',
  'chat.newChatModal.tabGroup': 'Gruppo',
  'chat.newChatModal.intro':
    'Incolla l’[[npub]], la pubkey hex o l’identificativo [[NIP-05]] (es. [[m]]nome@dominio.it[[/m]]) del destinatario.',
  'chat.newChatModal.placeholder': 'npub1… oppure hex oppure nome@dominio.it',
  'chat.newChatModal.start': 'Inizia chat',
  'chat.newChatModal.inputLabel': 'Contatto: npub, hex o indirizzo NIP-05',
  'chat.qrScan.open': 'Scansiona un QR',
  'chat.qrScan.title': 'Scansiona un QR',
  'chat.qrScan.starting': 'Avvio della fotocamera…',
  'chat.qrScan.aim': 'Inquadra il QR del contatto nel riquadro',
  'chat.qrScan.notContact': 'Questo QR non è un contatto Nostr né un invito Flectos',
  'chat.qrScan.noQrInPhoto': 'Nessun QR leggibile in questa immagine',
  'chat.qrScan.denied': 'Accesso alla fotocamera negato. Puoi consentirlo dalle impostazioni del browser, oppure scegliere una foto del QR.',
  'chat.qrScan.noCamera': 'Nessuna fotocamera disponibile. Scegli una foto o uno screenshot del QR.',
  'chat.qrScan.cameraError': 'La fotocamera non si è avviata. Riprova o scegli una foto del QR.',
  'chat.qrScan.fromPhoto': 'Scegli una foto',
  'chat.qrScan.readingPhoto': 'Lettura della foto…',
  'chat.qrScan.privacy': 'Il QR viene letto sul tuo dispositivo: le immagini non vengono inviate a nessuno.',
  // ── Chat: modulo del gruppo (nuovo gruppo e info gruppo) ─────────────────
  'chat.groupForm.namePlaceholder': 'Nome del gruppo',
  'chat.groupForm.memberPlaceholder': 'npub1…, pubkey hex o nome@dominio.it',
  'chat.groupForm.addMember': 'Aggiungi membro',
  'chat.groupForm.removeMember': 'Rimuovi membro',
  'chat.groupForm.access': 'Accesso',
  'chat.groupForm.accessClosed': 'Chiuso',
  'chat.groupForm.accessOpen': 'Aperto',
  'chat.groupForm.resolving': 'Risoluzione NIP-05 in corso…',
  'chat.groupForm.addFailed': 'Aggiunta fallita',
  'chat.groupForm.creating': 'Creazione…',

  'chat.newGroup.title': 'Crea gruppo',
  'chat.newGroup.create': 'Crea',
  'chat.newGroup.createFailed': 'Creazione fallita',
  'chat.newGroup.type': 'Tipo',
  'chat.newGroup.sizeSmall': 'Piccolo (≤10)',
  'chat.newGroup.sizeLarge': 'Grande (>10)',
  'chat.groupForm.members': { one: 'Membro ({count})', other: 'Membri ({count})' },
  // ── Chat: info gruppo ─────────────────────────────────────────────────────
  'chat.groupInfo.title': 'Info gruppo',
  'chat.groupInfo.alreadyMember': 'Già membro del gruppo.',
  'chat.groupInfo.editMeta': 'Modifica nome e foto',
  'chat.groupInfo.copyInviteLink': 'Copia link invito',
  'chat.groupInfo.linkCopied': 'Link copiato!',
  'chat.groupInfo.leaveConfirm': 'Vuoi uscire dal gruppo?',
  'chat.groupInfo.leaveShort': 'Esci',
  'chat.groupInfo.leave': 'Esci dal gruppo',
  'chat.groupInfo.typeMultiRecipient': 'NIP-17 multi-recipient',
  'chat.group.key': 'Chiave simmetrica',
  'chat.groupInfo.pendingRequests': 'Richieste in attesa ({count})',
  'chat.groupInfo.disclosureOpen':
    'Gruppo aperto: chi entra riceve la chiave attuale e può leggere i messaggi già scritti, fino all’ultimo cambio di chiave.',
  'chat.groupInfo.disclosureClosed':
    'Chi entra riceve una chiave nuova: i messaggi scritti prima restano illeggibili per lui. Il cambio di chiave viene inviato a tutti i membri.',
  'chat.groupInfo.rotating': 'Rotazione chiave…',
  'chat.groupInfo.rotate': 'Ruota chiave',
  'chat.groupInfo.rotateHint': 'Genera una nuova chiave e la ridistribuisce ai membri',
  'chat.action.saving': 'Salvo…',
  // ── Chat: scheda profilo ──────────────────────────────────────────────────
  'chat.profileModal.title': 'Profilo',
  'chat.profileModal.you': '(tu)',
  'chat.profileModal.copyNpub': 'Copia npub',
  'chat.profileModal.changedExplain':
    'Può essere semplicemente che abbia aggiornato il profilo. Ma questi dati li può cambiare anche un relay: se hai dubbi, confronta il numero di sicurezza qui sotto prima di continuare.',
  'chat.profileModal.dismissChanged': 'Ho capito, non mostrarlo più',
  'chat.profileModal.safetyLabel': 'sicurezza',
  'chat.profileModal.safetyEmojis': 'Emoji di verifica sicurezza',
  'chat.profileModal.markVerified': 'Segna come verificato',
  'chat.profileModal.verifiedBadge': 'Contatto verificato',
  'chat.profileModal.verifyQr': 'Verifica con QR',
  'chat.profileModal.hideQr': 'Nascondi QR',
  'chat.profileModal.scanQr': 'Scansiona QR contatto',
  'chat.profileModal.qrHint': 'Fai scansionare questo QR al contatto, oppure scansiona il suo per verificarlo automaticamente.',
  'chat.profileModal.qrMatched': 'Identità verificata tramite codice QR.',
  'chat.profileModal.qrMismatch': 'Il codice QR non corrisponde a questo contatto. Non fidarti di questa chat finché non verifichi di persona.',
  'chat.profileModal.qrInvalid': 'Questo codice QR non è un codice di sicurezza Flectos né un’identità Nostr.',
  'chat.profileModal.copySafetyNumber': 'Copia il numero di sicurezza',
  'chat.profileModal.safetySelf':
    'Ogni conversazione ha un numero diverso: confrontalo con chi ti scrive, non con te stesso.',
  'chat.profileModal.safetyOther':
    'Leggetelo a voce o confrontatelo di persona: se combacia, state usando le chiavi giuste. Se no, uno dei due sta parlando con qualcun altro.',
  'chat.profileModal.openChat': 'Apri chat',
  'chat.profileModal.inContacts': 'In rubrica',

  // ── Chat: condivisione della posizione ────────────────────────────────────
  'chat.locationShare.title': 'Condividi posizione',
  'chat.locationShare.unsupported': 'Geolocalizzazione non disponibile su questo dispositivo.',
  'chat.locationShare.denied':
    'Permesso posizione negato. Consentilo dalle impostazioni del browser.',
  'chat.locationShare.failed': 'Impossibile ottenere la posizione. Riprova.',
  'chat.locationShare.locating': 'Ottengo la posizione…',
  'chat.locationShare.precision': 'Precisione',
  'chat.locationShare.sharedArea': 'Area condivisa: [[{radius}]]',
  'chat.locationShare.sharedAreaExact':
    'Area condivisa: [[{radius}]], la posizione precisa non viene inviata.',
  'chat.locationShare.labelOptional': 'Etichetta (opzionale)',
  'chat.locationShare.labelPlaceholder': 'Es. Casa, Bar Centrale…',
  'chat.locationShare.send': 'Invia posizione',
  // ── Chat: finestra del gruppo ─────────────────────────────────────────────
  'chat.you': 'Tu',
  'chat.quotedMessage': 'Messaggio citato',
  'chat.group.typeNip17': 'NIP-17',
  'chat.group.noKey': 'Nessuna group key disponibile',
  'chat.group.notFound': 'Gruppo non trovato',
  'chat.group.noMessages': 'Nessun messaggio nel gruppo.',
  'chat.group.writeFirst': 'Scrivi il primo!',
  'chat.group.encrypted': 'I messaggi del gruppo sono cifrati',
  'chat.group.removed':
    'Non fai più parte di questo gruppo. Puoi ancora leggere i messaggi.',
  // FL-03: stesso blocco dell'inglese. I messaggi arrivano lo stesso: il testo
  // non deve far credere che la chat sia rotta, sta chiedendo se dare autorità.
  'chat.group.unconfirmed.title': 'Gruppo non verificato',
  'chat.group.unconfirmed.body': "Ti ha aggiunto una persona che non è nei tuoi contatti. Prima di inviare messaggi o autorizzare modifiche ai membri, conferma il gruppo.",
  'chat.group.unconfirmed.confirm': 'Conferma gruppo',
  'chat.group.unconfirmed.reject': 'Esci dal gruppo',
  'chat.forward.failed': 'Inoltro fallito',
  'chat.error.relayFailed': 'Invio ai relay non riuscito, riprova',
  'chat.error.sendFailed': 'Invio fallito',
  'chat.group.error.signerTimestamp': 'Aggiornamento del gruppo non pubblicato: il signer ha modificato il timestamp richiesto. Per modificare questo gruppo usa un signer che lo rispetti.',
  'chat.error.mediaNotEncrypted': 'Media non cifrato',
  'chat.error.mediaSendFailed': 'Invio media fallito',
  'chat.groupInfo.approve': 'Approva',
  'chat.groupInfo.reject': 'Rifiuta',

  // ── Componenti ui/ condivisi ──────────────────────────────────────────────
  'ui.theme.toLight': 'Passa alla modalità chiara',
  'ui.theme.toDark': 'Passa alla modalità scura',
  'ui.theme.light': 'Modalità chiara',
  'ui.theme.dark': 'Modalità scura',
  'ui.modal.back': 'Indietro',
  'ui.modal.close': 'Chiudi',
  'ui.confirm.cancel': 'Annulla',
  'ui.confirm.deleteForEveryone.title': 'Eliminare il messaggio per tutti?',
  'ui.confirm.deleteForEveryone.body': 'Rimuove la copia locale e chiede agli altri partecipanti di eliminare la propria. La rimozione è best-effort e non garantita.',
  'ui.confirm.deleteForEveryone.action': 'Elimina per tutti',
  'ui.confirm.blockAndDelete.title': 'Bloccare ed eliminare la richiesta?',
  'ui.confirm.blockAndDelete.body': 'Blocca il mittente ed elimina questa conversazione dal dispositivo.',
  'ui.confirm.blockAndDelete.action': 'Blocca ed elimina',
  'ui.confirm.removeMember.title': 'Rimuovere il membro?',
  'ui.confirm.removeMember.body': 'Rimuovere «{name}» da questo gruppo?',
  'ui.confirm.removeMember.action': 'Rimuovi membro',
  'ui.confirm.disablePasskey.title': 'Disabilitare lo sblocco con passkey?',
  'ui.confirm.disablePasskey.body': 'Rimuove la passkey locale e richiede la cancellazione del backup cifrato sui relay. Assicurati di avere salvato la tua nsec.',
  'ui.confirm.disablePasskey.action': 'Disabilita',
  'ui.confirm.revokeShare.title': 'Revocare il link di condivisione?',
  'ui.confirm.revokeShare.body': 'Rimuovere il link pubblico per «{name}»? Chi ha già scaricato il file mantiene la propria copia.',
  'ui.confirm.revokeShare.action': 'Revoca',
  'ui.confirm.resetRelays.title': 'Ripristinare i relay predefiniti?',
  'ui.confirm.resetRelays.body': 'Sostituisce la lista attuale dei relay personalizzati con quelli predefiniti di Flectos.',
  'ui.confirm.resetRelays.action': 'Ripristina default',
  'ui.dismiss': 'Nascondi',
  'ui.avatar.openProfile': 'Apri il profilo di {name}',
  'ui.groupPicture.uploadFailed': 'Upload fallito',
  'ui.groupPicture.change': 'Cambia foto del gruppo',
  'ui.groupPicture.remove': 'Rimuovi',
  'ui.install.text': 'Installa l’app per un’esperienza migliore',
  'ui.install.button': 'Installa',
  'ui.install.iosHint': 'Tocca Condividi → Aggiungi alla schermata Home per installare Flectos e attivare le notifiche',
  'ui.install.iosTitle': 'Aggiungi Flectos alla Home per le notifiche su iPhone/iPad',
  'ui.install.iosShowSteps': '2 passi',
  'ui.install.iosHide': 'Chiudi',
  'ui.install.iosStep1': 'Tocca il pulsante Condividi nella barra di Safari.',
  'ui.install.iosStep2': 'Scegli «Aggiungi alla schermata Home», poi apri Flectos dall’icona.',
  'ui.notifications.text': 'Abilita le notifiche per ricevere avvisi sui nuovi messaggi.',
  'ui.notifications.enable': 'Abilita',
  'ui.notifications.later': 'Non ora',
  'ui.update.available': 'Nuova versione disponibile',
  'ui.update.later': 'Più tardi',
  'ui.update.reload': 'Ricarica',
  'ui.relay.aria': 'Stato relay',
  'ui.relay.count': '{connected}/{total} relay',
  'ui.relay.ariaCount': 'Stato relay: {connected} su {total} connessi',
  'group.role.admin': 'admin',
  'ui.relay.connected': 'Connesso',
  'ui.relay.connecting': 'Connessione…',
  'ui.relay.error': 'Errore',
  'ui.relay.configured': 'Relay configurati',
  'ui.relay.services': 'Servizi',
  'ui.relay.inbox': 'Flectos Inbox',
  'ui.relay.offline': 'Sei offline — impossibile inviare o ricevere messaggi',
  'ui.relay.allDown': 'Nessun relay connesso — riconnessione…',

  // ── Pannello di debug ─────────────────────────────────────────────────────
  'debug.title': '🐞 Debug ricezione (BUG-20)',
  'debug.clear': 'Pulisci',
  'debug.live': 'Live',
  'debug.stored': 'Storici',
  'debug.yes': 'SÌ',
  'debug.no': 'NO',
  'debug.authMethod': 'metodo: {name}',
  'debug.method.privkey': 'Chiave importata',
  'debug.method.worker': 'Worker (chiave locale)',
  'debug.method.nip07': 'Estensione NIP-07',
  'debug.method.nip46': 'Signer remoto NIP-46',
  'debug.method.none': 'Nessuno',
  'debug.authNone':
    'Nessun metodo AUTH attivo: i relay che richiedono NIP-42 (damus, snort) non consegneranno i messaggi.',
  'debug.noSubscription': 'Subscription non ancora avviata.',
  'debug.tag.ok': 'OK',
  'debug.tag.failed': 'FALLITA',
  'debug.tag.requested': 'in corso',
  'debug.tag.none': 'no AUTH',
  'debug.noEvents':
    'Nessun evento kind:1059 ricevuto. Invia un messaggio dall’altro dispositivo e osserva se compare qui con fase «live».',
  'debug.received': 'ricevuto {time} · created_at {mins} min fa · via {relay}',
  'debug.log': 'Log',

  // ── Donazioni ─────────────────────────────────────────────────────────────
  'donate.title': 'Sostieni Flectos',
  'donate.intro':
    'Flectos è gratuito, senza pubblicità e senza raccolta dati. Se vuoi sostenere lo sviluppo puoi inviare dei sats via Lightning: nessun intermediario, arrivano direttamente al progetto.',
  'donate.changeAmount': 'Cambia importo',
  'donate.qrInvoice': 'QR dell’invoice da {amount} sats',
  'donate.copied': 'Copiato!',
  'donate.copy': 'Copia',
  'donate.openWallet': 'Apri nel wallet',
  'donate.afterPayment':
    'Dopo il pagamento puoi chiudere questa finestra. La richiesta scade entro un’ora: se scade, rigenerala.',
  'donate.customPlaceholder': 'Altro importo',
  'donate.customAria': 'Importo personalizzato in sats',
  'donate.range': 'Importo tra {min} e {max} sats.',
  'donate.generating': 'Genero la richiesta…',
  'donate.donateAmount': 'Dona {amount} sats',
  'donate.donate': 'Dona',
  'donate.defaultLabel': 'Sostieni',
  'donate.hideAddress': 'Nascondi indirizzo',
  'donate.preferAddress': 'Preferisci l’indirizzo Lightning?',
  'donate.qrAddress': 'QR dell’indirizzo Lightning {address}',
  'donate.onNostr': 'Sei su Nostr?',
  'donate.zap': 'Zappa il profilo di Flectos dal tuo client preferito.',
  'donate.openClient': 'Apri in un client Nostr',
  'donate.copyNpub': 'Copia npub ({short})',
  'donate.errorUnavailable': 'Servizio momentaneamente non disponibile.',
  'donate.errorGenerate': 'Impossibile generare la richiesta.',

  // ── Upgrade: pezzi condivisi dalle tre modali ─────────────────────────────
  'upgrade.done': 'Fatto',
  'upgrade.invoiceCopied': 'Invoice copiata',
  'upgrade.invoiceShort': '{short}… (copia)',
  'upgrade.openWalletAria': 'Apri nel wallet Lightning',
  'upgrade.qrAlt': 'QR invoice Lightning',
  'upgrade.waiting': 'In attesa del pagamento…',
  'upgrade.invoiceExpired': 'Questa prenotazione è scaduta. Chiudi e riapri la finestra per verificarne lo stato.',
  'upgrade.waitingShort': 'Attendere…',
  'upgrade.errStub': 'Lightning non configurato su questo ambiente (risposta stub).',
  'upgrade.errStubLong':
    'Lightning non configurato su questo ambiente (risposta stub): imposta PHOENIXD_URL e PHOENIXD_PASSWORD sulla preview e ridispiega.',
  'upgrade.errPayment': 'Pagamento non disponibile al momento. Riprova tra poco.',
  'upgrade.errGeneric': 'Operazione non riuscita. Riprova tra poco.',

  // ── Upgrade: chiamate ─────────────────────────────────────────────────────
  'upgrade.calls.title': 'Attiva le chiamate',
  'upgrade.calls.activated': 'Chiamate attive!',
  'upgrade.calls.activatedBody':
    'Ora puoi anche instradare le chiamate via relay e non rivelare il tuo indirizzo IP.',
  'upgrade.calls.payInvoice':
    'Paga questa invoice Lightning{amount} per attivare le chiamate.',
  'upgrade.calls.loadErr': 'Attivazione non disponibile al momento.',
  'upgrade.calls.pitch':
    'Le chiamate 1:1 sono [[cifrate end-to-end]] e non passano da nessun server. Con il piano attivo sblocchi il [[relay Flectos]]: le chiamate si agganciano anche dietro le reti più chiuse, e puoi nascondere il tuo indirizzo IP al contatto. Paghi in Lightning, senza account.',
  'upgrade.calls.noPlan':
    'Senza piano le chiamate funzionano lo stesso nella maggior parte dei casi, ma non quando la rete di uno dei due è troppo restrittiva. Se hai un tuo server TURN puoi usarlo gratis: si imposta qui sotto.',
  'upgrade.calls.perDay': '{price} sat/giorno',
  'upgrade.period.1d': '1 giorno',
  'upgrade.period.1w': '1 settimana',
  'upgrade.period.1m': '1 mese',
  'upgrade.period.1y': '1 anno',

  // ── Upgrade: inbox relay ──────────────────────────────────────────────────
  'upgrade.inbox.title': 'Attiva l’inbox relay',
  'upgrade.inbox.activated': 'Inbox attiva!',
  'upgrade.inbox.activatedBody':
    'I tuoi messaggi verranno conservati con retention garantita.',
  'upgrade.inbox.payInvoice': 'Paga questa invoice Lightning{amount} per attivare l’inbox.',
  'upgrade.inbox.loadErr': 'Attivazione inbox non disponibile al momento.',
  'upgrade.inbox.pitch':
    'Un relay personale con [[retention garantita]]: i tuoi messaggi restano disponibili anche se gli altri relay li scartano. Paghi in Lightning, senza account.',
  'upgrade.inbox.tier.plus': 'Plus',
  'upgrade.inbox.tier.base': 'Base',
  'upgrade.inbox.tier.yearly': 'annuale',
  'upgrade.inbox.tier.monthly': 'mensile',
  'upgrade.inbox.retention.year': 'Retention: fino a 1 anno',
  'upgrade.inbox.retention.days': {
    one: 'Retention: {count} giorno',
    other: 'Retention: {count} giorni',
  },

  // ── Upgrade: spazio Blossom ───────────────────────────────────────────────
  'upgrade.space.title': 'Aumenta lo spazio',
  'upgrade.space.activated': 'Spazio attivato!',
  'upgrade.space.activatedBody': 'Ora hai {label} di spazio cifrato.',
  'upgrade.space.payInvoice': 'Paga questa invoice Lightning{amount} per attivare {label}.',
  'upgrade.space.loadErr': 'Acquisto spazio non disponibile al momento.',
  'upgrade.space.pitch':
    'Spazio cifrato per i tuoi blob (allegati e backup). Paghi in Lightning, senza account.',
  'upgrade.space.trialName': 'Prova',
  'upgrade.space.trial': 'Prova · {mb} MB',
  'upgrade.space.trialPrice': '{price} / mese',
  'upgrade.space.trialBody': 'Per provare gli allegati, 1 mese. Oppure scegli i GB sotto.',
  'upgrade.space.yearly': 'Annuale',
  'upgrade.space.yearlyBonus': '· 2 mesi gratis',
  'upgrade.space.monthly': 'Mensile',
  'upgrade.space.howMuch': 'Quanto spazio?',
  'upgrade.space.custom': 'Personalizzato',
  'upgrade.space.perYear': '/ anno',
  'upgrade.space.perMonth': '/ mese',
  'upgrade.space.approxPerMonth': '≈ {price} / mese',
  'upgrade.space.invalidGb': 'Inserisci un numero di GB tra 1 e {max}.',
  'upgrade.space.buy': 'Acquista {gb} GB',

  // ── Chiamate: pulsanti, cronologia, squillo, schermata ────────────────────
  'calls.buttons.blocked': 'Contatto bloccato',
  'calls.buttons.alreadyInCall': 'Una chiamata è già in corso',
  'calls.buttons.voice': 'Chiamata vocale',
  'calls.kind.call': 'Chiamata',
  'calls.kind.video': 'Videochiamata',
  'calls.incoming.video': 'Videochiamata in arrivo',
  'calls.incoming.voice': 'Chiamata in arrivo',
  'calls.incoming.accept': 'Rispondi',
  'calls.incoming.reject': 'Rifiuta',
  'calls.relayBlocked.titleOut': 'La chiamata non è partita',
  'calls.relayBlocked.titleIn': 'Non hai ancora risposto',
  'calls.relayBlocked.bodyOut':
    'Il server che nasconde il tuo indirizzo IP non risponde. Hai scelto di non mostrarlo mai, quindi la chiamata è stata fermata.',
  'calls.relayBlocked.bodyIn':
    'Il server che nasconde il tuo indirizzo IP non risponde. Hai scelto di non mostrarlo mai, quindi la risposta è stata fermata. La chiamata sta ancora squillando.',
  'calls.relayBlocked.cancel': 'Annulla',
  'calls.relayBlocked.proceedOut': 'Chiama lo stesso',
  'calls.relayBlocked.proceedIn': 'Rispondi lo stesso',
  'calls.relayBlocked.noteOut':
    "Se chiami lo stesso, l’altra persona potrà vedere il tuo indirizzo IP, che indica più o meno dove ti trovi.",
  'calls.relayBlocked.noteIn':
    "Se rispondi lo stesso, l’altra persona potrà vedere il tuo indirizzo IP, che indica più o meno dove ti trovi.",
  'calls.incoming.relayNote':
    'Rispondendo, la chiamata passa dal relay: il tuo indirizzo di rete non viene rivelato al contatto.',
  'calls.incoming.directNote':
    'Rispondendo, il tuo indirizzo di rete diventa visibile al contatto, compreso quello della tua rete locale. Lasciando squillare, no.',
  'calls.history.answeredOut': '{kind} in uscita · {duration}',
  'calls.history.answeredIn': '{kind} in entrata · {duration}',
  'calls.history.missedIn': '{kind} persa',
  'calls.history.missedOut': '{kind} senza risposta',
  'calls.history.declinedIn': '{kind} rifiutata',
  'calls.history.declinedOut': '{kind} rifiutata dal destinatario',
  'calls.history.cancelled': '{kind} annullata',
  'calls.history.failed': '{kind} non riuscita',
  'calls.history.relayUnknown': 'Instradata via TURN',
  'calls.history.relayExposed':
    'Instradata via TURN, ma il tuo indirizzo era già stato condiviso con il contatto',
  'calls.history.relayHidden':
    'Instradata via TURN: il tuo indirizzo non è mai stato rivelato al contatto',
  'calls.overlay.ringing': 'Sta squillando…',
  'calls.overlay.connecting': 'Connessione…',
  'calls.overlay.peerCameraOn': '{name} ha attivato la fotocamera',
  'calls.overlay.audioDevice': 'Dispositivo audio',
  'calls.overlay.chooseAudio': 'Scegli il dispositivo audio',
  'calls.overlay.outputN': 'Uscita {n}',
  'calls.overlay.routeRelayHidden': 'Instradata via relay, indirizzo di rete non rivelato',
  'calls.overlay.routeRelayExposed':
    'Instradata via relay, il tuo indirizzo era però già stato condiviso',
  'calls.overlay.routeDirect':
    'Connessione diretta, il tuo indirizzo di rete è visibile al contatto',
  'calls.overlay.micOn': 'Riattiva microfono',
  'calls.overlay.micOff': 'Silenzia microfono',
  'calls.overlay.cameraOn': 'Spegni fotocamera',
  'calls.overlay.cameraOff': 'Attiva fotocamera',
  'calls.overlay.hangup': 'Termina chiamata',
  'calls.overlay.switchCamera': 'Cambia fotocamera',
  'calls.overlay.minimize': 'Riduci a icona',
  'calls.overlay.expand': 'Torna alla chiamata',
  'calls.history.callBack': 'Richiama',
  'calls.tab.filterAll': 'Tutte',
  'calls.tab.filterMissed': 'Perse',
  'calls.tab.newCall': 'Nuova chiamata',
  'calls.tab.emptyTitle': 'Nessuna chiamata',
  'calls.tab.emptyBody': 'Le chiamate vocali e video con i tuoi contatti appariranno qui.',
  'calls.tab.emptyMissed': 'Nessuna chiamata persa',
  'calls.tab.searchPlaceholder': 'Cerca chiamate…',
  'calls.tab.disabledNotice': 'Le chiamate sono disattivate nelle impostazioni.',
  'calls.tab.openSettings': 'Apri impostazioni',
  'calls.tab.openChat': 'Apri chat con {name}',
  'calls.tab.callVoice': 'Chiama {name}',
  'calls.tab.callVideo': 'Videochiama {name}',
  'calls.newModal.title': 'Nuova chiamata',
  'calls.newModal.searchPlaceholder': 'Cerca contatto o incolla npub…',
  'calls.newModal.empty': 'Nessun contatto trovato. Aggiungi contatti dalla Rubrica o incolla una npub.',
  'calls.newModal.directCall': 'Chiama questo contatto',
  // ── Drive cifrato ─────────────────────────────────────────────────────────
  // Testo originale della pagina, non una ritraduzione dall'inglese.
  'drive.title': 'File',
  'drive.backToChats': 'Torna alle chat',
  'drive.newFolder': 'Nuova cartella',
  'drive.uploading': 'Carico…',
  'drive.uploadFiles': 'Carica file',

  'drive.home': 'Home',
  'drive.searchResults': 'Risultati per «{query}»',
  'drive.sortBy': 'Ordina per',
  'drive.sort.name': 'Nome',
  'drive.sort.date': 'Data',
  'drive.sort.size': 'Dimensione',
  'drive.sortDirection': 'Direzione ordinamento',
  'drive.viewList': 'Vista elenco',
  'drive.viewGrid': 'Vista griglia',
  'drive.searchFiles': 'Cerca file',

  'drive.selected': { one: '{count} selezionato', other: '{count} selezionati' },
  'drive.move': 'Sposta',
  'drive.download': 'Scarica',
  'drive.delete': 'Elimina',
  'drive.clearSelection': 'Annulla selezione',

  'drive.uploadingNamed': 'Carico «{name}»',
  'drive.uploadingNamedProgress': 'Carico «{name}» ({index}/{count})',
  'drive.downloadingNamed': 'Scarico «{name}»',

  'drive.unavailable': 'Drive non disponibile',
  'drive.unavailableHint':
    'Serve un login con nsec (chiave locale) per cifrare e sincronizzare i file.',
  'drive.indexNotLoaded': 'Indice del Drive non caricato',
  'drive.errorUnreachable': 'Il manifest cifrato non è raggiungibile sul server in questo momento.',
  'drive.errorNotReadable':
    'Il manifest cifrato non è leggibile con l’accesso attuale (spesso: hai cambiato metodo di login). Ho già tentato il recupero automatico (rollback al manifest precedente + vecchie chiavi/escrow) senza riuscirci.',
  'drive.readOnly':
    'Per sicurezza il Drive è in [[sola lettura]]: non carico né modifico nulla, così i tuoi file esistenti non rischiano di essere sovrascritti.',
  'drive.wait': 'Attendere…',
  'drive.retryRecovery': 'Riprova recupero',
  'drive.retry': 'Riprova',
  'drive.resetDrive': 'Ripristina Drive (riparti da zero)',
  'drive.loginMethodHint':
    'Suggerimento: per un account, usa [[sempre lo stesso metodo di login]]. Cambiando accesso, i dati cifrati con quello precedente possono diventare illeggibili.',
  'drive.folderEmpty': 'Cartella vuota',
  'drive.dropHint':
    'Trascina qui i file o usa «Carica file». Sono cifrati sul tuo dispositivo.',

  'drive.notEncrypted': 'non cifrato',
  'drive.expiring': 'In scadenza',
  'drive.expiresIn': {
    one: 'Scade tra {count} giorno',
    other: 'Scade tra {count} giorni',
  },
  'drive.retentionDays': {
    one: 'Eliminato dopo {count} giorno',
    other: 'Eliminati dopo {count} giorni',
  },
  'drive.noExpiry': 'Nessuna scadenza',

  'drive.renameFolder': 'Rinomina cartella',
  'drive.deleteFolder': 'Elimina cartella',
  'drive.select': 'Seleziona',
  'drive.deselect': 'Deseleziona',
  'drive.preview': 'Anteprima',
  'drive.share': 'Condividi',
  'drive.keepInDrive': 'Conserva nel Drive',
  'drive.keepInDriveHint': 'Conserva nel Drive (non scadrà)',
  'drive.rename': 'Rinomina',
  'drive.actions': 'Azioni',
  'drive.upgradeStorage': 'Aumenta lo spazio',
  'drive.activeShares': 'Condivisioni ({count})',
  'drive.sharesTitle': 'Condivisioni attive',

  'drive.shareTitle': 'Condividi «{name}»',
  'drive.sentTo': 'Inviato a [[{name}]] come messaggio cifrato.',
  'drive.done': 'Fatto',
  'drive.sendToContact': 'Invia a un contatto',
  'drive.noContacts': 'Nessun contatto salvato.',
  'drive.recipientPlaceholder': 'npub1… o nome@dominio',
  'drive.send': 'Invia',
  'drive.orPublicLink': 'Oppure link pubblico',
  'drive.copied': 'Copiato',
  'drive.copy': 'Copia',
  'drive.createPublicLink': 'Crea link pubblico',
  'drive.publicLinkHint':
    'Chiunque abbia il link può scaricare. La chiave è nel link (dopo #), mai al server. Revocabile da «Condivisioni».',

  'drive.noActiveShares': 'Nessuna condivisione attiva.',
  'drive.createdOn': 'Creata il {date}',
  'drive.revoke': 'Revoca',
  'drive.revokeHint':
    'La revoca elimina il link (blocca nuove aperture). Chi ha già scaricato il file conserva la sua copia.',

  'drive.moveTitle': {
    one: 'Sposta {count} file in…',
    other: 'Sposta {count} file in…',
  },
  'drive.undoDeleted': { one: '{count} file eliminato', other: '{count} file eliminati' },
  'drive.undo': 'Annulla',

  'drive.confirmDeleteFiles': {
    one: 'Eliminare {count} file?',
    other: 'Eliminare {count} file?',
  },
  'drive.confirmDeleteFile': 'Eliminare «{name}»?',
  'drive.confirmDeleteFolder': 'Eliminare la cartella «{name}» e tutto il suo contenuto?',
  'drive.promptNewName': 'Nuovo nome',
  'drive.promptNewFolderName': 'Nuovo nome cartella',
  'drive.promptFolderName': 'Nome della cartella',
  'drive.resetConfirm':
    'Ripristinare il Drive? L’indice attuale (non leggibile con questo accesso) verrà sostituito da un Drive vuoto. I file caricati a mano non saranno più elencati, ma la cartella «allegati» si ricostruisce da sola dalle chat. Procedere?',

  'drive.kept': '«{name}» conservato nel Drive: non scadrà più.',
  'drive.uploaded': { one: '{count} caricato', other: '{count} caricati' },
  'drive.tooLarge': {
    one: '{count} troppo grande (max {max} GB)',
    other: '{count} troppo grandi (max {max} GB)',
  },
  'drive.failedUploads': { one: '{count} fallito', other: '{count} falliti' },
  'drive.quotaFull': 'spazio esaurito',
  'drive.uploadWaiting': 'in attesa: il server chiede di riprovare fra {sec}s',
  'drive.uploadResumable': 'il prossimo tentativo riprende da dove era, senza ricaricare i pezzi già inviati',
  'drive.recoverNoKey':
    'Nessuna chiave da recuperare su questo dispositivo: il Drive è stato cifrato con un altro accesso i cui dati locali non sono più presenti.',
  'drive.recoverFailed': 'Recupero non riuscito. Riprova.',
  'drive.resetFailed': 'Ripristino non riuscito. Riprova.',
  'drive.previewFailed': 'Anteprima di «{name}» non riuscita.',
  'drive.linkFailed': 'Creazione del link per «{name}» non riuscita.',
  'drive.sendFailed': 'Invio a {name} non riuscito.',
  'drive.nip05NotFound': 'NIP-05 non trovato o non raggiungibile.',
  'drive.invalidRecipient': 'Destinatario non valido: usa npub o nome@dominio (NIP-05).',
  'drive.tooLargeForBrowser':
    '«{name}» ({size} GB) è troppo grande per il download su questo browser. Usa Chrome/Edge desktop (scarica in streaming su disco).',
  'drive.downloadFailed': 'Download di «{name}» fallito.',

  // ── Admin: audit dei promemoria NIP-05 ────────────────────────────────────
  'admin.title': 'Audit reminder NIP-05',
  'admin.signInHint': 'Accedi con l’account di servizio (admin) per vedere gli avvisi inviati.',
  'admin.signIn': 'Accedi',
  'admin.subtitle': 'Promemoria di scadenza del servizio. Non visibili nella mailbox (nessuna self-copy).',
  'admin.forbiddenTitle': 'Accesso negato.',
  'admin.forbiddenBody':
    'Questa pubkey non è tra gli admin del servizio (ADMIN_PUBKEYS). Accedi con l’account autorizzato.',

  'admin.stat.sentTotal': 'Inviati (totale)',
  'admin.stat.last30': 'Ultimi 30 giorni',
  'admin.stat.late': 'In ritardo',
  'admin.stat.failed': 'Falliti',

  'admin.pending.title': 'In ritardo / non ancora consegnati ({count})',
  'admin.pending.hint':
    'Nomi in scadenza il cui avviso dovuto non risulta consegnato. Se una voce resta qui oltre un’ora, il cron non riesce a raggiungere il destinatario (nessun relay OK).',
  'admin.pending.stageNotice': 'avviso {stage}',
  'admin.pending.expires': 'scade {date}',
  'admin.pending.attempts': {
    one: '{count} tentativo fallito',
    other: '{count} tentativi falliti',
  },

  'admin.filter.placeholder': 'Filtra per nome',
  'admin.filter.action': 'Filtra',
  'admin.filter.export': 'Esporta in CSV le righe caricate',

  'admin.empty.filtered': 'Nessun reminder registrato per «{name}@{domain}».',
  'admin.empty.none': 'Nessun reminder inviato finora.',

  'admin.table.owner': 'Nome / titolare',
  'admin.table.outcome': 'Esito',
  'admin.table.threshold': 'Soglia',
  'admin.table.updated': 'Aggiornato',
  'admin.table.relay': 'Relay',
  'admin.outcome.sent': 'inviato',
  'admin.outcome.failed': 'fallito',

  'admin.loadFailed': 'Caricamento non riuscito.',
  'admin.copyNpub': 'Copia npub',
  'admin.copied': 'copiato',
  'admin.stage.days': { one: '{count} giorno', other: '{count} giorni' },
  'admin.loadMore': 'Carica altri',
  'admin.endOfList': 'Fine dell’elenco.',
  'admin.backToApp': 'Torna all’app',

  // ── Messaggi d'errore dell'API ────────────────────────────────────────────
  // La chiave è il CODICE STABILE che l'API restituisce in `error` (vedi
  // `functions/lib/codici.ts`): server e client restano allineati perché la
  // chiave e il codice sono la stessa stringa, e non esiste un secondo elenco
  // di frasi da tenere sincronizzato.
  //
  // Il valore che l'API manda in `dettaglio` finisce nel segnaposto indicato:
  // `{kind}`, `{verb}`, `{stato}`, `{min}`, `{max}`, `{conferma}`.
  'api.REQUEST_BODY_INVALID': 'Body JSON non valido.',
  'api.REQUEST_NAME_REQUIRED': 'Campo "name" obbligatorio.',
  'api.REQUEST_NAME_AND_PUBKEY_REQUIRED': 'Campi "name" e "pubkey_hex" obbligatori.',
  'api.REQUEST_ENDPOINT_REQUIRED': 'Campo "endpoint" obbligatorio.',
  'api.AUTH_REPLAY': 'Evento di auth già utilizzato.',
  'api.AUTH_MISSING_HEADER': 'Header Authorization NIP-98 mancante.',
  'api.AUTH_MALFORMED': 'Authorization deve essere nel formato "Nostr <base64>".',
  'api.AUTH_EVENT_UNDECODABLE': 'Evento NIP-98 non decodificabile (base64/JSON).',
  'api.AUTH_BAD_KIND': 'Kind atteso {kind} (NIP-98).',
  'api.AUTH_BAD_SIGNATURE': 'Firma dell’evento NIP-98 non valida.',
  'api.AUTH_STALE': 'Evento di auth scaduto o non ancora valido (timestamp).',
  'api.AUTH_URL_MISMATCH': 'Il tag "u" non corrisponde all’endpoint.',
  'api.AUTH_METHOD_MISMATCH': 'Il tag "method" non corrisponde.',
  'api.AUTH_PAYLOAD_MISMATCH': 'Il tag "payload" non corrisponde all’hash del body.',
  'api.AUTH_PUBKEY_MISMATCH': 'La firma non corrisponde alla pubkey indicata.',
  'api.ACCOUNT_CONFIRM_REQUIRED': 'Per procedere il body deve contenere {"conferma":"{conferma}"}.',
  'api.ACCOUNT_CONFIRM_WARNING': 'L’operazione è irreversibile: i nomi NIP-05 vengono revocati e gli abbonamenti attivi rimossi senza rimborso. I messaggi non sono coinvolti, non sono mai stati sui nostri server.',
  'api.ACCOUNT_EXPORT_RATE_LIMITED': 'Troppe richieste di export, riprova più tardi.',
  'api.ACCOUNT_NOTE_NIP05_REVOKED': 'I nomi NIP-05 sono stati REVOCATI, non cancellati: un nome è un identificatore pubblico e renderlo subito ri-registrabile farebbe finire a un estraneo chi ti scriveva a quell’indirizzo.',
  'api.ACCOUNT_NOTE_BLOBS_SHARED': 'I blob condivisi con altri proprietari restano su disco per loro: è sparita la tua proprietà.',
  'api.ACCOUNT_NOTE_INBOX_EXPIRY': 'Se usavi l’inbox relay, i gift wrap ancora in attesa lì scadono da soli entro 90 giorni.',
  'api.ACCOUNT_EXPORT_NOTE_MESSAGES': 'I messaggi non sono qui perché non sono mai stati qui: il server non li riceve in chiaro e non ha modo di decifrarli.',
  'api.ACCOUNT_EXPORT_NOTE_BLOBS': 'Il contenuto dei blob non è incluso: è ciphertext, e si scarica da /blossom/<sha256> con la chiave che hai solo tu.',
  'api.ACCOUNT_EXPORT_NOTE_PUSH': 'Le chiavi p256dh/auth delle notifiche push sono omesse: sono segreti del tuo browser, non dati che ti riguardano.',
  'api.ACCOUNT_EXPORT_NOTE_INBOX': 'I gift wrap eventualmente in attesa nel tuo inbox relay stanno in un servizio separato e scadono da soli.',
  'api.NIP05_NAME_NOT_FOUND': 'Nome non trovato.',
  'api.NIP05_NAME_TAKEN': 'Questo nome è già registrato o prenotato.',
  'api.NIP05_TIER_INVALID': 'Tier non valido (atteso 1y | 5y | lifetime).',
  'api.NIP05_PUBKEY_INVALID': 'pubkey_hex deve essere hex lowercase di 64 caratteri.',
  'api.NIP05_RENEW_NOT_OWNER': 'Solo il titolare può rinnovare questo nome.',
  'api.NIP05_REVOKE_NOT_OWNER': 'Solo il titolare può revocare questo nome.',
  'api.NIP05_RESTORE_NOT_OWNER': 'Solo il titolare può ripristinare questo nome.',
  'api.NIP05_ADMIN_ONLY': 'Solo un admin può leggere il log dei reminder.',
  'api.NIP05_NOT_RENEWABLE_LIFETIME': 'Un nome a vita non si rinnova.',
  'api.NIP05_STATUS_NOT_RENEWABLE': 'Stato "{stato}" non rinnovabile.',
  'api.NIP05_NOT_REVOKED': 'Il nome non è revocato: niente da ripristinare.',
  'api.NIP05_RECLAIM_EXPIRED': 'Finestra di ripristino scaduta: ri-registra il nome.',
  'api.NIP05_RESERVE_RATE_LIMITED': 'Troppe prenotazioni, riprova più tardi.',
  'api.NIP05_TOO_MANY_PENDING': 'Hai troppe prenotazioni in attesa di pagamento: completane una o aspetta che scadano.',
  'api.NIP05_NAME_EMPTY': 'Il nome non può essere vuoto.',
  'api.NIP05_NAME_TOO_SHORT': 'Il nome deve avere almeno {min} caratteri.',
  'api.NIP05_NAME_TOO_LONG': 'Il nome può avere al massimo {max} caratteri.',
  'api.NIP05_NAME_CHARSET': 'Ammessi solo lettere minuscole, cifre, trattino e underscore.',
  'api.NIP05_NAME_RESERVED': 'Questo nome è riservato e non può essere registrato.',
  'api.ENTITLEMENT_SERVICE_INVALID': 'Service non valido (atteso blossom | inbox | push).',
  'api.ENTITLEMENT_TIER_INVALID': 'Tier non valido per questo servizio.',
  'api.ENTITLEMENT_NOT_FOUND': 'Nessun entitlement da rinnovare: usa /reserve.',
  'api.ENTITLEMENT_NOT_RENEWABLE_FREE': 'Un tier gratuito non si rinnova a pagamento.',
  'api.ENTITLEMENT_STATUS_NOT_RENEWABLE': 'Stato "{stato}" non rinnovabile.',
  'api.ENTITLEMENT_ALREADY_ACTIVE': 'Servizio già attivo: usa /api/entitlement/renew.',
  'api.ENTITLEMENT_RESERVE_RATE_LIMITED': 'Troppe prenotazioni, riprova più tardi.',
  'api.PAY_UNAVAILABLE': 'Pagamento momentaneamente non disponibile, riprova tra poco.',
  'api.PAY_TIER_NOT_PURCHASABLE': 'Tier non acquistabile.',
  'api.INVOICE_CREATION_PAUSED': 'Le nuove fatture sono temporaneamente sospese per manutenzione. Riprova tra poco.',
  'api.TURN_CREDENTIALS_RATE_LIMITED': 'Troppe richieste di credenziali, riprova più tardi.',
  'api.ACCOUNT_DELETE_RATE_LIMITED': 'Troppe richieste di cancellazione. Riprova fra un’ora.',
  'api.PUSH_REGISTER_RATE_LIMITED': 'Le notifiche sono state attivate e disattivate troppe volte. Riprova fra un’ora.',
  'api.BLOSSOM_UPLOAD_RATE_LIMITED': 'Troppi upload, riprova più tardi.',
  'api.BLOSSOM_FREE_TIER_FULL': 'Spazio free esaurito: passa al trial.',
  'api.BLOSSOM_AUTH_MISSING_HEADER': 'Header Authorization Blossom mancante.',
  'api.BLOSSOM_AUTH_MALFORMED': 'Authorization deve essere nel formato "Nostr <base64>".',
  'api.BLOSSOM_AUTH_EVENT_UNDECODABLE': 'Evento Blossom non decodificabile (base64/JSON).',
  'api.BLOSSOM_AUTH_BAD_KIND': 'Kind atteso {kind} (Blossom).',
  'api.BLOSSOM_AUTH_BAD_SIGNATURE': 'Firma dell’evento Blossom non valida.',
  'api.BLOSSOM_AUTH_MISSING_EXPIRATION': 'Tag "expiration" mancante.',
  'api.BLOSSOM_AUTH_EXPIRED': 'Evento di auth scaduto (expiration).',
  'api.BLOSSOM_AUTH_EXPIRATION_TOO_FAR': 'Expiration troppo lontana nel futuro.',
  'api.BLOSSOM_AUTH_VERB_MISMATCH': 'Il tag "t" non è "{verb}".',
  'api.BLOSSOM_AUTH_BLOB_MISMATCH': 'Il tag "x" non corrisponde all’hash del blob.',
  'api.BLOSSOM_AUTH_SERVER_MISMATCH': 'Questo token è stato emesso per un altro server.',
  'api.PUSH_SUBSCRIPTION_INVALID': 'Subscription Web Push non valida.',
  'api.PUSH_FCM_NOT_CONFIGURED': 'Notifiche Google non disponibili su questo server.',
  'auth.identity.passkey.secretLabel': "Reinserisci la tua nsec per aggiungere una passkey",
  'auth.identity.passkey.secretHint': "Durante il normale utilizzo la chiave resta nel worker di firma. Per aggiungere una passkey serve la nsec che hai salvato creando questa identità.",
  'upgrade.resumePending': "Riprendi il piano precedente",
  'api.ENTITLEMENT_PENDING_TIER_CONFLICT': "Esiste già una fattura non pagata per un altro piano. Riprendi quel piano oppure attendi la scadenza della fattura prima di sceglierne uno diverso.",
  'settings.inbox.storage.full': "Inbox piena: i nuovi messaggi vengono rifiutati. Libera spazio nelle impostazioni; lo storico è conservato.",
  'nip05.policy.fallback': 'Policy nomi salvata {version}. Prezzi e disponibilità saranno confermati dal server quando richiedi una fattura.',
  'chat.history.today': 'Oggi',
  'chat.history.yesterday': 'Ieri',
  'chat.history.openReply': 'Apri messaggio citato',
  'chat.history.missing': 'Messaggio non più disponibile',
  'ui.loading': 'Caricamento…',
  'chat.history.retry': 'Impossibile caricare i messaggi. Riprova',
  'nip05.policy.refresh': 'Aggiorna policy nomi',
  'beta.badge': 'Beta · Android, Desktop e iOS',
  'beta.title': 'Scarica Flectos (Beta)',
  'invite.page.title': 'Ti hanno invitato su Flectos',
  'invite.page.subtitle': 'Messaggistica cifrata end-to-end su Nostr. Apri Flectos per iniziare subito a chattare.',
  'invite.page.openWeb': 'Apri su Flectos Web',
  'invite.page.downloadAndroid': 'Scarica l’app Android (Beta)',
  'invite.page.privacyNote': 'Nessun numero di telefono o email richiesti. Le tue chiavi restano sul tuo dispositivo.',
  'invite.page.invalidTitle': 'Link di invito non valido',
  'invite.page.invalidBody': 'Questo link non contiene una chiave pubblica Flectos valida.',
  'invite.page.goHome': 'Vai su Flectos',
  'beta.subtitle': 'Scegli come installare Flectos: APK Android firmato, repository F-Droid personale (FOSS), GitHub/Obtainium, app Desktop (Linux, Windows, macOS) oppure Web App su iPhone e iPad.',
  'beta.unavailable.title': 'Nessuna versione beta pubblicata',
  'beta.unavailable.body': 'Il canale di download beta Android non è ancora attivo. Riprova tra poco.',
  'beta.version': 'Ultima versione: {version}',
  'beta.published': 'Pubblicata il {date}',
  'beta.recommended': 'Consigliata',
  'beta.directPlay.title': 'directPlay (con notifiche Google)',
  'beta.directPlay.desc': 'Include le sveglie Google FCM oltre a UnifiedPush e connessione diretta, più gli aggiornamenti automatici in-app. La scelta migliore per la maggior parte dei telefoni Android.',
  'beta.directFoss.title': 'directFoss (senza Google)',
  'beta.directFoss.desc': 'Zero codice Google. Usa UnifiedPush o connessione diretta, con aggiornamenti automatici in-app. Ideale per GrapheneOS, LineageOS o telefoni senza servizi Google.',
  'beta.downloadApk': 'Scarica APK ({size})',
  'beta.shaCopied': 'SHA-256 copiato',
  'beta.steps.title': 'Come installare',
  'beta.steps.one': 'Scarica l’APK adatto al tuo telefono qui sopra.',
  'beta.steps.two': 'Apri il file scaricato e consenti l’installazione dal browser quando Android te lo chiede.',
  'beta.steps.three': 'Fatto: dalla versione successiva Flectos ti avvisa direttamente in-app e verifica lo SHA-256 prima di aggiornare.',
  'beta.requirements': 'Richiede Android 8.0+ (64 bit arm64-v8a). Entrambe le varianti usano la stessa firma e lo stesso ID app.',
  'beta.github.badge': 'GitHub · Obtainium',
  'beta.github.title': 'Scarica da GitHub o aggiorna con Obtainium',
  'beta.github.desc': 'Preferisci scaricare da GitHub o gestire gli aggiornamenti con Obtainium? Tutte le release Android (con SHA256SUMS e firma Sigstore) sono pubblicate sul repository ufficiale.',
  'beta.github.openReleases': 'Apri GitHub Releases',
  'beta.github.openRepo': 'Codice sorgente (GitHub)',
  'beta.github.obtainiumUrlLabel': 'URL repository per Obtainium',
  'beta.github.stepOne': 'Installa e apri Obtainium, poi tocca «Aggiungi app».',
  'beta.github.stepTwo': 'Incolla l’URL https://github.com/mimmosowlo/flectos-android.',
  'beta.github.stepThree': 'Tocca «Aggiungi»: Obtainium scarica l’ultima release Android e controlla automaticamente gli aggiornamenti.',
  'beta.ios.title': 'Su iPhone o iPad?',
  'beta.ios.body': 'Su iPhone e iPad Flectos funziona come Web App installabile (PWA) tramite Safari, con notifiche push e aggiornamenti istantanei senza App Store:',
  'beta.ios.step1': 'Apri flectos.com in Safari dal tuo iPhone o iPad.',
  'beta.ios.step2': 'Tocca il pulsante Condividi (quadrato con freccia verso l’alto).',
  'beta.ios.step3': 'Scegli «Aggiungi alla schermata Home», conferma e avvia Flectos dalla nuova icona per abilitare le notifiche.',
  'beta.ios.openWeb': 'Apri Flectos Web App',
  'beta.fdroid.badge': 'F-Droid · Repository personale',
  'beta.fdroid.title': 'Installa tramite F-Droid',
  'beta.fdroid.desc': 'Preferisci gestire gli aggiornamenti con F-Droid, Droid-ify o Neo Store? Aggiungi la repository ufficiale Flectos FOSS (zero servizi Google, indice firmato).',
  'beta.fdroid.openApp': 'Aggiungi a F-Droid',
  'beta.fdroid.repoUrlLabel': 'URL repository',
  'beta.fdroid.fingerprintLabel': 'Impronta SHA-256',
  'beta.fdroid.copyUrl': 'Copia URL',
  'beta.fdroid.urlCopied': 'URL copiato',
  'beta.fdroid.copyFingerprint': 'Copia impronta',
  'beta.fdroid.fingerprintCopied': 'Impronta copiata',
  'beta.fdroid.qrAlt': 'Codice QR per aggiungere la repository F-Droid di Flectos',
  'beta.fdroid.qrCaption': 'Scansiona con F-Droid o la fotocamera',
  'beta.fdroid.stepOne': 'Apri F-Droid, Droid-ify o Neo Store e vai su Impostazioni → Repository → Aggiungi.',
  'beta.fdroid.stepTwo': 'Scansiona il codice QR qui sopra, tocca «Aggiungi a F-Droid» oppure incolla URL e impronta SHA-256.',
  'beta.fdroid.stepThree': 'Aggiorna le repository e installa FLECTOS (build FOSS).',
  'beta.fdroid.sameSignatureNote': 'Stessa firma e stesso ID app delle altre build Android: se hai già Flectos installata, puoi passare alla build FOSS da F-Droid senza perdere dati.',
  'beta.nav.label': 'Sezioni di download',
  'beta.nav.android': 'Android (APK)',
  'beta.nav.fdroid': 'F-Droid',
  'beta.nav.github': 'GitHub / Obtainium',
  'beta.nav.desktop': 'Desktop',
  'beta.nav.ios': 'iPhone / iPad',
  'beta.desktop.badge': 'Desktop · Linux · Windows · macOS',
  'beta.desktop.title': 'Flectos per Desktop (Beta)',
  'beta.desktop.desc': 'App dedicata per computer con notifiche di sistema, blocco locale (PIN e portachiavi OS) e la stessa interfaccia offline-first di Flectos Web.',
  'beta.desktop.downloadLatest': 'Scarica l’ultima release',
  'beta.desktop.openRepo': 'Codice sorgente (GitHub)',
  'beta.desktop.targets.linux': 'Linux: AppImage (x86_64)',
  'beta.desktop.targets.windows': 'Windows: installer .exe (x64)',
  'beta.desktop.targets.macos': 'macOS: .dmg (Apple Silicon e Intel)',
  'beta.desktop.noteLinux': 'Linux: rendi eseguibile il file .AppImage scaricato e avvialo.',
  'beta.desktop.noteWindows': 'Windows (Beta non firmata): se compare SmartScreen, clicca Ulteriori informazioni → Esegui comunque.',
  'beta.desktop.noteMacos': 'macOS (Beta non firmata): Impostazioni di Sistema → Privacy e sicurezza → Apri comunque.',
  'beta.desktop.checksumNote': 'Ogni release Desktop su GitHub include il file SHA256SUMS per verificare l’integrità del pacchetto.',

  // ── Messaggi salvati (note a sé stessi) ───────────────────────────────────
  'chat.savedMessages.title': 'Messaggi salvati',
  'chat.savedMessages.subtitle': 'Note private · sincronizzate tra i tuoi dispositivi',
  'chat.savedMessages.shortDesc': 'Appunti, link e file cifrati per te stesso',
  'chat.savedMessages.empty': 'Scrivi appunti, salva link o invia file a te stesso: tutto è cifrato end-to-end e sincronizzato tra i tuoi dispositivi.',

  // ── Desktop (Electron) ───────────────────────────────────────────────────
  'desktop.common.cancel': 'Annulla',
  'desktop.common.confirm': 'Conferma',
  'desktop.common.save': 'Salva',
  'desktop.common.reset': 'Ripristina',
  'desktop.keychain.savedBadge': 'Salvata nel portachiavi',
  'desktop.keychain.revealUnavailable': 'Impossibile leggere la chiave dal portachiavi di sistema. Verifica che sia sbloccato oppure usa il backup della nsec.',
  'desktop.keychain.revealPinPrompt': 'Inserisci il PIN o la password locale per mostrare la tua nsec:',
  'desktop.keychain.revealPinConfirm': 'Verifica e mostra',
  'desktop.lock.title': 'Flectos è bloccato',
  'desktop.lock.body': 'Inserisci il PIN o la password locale per sbloccare la sessione.',
  'desktop.lock.pinLabel': 'PIN o password locale',
  'desktop.lock.pinPlaceholder': 'PIN o password',
  'desktop.lock.unlock': 'Sblocca',
  'desktop.lock.wrongPin': 'PIN o password non corretti.',
  'desktop.lock.rateLimited': 'Troppi tentativi. Riprova tra {seconds}s.',
  'desktop.lock.forgotPin': 'PIN dimenticato? Reimposta cassaforte locale',
  'desktop.lock.resetConfirmBody': 'Rimuove le chiavi salvate e il PIN da questo computer ed effettua la disconnessione. Assicurati di avere il backup della tua nsec.',
  'desktop.lock.resetConfirm': 'Reimposta ed esci',
  'desktop.security.title': 'Sicurezza desktop',
  'desktop.security.keychainTitle': 'Portachiavi di sistema',
  'desktop.security.keychainReady': 'Protetta dall’archivio sicuro del sistema ({backend}).',
  'desktop.security.keychainUnavailable': 'Nessun portachiavi di sistema rilevato. Imposta un PIN locale qui sotto per cifrare le chiavi su questo computer.',
  'desktop.security.pinTitle': 'Blocco locale con PIN / password',
  'desktop.security.pinActive': 'Richiesto alla riapertura di Flectos o dopo il blocco automatico.',
  'desktop.security.pinInactive': 'Aggiungi un blocco locale facoltativo oltre al portachiavi del sistema.',
  'desktop.security.enablePin': 'Attiva PIN',
  'desktop.security.changePin': 'Cambia',
  'desktop.security.disablePin': 'Disattiva',
  'desktop.security.lockNow': 'Blocca ora',
  'desktop.security.autoLockTitle': 'Blocco automatico per inattività',
  'desktop.security.autoLockDesc': 'Blocca automaticamente Flectos quando il computer resta inattivo.',
  'desktop.security.autoLockOff': 'Disattivato',
  'desktop.security.autoLockMinutes': '{minutes} min',
  'desktop.security.currentPinPlaceholder': 'PIN o password attuale',
  'desktop.security.newPinPlaceholder': 'Nuovo PIN o password (min. 4 caratteri)',
  'desktop.security.confirmPinPlaceholder': 'Conferma nuovo PIN o password',
  'desktop.security.pinTooShort': 'Il PIN o la password deve avere almeno 4 caratteri.',
  'desktop.security.pinMismatch': 'PIN o password non coincidono.',
  'desktop.security.pinError': 'Impossibile aggiornare il PIN locale.',
  'desktop.security.pinEnabledOk': 'Blocco locale con PIN attivato.',
  'desktop.security.pinChangedOk': 'PIN locale aggiornato.',
  'desktop.security.pinDisabledOk': 'Blocco locale con PIN disattivato.',
  'desktop.app.title': 'App desktop',
  'desktop.app.autoLaunchTitle': 'Avvia all’accensione',
  'desktop.app.autoLaunchDesc': 'Avvia automaticamente Flectos in background quando accedi al computer.',
  'desktop.app.trayTitle': 'Mantieni attiva in background',
  'desktop.app.trayDesc': 'Chiudendo la finestra, Flectos resta vicino all’orologio per inviare notifiche immediate senza server push.',
  'desktop.update.available': 'È disponibile Flectos {version}',
  'desktop.update.later': 'Più tardi',
  'desktop.update.download': 'Scarica',
  'desktop.update.checkTitle': 'Controlla aggiornamenti',
  'desktop.update.checkDesc': 'Versione attuale: {version}. Controlla le GitHub Releases senza inviare dati personali.',
  'desktop.update.checkNow': 'Controlla ora',
  'desktop.update.checking': 'Controllo…',
  'desktop.update.upToDate': 'Stai già usando l’ultima versione ({version}).',
  'desktop.update.checkFailed': 'Impossibile controllare gli aggiornamenti al momento.',
  'desktop.backend.title': 'Server servizi opzionali Flectos',
  'desktop.backend.desc': 'Usato per registrazione NIP-05, Blossom gestito, TURN chiamate e piani. Ricarica l’app dopo la modifica.',
  'desktop.backend.invalid': 'Inserisci un indirizzo https:// valido (es. https://flectos.com).',
  'desktop.backend.saved': 'Indirizzo salvato. Ricarica o riavvia Flectos per applicare.',
  'desktop.passkey.loginButton': 'Accedi con Passkey',
  'desktop.passkey.sasLabel': 'Codice di verifica',
  'desktop.passkey.sasHint': 'Controlla che questo codice corrisponda a quello mostrato su Flectos Desktop.',
  'desktop.passkey.desktopStep': 'Completa l’accesso con Passkey nel browser, poi incolla qui sotto il codice monouso.',
  'desktop.passkey.tokenPlaceholder': 'flectos-handoff-v1:…',
  'desktop.passkey.pasteAndSignIn': 'Incolla e accedi',
  'desktop.passkey.copyLink': 'Copia link browser',
  'desktop.passkey.linkCopied': 'Link copiato',
  'desktop.passkey.startFailed': 'Impossibile aprire il browser per l’accesso con Passkey.',
  'desktop.passkey.pasteRequired': 'Copia il codice di accesso dal browser oppure incollalo qui sopra.',
  'desktop.passkey.expired': 'La richiesta di accesso è scaduta. Riprova da Flectos Desktop.',
  'desktop.passkey.invalidToken': 'Codice di accesso non valido o non corrispondente. Riprova.',
  'desktop.passkey.pageTitle': 'Accedi a Flectos Desktop',
  'desktop.passkey.pageBody': 'Usa la tua passkey su flectos.com per trasferire in modo sicuro la tua identità su Flectos Desktop.',
  'desktop.passkey.invalidLink': 'Link di accesso non valido. Riavvia l’accesso con Passkey da Flectos Desktop.',
  'desktop.passkey.browserUnsupported': 'Questo browser non supporta le passkey con PRF. Apri il link in Chrome, Edge o Safari.',
  'desktop.passkey.unlockButton': 'Sblocca con Passkey',
  'desktop.passkey.privacyNote': 'La tua chiave privata viene cifrata direttamente per la sessione desktop e non viene mai inviata a nessun server.',
  'desktop.passkey.authorizedTitle': 'Passkey verificata',
  'desktop.passkey.authorizedBody': 'Il codice monouso cifrato è pronto. Incollalo in Flectos Desktop per completare l’accesso.',
  'desktop.passkey.copyCode': 'Copia codice di accesso',
  'desktop.passkey.codeCopied': 'Codice copiato',
  'desktop.passkey.closeTabHint': 'Una volta dentro sull’app desktop, puoi chiudere questa scheda.',
}

/**
 * Endonimo: il nome della lingua nella lingua stessa, così chi non capisce la
 * lingua attiva riconosce comunque la propria nell'elenco.
 */
export const label = 'Italiano'
