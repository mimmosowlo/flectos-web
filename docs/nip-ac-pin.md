# Pin della spec NIP-AC

Le chiamate di Flectos implementano una spec **in draft, non mergiata**. Questo
file registra la revisione esatta su cui il codice è stato scritto, così una
divergenza si vede subito invece di manifestarsi come "le chiamate con Amethyst
non funzionano più" mesi dopo.

## Revisione implementata

| | |
|---|---|
| PR | [nostr-protocol/nips#2301](https://github.com/nostr-protocol/nips/pull/2301) |
| Titolo | NIP-AC: P2P Voice and Video calls over WebRTC |
| Autore | vitorpamplona |
| Ramo | `vitorpamplona/nips` → `NIP-ac` |
| **Head SHA** | **`31c7a410dc4bfea12e127b1065e3dcd1ad150d58`** |
| Base SHA | `420f0b181434c348e487c6ffaa8fea6111c10210` |
| Stato al pin | aperta, non mergiata, 1 commit, 1 file |
| Ultimo aggiornamento della PR | 2026-05-17 |
| Data del pin | 2026-09-03 |

La PR non cambia dal 17 maggio 2026: al momento del pin la nostra
implementazione è allineata alla testa del ramo.

## Cosa controllare prima di ogni release che tocca le chiamate

```
curl -s https://api.github.com/repos/nostr-protocol/nips/pulls/2301 \
  | grep -E '"sha"|"merged"|"updated_at"' | head
```

Se lo `head.sha` è diverso da quello sopra, **diffare** e verificare i punti che
seguono prima di spedire. Se `merged` è diventato `true`, la spec è entrata nel
canone: aggiornare il pin all'SHA di merge e togliere dal piano le cautele sul
draft.

## Punti da riverificare a ogni cambio di revisione

Sono quelli su cui il nostro codice fa affidamento in modo non negoziabile. Il
file da guardare è sempre `src/lib/calls/nipAC.ts`: i kind e i tag sono
codificati **solo** lì.

1. **Kind 25050–25055** e il loro significato (offer, answer, candidate, hangup,
   reject, renegotiate).
2. **Tag obbligatori**: `p`, `call-id`, `alt`; più `call-type` (`voice`/`video`)
   sul solo 25050. Un tag rinominato rompe l'interop in silenzio.
3. **Dove stanno i payload**: SDP nel `content` di 25050/25051/25055; il
   candidate come JSON `{candidate, sdpMid, sdpMLineIndex}` nel `content` di
   25052.
4. **Wrap ephemeral kind 21059**, NIP-44, chiave effimera, **senza seal layer**.
   È la differenza da NIP-59 su cui è costruito `ephemeralWrap.ts`.
5. **Risposta alla rinegoziazione**: un 25051 con lo stesso `call-id`, non un
   altro 25055.
6. **Tiebreaker del glare**: vince la pubkey più ALTA; chi perde fa
   `setLocalDescription({type:'rollback'})`. Invertirlo farebbe cadere ogni
   chiamata con offer incrociate.
7. **Buffering dei candidate a due livelli** (globale per mittente+call-id, e
   per sessione fino a `setRemoteDescription`).
8. **Timeout di squillo**, oggi 60 s su entrambi i lati.

## Cosa NON viene dalla spec

Da non confondere con divergenze quando si diffa: queste sono decisioni nostre,
e restano valide comunque.

- **Nessuna `PeerConnection` prima dell'accept.** La spec non lo impone — anzi il
  suo stato *IncomingCall* ("stores the SDP offer") suggerisce il contrario. È
  la difesa contro il leak dell'IP allo squillo.
- **`created_at` non randomizzato** sui nostri wrap, e tolleranza sui backdate
  altrui in lettura (vedi `ephemeralWrap.ts`).
- **Verifica completa id + firma** dell'evento interno.
- **Nessun evento di storico**: la spec non ne definisce, il nostro storico è
  locale.
- Suoneria, notifiche, filtro "chi può chiamarti", relay automatico verso gli
  sconosciuti: tutta UX nostra.

## Interop verificata

| | |
|---|---|
| Data | 2026-09-06 |
| Contro | Amethyst |
| Pin al momento della prova | `31c7a410dc4bfea12e127b1065e3dcd1ad150d58` (invariato) |
| Nostro lato | Flectos **web** |
| Direzione | **entrambe**: Flectos → Amethyst e Amethyst → Flectos |
| Tipo | solo **vocale** (audio) |
| Esito | chiamata funzionante nei due sensi |

Non ancora provato contro Amethyst: il **video**, e il lato **Android** di
Flectos (l'interop Android resta una deduzione, non una misura). Le due cose
non sono coperte da questa riga.

Fino a questa data l'interoperabilità era una **deduzione dalla lettura della
spec**, mai una misura: nessuna chiamata era mai stata fatta contro un'altra
implementazione. Ora lo è.

Due nostre decisioni erano le candidate a rompere l'interop in silenzio, ed è
utile sapere che NON l'hanno rotta:

- la **freschezza ±60 s sull'evento interno**. Non viene dalla spec: se un altro
  client randomizzasse anche il `created_at` interno invece del solo wrap, noi
  lo scarteremmo e la chiamata non squillerebbe. Amethyst non lo fa.
- il **candidate vuoto** come fine della raccolta ICE, che su Android viene
  riconosciuto e scartato invece di essere passato all'agente ICE.

Da rifare a ogni cambio di revisione della PR, insieme al diff: è l'unica
verifica che distingue "non conosciamo divergenze" da "non ce ne sono".
