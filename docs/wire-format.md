# Flectos, Wire format (interoperabilità web ↔ Android)

Questo documento fissa il formato **a livello di rumor NIP-17** delle feature che
web e Android devono interpretare allo stesso modo. Il web fa da apripista; Android
deve implementare queste shape **identiche** per l'interoperabilità.

Tutto ciò che segue viaggia come **rumor cifrato dentro un gift wrap NIP-59**
(seal kind:13 → gift wrap kind:1059), esattamente come i messaggi kind:14/15.
Al relay ogni cosa appare come un `kind:1059` con autore effimero: reazioni, delete
ed effimeri **non aggiungono metadata** rispetto a un normale DM. Vengono creati due
wrap (destinatario + self-copy), come per i messaggi.

Convenzioni:
- `<rumorId>` = id del rumor NIP-17 (event id calcolato sul rumor non firmato). È la
  chiave con cui entrambi i client identificano un messaggio (`DecryptedMessage.rumorId`).
- `<peer>` = pubkey (hex) dell'altra parte della conversazione.
- Il primo tag `["p", <peer>]` nel rumor identifica il destinatario reale (come per i
  messaggi): serve alla self-copy per risalire alla conversazione senza metadata in chiaro.

---

## 1. Reazioni, rumor `kind:7` (NIP-25)

Reazione emoji a un messaggio. Rumor:

```jsonc
{
  "kind": 7,
  "content": "👍",                 // emoji singola; "+" like, "-" dislike (NIP-25)
  "tags": [
    ["p", "<peer>"],               // destinatario del wrap / autore del messaggio
    ["e", "<rumorId>"]             // messaggio a cui si reagisce (rumorId, non l'id del wrap)
  ],
  "pubkey": "<autore>",
  "created_at": <unix>
}
```

Regole client:
- Una reazione **sostituisce** la precedente dello stesso autore sullo stesso
  `<rumorId>` (in un DM al massimo due reazioni: tu + peer).
- Le reazioni non vengono persistite in DB: si ricostruiscono dai gift wrap
  ri-sincronizzati dai relay (durata best-effort, accettabile per un'emoji).
- `["e", ...]` referenzia il **rumorId**, non l'id del gift wrap (che ha autore
  effimero e non è condiviso tra i client).

---

## 2. Elimina per tutti (best-effort), rumor `kind:5` (NIP-09)

Richiesta di eliminazione di un proprio messaggio. Rumor:

```jsonc
{
  "kind": 5,
  "content": "",                   // opzionale: motivo
  "tags": [
    ["p", "<peer>"],
    ["e", "<rumorId>"]             // messaggio da eliminare (rumorId)
  ],
  "pubkey": "<autore>",
  "created_at": <unix>
}
```

Regole client:
- Alla ricezione, il messaggio con quel `<rumorId>` viene rimosso localmente (DB +
  UI) **solo se** l'autore del kind:5 è l'autore del messaggio target (non si può
  cancellare il messaggio altrui).
- Va tenuto un **tombstone persistente** dei `<rumorId>` eliminati: il gift wrap del
  messaggio originale resta sui relay e verrebbe ri-consegnato al reload; se il
  delete arriva prima del messaggio, il tombstone impedisce che il messaggio
  riappaia.
- ⚠️ **Non è una cancellazione garantita**: è una *richiesta* al client del peer. Il
  gift wrap del destinatario è firmato da una chiave effimera che il mittente non
  controlla → non esiste un kind:5 valido sui relay per quell'evento. Il peer
  potrebbe aver già letto/salvato/esportato il messaggio. UI: "Elimina per tutti",
  mai "messaggio cancellato in sicurezza".

---

## 3. Messaggi effimeri / a scadenza: NIP-40

L'`expiration` va sul **gift wrap esterno** (`kind:1059`), non nel rumor: i relay
vedono solo il wrap e solo lì possono applicare NIP-40.

```jsonc
// gift wrap kind:1059 (esterno)
{
  "kind": 1059,
  "tags": [
    ["p", "<destinatario-del-wrap>"],
    ["expiration", "<unix-scadenza>"]   // NIP-40: il relay può cancellare dopo questo ts
  ],
  ...
}
```

Regole client:
- L'`expiration` viene messo su **entrambi** i wrap (destinatario + self-copy).
- I client **devono** applicare la scadenza lato client (purge del messaggio da
  IndexedDB e UI dopo `expiration`), perché non tutti i relay onorano NIP-40.
- Il **timer** è per-conversazione. Cambiarlo si comunica al peer con un rumor di
  controllo (vedi sotto), così entrambi mostrano lo stesso stato.

### Rumor di controllo del timer effimero

Riusa il pattern JSON-in-content dei messaggi di controllo di gruppo. Rumor `kind:14`
con content JSON:

