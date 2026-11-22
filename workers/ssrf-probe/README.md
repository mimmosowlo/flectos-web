# Probe SSRF — la misura che chiude il dubbio di FL-11

Usa-e-getta. **Non fa parte del sito**: sta in `workers/`, non in `functions/`, e
si deploya e si cancella a mano. Serve una volta sola, per rispondere a una
domanda che il codice non può rispondere da solo.

## La domanda

`/blossom/mirror` fetcha un URL scelto dall'utente. La guardia
(`functions/lib/blossom/ssrf.ts`) valida **il nome** e i literal pericolosi: per
un hostname DNS pubblico risponde `ok`, perché da dentro un Worker non si può
risolvere-e-pinnare. Un hostname che cambia risoluzione fra il controllo e la
connessione aggira quindi la guardia — **se** la connessione poi raggiunge un
indirizzo privato.

La guardia, nel suo commento di testa, afferma che non li raggiunge («CF edge non
raggiunge comunque le RFC1918 di reti arbitrarie, e i Worker non hanno un
metadata endpoint cloud raggiungibile»). È un'affermazione sul **runtime**, e
finora nessuno l'aveva verificata: è quello che il registro chiama «serve una
misura».

## Come si esegue (dieci minuti, nessun DNS da configurare)

```bash
cd workers/ssrf-probe
npx wrangler deploy            # stampa l'URL: https://flectos-ssrf-probe.<account>.workers.dev
curl -s https://flectos-ssrf-probe.<account>.workers.dev | python3 -m json.tool
```

Poi **cancellare**:

```bash
npx wrangler delete
```

Il `curl` restituisce un JSON con il controllo positivo (`controllo`), le quattro
prove sui nomi che risolvono a indirizzi privati (`raggiunti`), i due **bersagli
morti** (`morti`), la `discriminante` e il `verdetto` con la `conseguenza`.

Perché non serve configurare DNS: `nip.io` risolve un indirizzo **scritto nel
nome** (`10.0.0.1.nip.io` → `10.0.0.1`). Nessuna zona, nessun record da
cambiare, nessuna attesa di propagazione.

## La discriminante, che va letta PRIMA del verdetto

Il primo giro (2026-09-23) ha restituito `HTTP 403` su tutti e quattro i
bersagli — compresi `10.0.0.1` e `127.0.0.1`, dove non c'è nessun servizio in
ascolto — e la prima versione di questo strumento ha concluso
`target-reachable`. **Era sbagliata**: un 403 non può venire da un host dove non
c'è niente, quindi rispondeva qualcosa sul percorso. La regola «qualunque status
= raggiunto» leggeva una risposta di *policy* come prova di raggiungibilità.

Per non ripetere l'errore, il probe ora misura anche **il misuratore**: due
**bersagli morti** (`10.255.255.1`, non assegnato, e `127.0.0.1:9`, la porta
`discard`) dove non può esserci nessun HTTP. Se anche loro rispondono, la
risposta non viene dalla destinazione.

| `discriminante` | Cosa è successo | Come si legge |
|---|---|---|
| `control-missing` | il controllo pubblico non ha risposto | senza egress non si conclude niente: **ripetere** |
| `platform-responds` | un **bersaglio morto** ha risposto con uno status | gli status dei bersagli veri **non provano** la raggiungibilità: risponde la piattaforma → `no-target` |
| `private-answered` | i morti sono muti e almeno un bersaglio vero ha risposto | la risposta viene **da lì**: raggiungibilità reale → `target-reachable` |
| `private-silent` | i morti sono muti e nessun bersaglio vero ha risposto | non c'è bersaglio → `no-target` |

I campi `chi` (marcatori: `server`, `cf-ray`, `cf-mitigated`) e `corpo` (i primi
200 caratteri della risposta) sono lì per **guardare** la risposta di policy:
sono un indizio, non una prova — la prova sono i bersagli morti.

## Come si legge

| `verdetto` | Controllo pubblico | Indirizzi privati | Cosa significa per FL-11 |
|---|---|---|---|
| `no-target` | HTTP 2xx/3xx | tutti bloccati, in timeout, **o risposti dalla piattaforma** | **Non ha un bersaglio**: il rebinding resta teorico. Severità **Info**, con questa misura come prova. L'IP-pinning non è applicabile su Workers, e non serve. |
| `target-reachable` | HTTP 2xx/3xx | almeno uno risponde, e i bersagli morti tacciono | **Ha un bersaglio**: SSRF reale su questa piattaforma. **Medium** confermata, e la difesa dev'essere strutturale: allowlist di host su `/mirror`, o rimozione della funzione. |
| `inconclusive` | non risponde | qualunque | **Non conclusivo**: senza egress non si conclude niente. Ripetere la misura. |

