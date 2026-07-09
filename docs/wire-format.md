# Flectos — Wire format (interoperabilità web ↔ Android)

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

## 1. Reazioni — rumor `kind:7` (NIP-25)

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

## 2. Elimina per tutti (best-effort) — rumor `kind:5` (NIP-09)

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

## 3. Messaggi effimeri / a scadenza — NIP-40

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

## Versionamento

Ogni modifica non retrocompatibile a queste shape va riflessa qui e nell'implementazione
Android **prima** del rilascio. Le shape attuali sono la v1.