```jsonc
{
  "kind": 14,
  "content": "{\"type\":\"ephemeral_timer\",\"seconds\":86400}",  // 0 = disattiva
  "tags": [["p", "<peer>"]],
  ...
}
```

Il client, ricevendo un `type:"ephemeral_timer"`, imposta il timer della
conversazione. Questi rumor non vengono mostrati come messaggi.

---

## 5. Reazioni / elimina-per-tutti nei gruppi Tipo B, controllo `kind:1060`

I gruppi Tipo B (grandi) **non** usano gift wrap NIP-59 ma `kind:1060` cifrati con
la group key simmetrica. Reazioni ed elimina-per-tutti del Tipo A (kind:7/5 wrappati)
lì non si applicano: si veicolano come un `kind:1060` il cui **content cifrato** (con
la group key, come i normali messaggi Tipo B) è un envelope di controllo JSON:

```jsonc
// Reazione
{ "__flectosCtrl": 1, "ctrl": "reaction", "target": "<messageId>", "emoji": "👍" }
// Elimina per tutti
{ "__flectosCtrl": 1, "ctrl": "delete", "target": "<messageId>" }
```

- `target` è l'**id del messaggio `kind:1060` bersaglio** (i messaggi Tipo B si
  salvano con `id = event.id`, senza rumorId, a differenza del Tipo A che usa il
  rumorId).
- In ricezione il client decifra il content e, se riconosce `__flectosCtrl`, lo
  intercetta **prima** di trattarlo come messaggio (non viene mai mostrato in chat).
- `reaction`: applica l'emoji per autore (`event.pubkey`) sul target, ordinando per
  `created_at` reale dell'evento (arrivi fuori ordine). Reazione vuota/nuova sostituisce.
- `delete`: applicato **solo se** l'autore del controllo (`event.pubkey`) coincide con
  l'autore del messaggio target, nessuno può eliminare i messaggi altrui. Registra un
  tombstone su `target` per sopprimere l'eventuale ri-consegna del messaggio dai relay.
- L'envelope di controllo **non** porta il tag `expiration` (non è effimero) e si
  distingue dall'envelope media (`__flectosFile`) per il marker `__flectosCtrl`.

---

## 6. Allegati cifrati generici (`kind:15` e gruppi Tipo B `__flectosFile`)

Per preservare in modo sicuro nome e dimensione originali di qualsiasi tipo di file
(PDF, archivi, documenti, binari con fallback `application/octet-stream`) senza
esporli al server Blossom (dove il file caricato resta sempre `file.bin` con
`Content-Type: application/octet-stream`):

- Nel rumor `kind:15` (DM e gruppi Tipo A), Flectos aggiunge il tag opzionale
  cifrato `["file-name", "<nomeSanitizzato>"]` accanto a `["file-type", ...]` e
  `["size", "<byte>"]`.
- Nei gruppi Tipo B (`kind:1060`, envelope JSON `__flectosFile: 1`), lo stesso
  valore viaggia nel campo opzionale `file.fileName` (già cifrato con la group key).
- Sia il mittente sia il destinatario sanitizzano `file-name` / `fileName`
  (rimozione path traversal, caratteri di controllo, BiDi/RTLO, dotfile iniziali,
  nomi riservati Windows, troncamento a 120 caratteri). I client che non emettono
  `file-name` restano pienamente retrocompatibili.

---

## 7. Messaggi fissati / pinnati (`__flectosCtrl: 1`, `ctrl: "pin"`)

Per fissare e sfissare messaggi importanti in cima a DM, Messaggi salvati e
gruppi Tipo A/B senza aggiungere metadata pubblici sui relay né nuovi Nostr kind:

```jsonc
{ "__flectosCtrl": 1, "ctrl": "pin", "target": "<wireId>", "pinned": true }
```
(Per sfissare: `"pinned": false`.)

- **`target` (`<wireId>`):**
  - DM e Messaggi salvati: `rumorId` del messaggio bersaglio (stringa non vuota, max 128 caratteri).
  - Gruppi Tipo A (`small`): `rumorId`.
  - Gruppi Tipo B (`large`): `id` dell'evento `kind:1060`.
- **Trasporto (senza tag `expiration`):**
  - DM e Messaggi salvati: rumor `kind:14` dentro gift wrap NIP-59 (peer + self, oppure solo self nei Messaggi salvati).
  - Gruppi Tipo A: rumor `kind:14` wrappato a tutti i membri confermati (`extraTags = []`).
  - Gruppi Tipo B: evento `kind:1060` cifrato con la group key corrente.
- **Autorizzazione:**
  - DM / Messaggi salvati: la conversazione deriva dal `seal.pubkey` / `recipientPubkey` autenticato (isolamento FL-23).
  - Gruppi Tipo A e B: accettato solo se il gruppo esiste in locale, non è rimosso né in attesa di conferma (`!removed && !unconfirmed`), e il mittente è un membro corrente (o sé stesso).