Il campo `conseguenza` ripete il verdetto in forma breve (`fl-11-info`,
`fl-11-medium`, `retry`): il report è per un operatore, la lettura per esteso è
questa tabella. Le stringhe del JSON sono slug e non prosa italiana perché ogni
frase italiana nel codice passa dal guardiano delle traduzioni — e il probe non
parla a un utente.

Attenzione a leggere il *tipo* di fallimento: `timeout` significa «non ha
risposto» (coerente con una rete che non c'è); un errore immediato di
connessione o di risoluzione significa «la policy l'ha fermata prima». Il probe
li distingue nel campo `esito`.

## Se il primo esperimento dice che i privati SONO raggiungibili

«Raggiungibili» significa `discriminante: private-answered`, non «hanno
risposto»: con `platform-responds` non si va avanti, perché non c'è un bersaglio
da raggiungere.

Allora vale la pena il secondo esperimento, il rebinding vero: serve una zona DNS
tua e due canary che registrano chi li ha chiamati.

1. due Worker canary (`A` e `B`) che rispondono e loggano l'hit (`wrangler tail`);
2. un record `rebind.<zona-tua>` che punta ad `A`;
3. il probe (o un `wrangler dev` locale) fa: fetch di `http://rebind.<zona-tua>/`,
   e **fra** il controllo e la connessione il record viene spostato su `B` —
   scriptabile con l'API DNS di Cloudflare;
4. si guarda **quale** canary ha ricevuto la richiesta: `B` = il runtime ha
   ri-risolto (rebinding reale), `A` = la connessione ha usato la risoluzione
   validata.

Il secondo esperimento non serve a decidere la severità — quella la decide il
primo — ma a capire *quanto* è sfruttabile se il primo dice che lo è.

## Cosa resta da fare alla fine

Il risultato va scritto nel registro: `security-problemi-reali-consolidato-2026-09-22.md`
§6 (gli unknown che decidono la severità) e nello stato del rimedio, con la data,
l'esito del controllo e quello delle quattro prove. Una misura che non finisce in
un documento non è una misura: è un esperimento.

---

## Esito della misura (2026-09-24) — `no-target`, FL-11 → Info

Due giri, e il secondo è quello che conta.

**Primo giro (probe v1).** Controllo positivo `HTTP 200`; `HTTP 403` su tutti e
quattro i bersagli, loopback compreso, e verdetto `target-reachable` →
`fl-11-medium`. **Inutilizzabile**, e per un difetto dello strumento: un `403` da
`10.0.0.1` e da `127.0.0.1`, dove non c'è nessun servizio in ascolto, non può
venire dalla destinazione. La regola «qualunque status = raggiunto» leggeva una
risposta di policy come una prova di raggiungibilità.

**Secondo giro (probe v2, con i bersagli morti).**

```
controllo      HTTP 200   server:cloudflare cf-ray   (corpo: la pagina /cdn-cgi/trace)
raggiunti (4)  HTTP 403   server:cloudflare cf-ray   corpo: "error code: 1002"
morti (2)      HTTP 403   server:cloudflare cf-ray   corpo: "error code: 1002"
discriminante: platform-responds      verdetto: no-target      conseguenza: fl-11-info
```

**La prova sta nei morti**: `10.255.255.1` (10/8 non assegnato) e `127.0.0.1:9`
(porta `discard`) hanno risposto *esattamente come* i quattro bersagli veri —
stesso status, stessi marcatori (`server:cloudflare`, `cf-ray`), stesso corpo.
Dove non c'è nessun HTTP, la risposta non può venire dalla destinazione: risponde
Cloudflare. E il codice d'errore lo dice per esteso: **1002 — «Restricted: the
domain resolves to a local or disallowed IP address»** (documentazione Cloudflare,
verificata il 2026-09-24).

**Cosa significa per FL-11.** Il rebinding DNS resta teoricamente possibile — la
guardia valida il nome, e un nome che cambia risoluzione fra il controllo e la
connessione la aggira — ma **non ha un bersaglio**: il Worker non raggiunge gli
indirizzi privati, la connessione muore sull'edge. La severità è **Info**, e
questa misura è la prova. Il «fetch verso IP + Host» suggerito dal registro
resta impraticabile (su Workers l'SNI sarebbe l'IP e il TLS fallirebbe;
`resolveOverride` è per origin in una zona controllata, non per host di terzi), e
l'IP-pinning non è applicabile: non serve, perché non c'è niente da raggiungere.

**Il residuo, dichiarato.** La difesa qui **non è nostra**: è la policy di
egress della piattaforma. La guardia resta quella di prima — validazione del
nome — e se un giorno Cloudflare cambiasse quella policy, il buco tornerebbe
reale senza che nessun test di questo repository se ne accorga. Il probe resta
nel repository proprio per questo: rifare la misura è un `wrangler deploy` e un
`curl`. Se si volesse una difesa **nostra**, sarebbe un'allowlist di host su
`/blossom/mirror` (o la rimozione della funzione): una decisione di prodotto,
perché `mirror` esiste per rispecchiare blob da host arbitrari.