- **Convergenza LWW + tombstone di unpin:**
  - Ogni stato `{ targetId, pinned, updatedAt, pinnedBy }` è persistito per `(owner, conversationId, targetId)`, **mantenendo i record `pinned: false`** così un replay tardivo di un vecchio `pinned: true` dai relay non può ri-fissare il messaggio.
  - A parità di `updatedAt`, vince `pinned: false` (unpin deterministico).
  - In invio locale, il `created_at` del rumor/evento avanza in modo monotonico: `max(nowSec, existing.updatedAt + 1)`.
  - Limite attivo in UI: `10` messaggi fissati per conversazione (ordinati per `updatedAt DESC`). Messaggi eliminati, nascosti o effimeri scaduti vengono esclusi dalla barra.

---

## 8. Storico chiamate cross-device (NIP-78 `kind:30078`, `d="flectos/calls"`)

Per sincronizzare lo storico delle chiamate 1:1 (in entrata, in uscita, perse,
rifiutate, annullate, risposte) tra tutti i dispositivi della stessa identità
senza rumore su altri client Nostr né push fantasma, entrambi i client usano un
evento NIP-78 addressable cifrato verso sé:

- `kind`: `30078`
- `tags`: `[["d", "flectos/calls"]]`
- `content`: NIP-44 self-encrypt di un JSON:

```jsonc
{
  "v": 1,
  "calls": [
    {
      "callId": "<id>",
      "peerPubkey": "<hex64 lowercase>",
      "direction": "in",          // "in" | "out"
      "outcome": "missed",        // "answered" | "missed" | "declined" | "cancelled" | "failed"
      "media": "voice",           // "voice" | "video"
      "startedAt": 1734950000,    // epoch sec
      "durationSec": 0,
      "relayUsed": false,
      "addressExposed": false
    }
  ],
  "cleared": {
    "<peerPubkey hex64>": 1734950100
  }
}
```

Regole di convergenza:
- `created_at` monotonico: `max(nowSec, lastSeenRemoteCreatedAt + 1)`.
- Limiti di sicurezza NIP-44: massimo `200` chiamate (ordinate per `startedAt DESC`),
  massimo `200` voci in `cleared` (più recenti), budget UTF-8 `<= 58000` byte.
- Merge deterministico per `callId`: precedenza esiti
  `answered (5) > declined (4) > cancelled (3) > missed (2) > failed (1)`;
  `direction` segue il lato con precedenza strettamente maggiore; `media` promosso
  a `"video"` se uno dei due lo è; `durationSec = max(...)`; `startedAt = min(...)`
  (fra positivi); `relayUsed` in OR logico.
- `cleared` è un tombstone monotonico (`max` per `peerPubkey`): le chiamate con
  `startedAt <= cleared[peerPubkey]` vengono soppresse localmente e nel payload.
- Pubblicato e letto su relay utente + propria inbox + `DEFAULT_RELAYS` (ancora
  comune web↔Android). Mai pubblicare uno snapshot completamente vuoto.

---

## 9. Traccia chiamata persa offline (rumor `kind:25056` in `kind:1059`)

Per far comparire "Chiamata persa" anche quando tutti i dispositivi del
destinatario erano offline durante lo squillo, il chiamante invia una singola
copia `toRecipient` (nessuna self-copy) come gift wrap NIP-59 `kind:1059`
contenente un rumor `kind:25056`:

```jsonc
{
  "kind": 25056,
  "pubkey": "<caller hex64>",
  "created_at": <startedAt epoch sec>,
  "tags": [
    ["p", "<callee hex64>"],
    ["call-id", "<callId>"],
    ["call-type", "voice"]        // "voice" | "video"
  ],
  "content": "{\"__flectosCtrl\":1,\"ctrl\":\"call_missed\",\"callId\":\"<callId>\",\"media\":\"voice\",\"startedAt\":1734950000}"
}
```

Regole:
- Il chiamante la invia solo quando `direction === "out"`, `!answered` e
  `reason ∈ {"timeout", "hangup-local"}`.
- I client precedenti ed esterni scartano i rumor di kind sconosciuto senza
  mostrare JSON in chat.
- Il destinatario applica gli stessi filtri privacy delle chiamate (ignora
  mittenti bloccati, rispetta `callsAllowFrom === "contacts"`, rispetta
  `cleared[sender]`), esegue merge senza mai declassare una chiamata già
  `answered`/`declined`, non scrive nella tabella `messages` e mostra la
  notifica di chiamata persa solo se l'evento è nuovo e recente (`<= 24h`).

---

## Versionamento

Ogni modifica non retrocompatibile a queste shape va riflessa qui e nell'implementazione
Android **prima** del rilascio. Le shape attuali sono la v1.
