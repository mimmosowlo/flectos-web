import { LegalLayout } from './LegalLayout'

// BOZZA da rivedere. Non è consulenza legale: prima della pubblicazione far
// validare da chi di dovere e inserire un contatto reale per le richieste GDPR.
//
// Struttura richiesta dall'audit 2026-09-07 (F-12): ogni trattamento lato
// operatore enumerato con base giuridica e conservazione. Le durate non sono
// dichiarate a mano: sono quelle che i cron e la cancellazione account fanno
// davvero (functions/lib/cron.ts, functions/lib/account.ts).
export function PrivacyPage() {
  return (
    <LegalLayout title="Informativa sulla privacy" lastUpdated="settembre 2026">
      <p>
        Flectos è un client di messaggistica per il protocollo Nostr, progettato per
        raccogliere <strong>il minor numero di dati possibile</strong>. Questa pagina
        spiega cosa succede ai tuoi dati quando usi l'applicazione — inclusi i casi
        in cui <strong>alcuni tuoi dati arrivano su server nostri</strong>: succede
        se compri un nome NIP-05, usi lo spazio blob, le notifiche push o l'inbox
        relay. Sono servizi opzionali: senza, dai ai nostri server solo il traffico
        web di una qualsiasi pagina.
      </p>

      <h2>In breve</h2>
      <ul>
        <li>Non chiediamo né conserviamo email, numeri di telefono o nomi reali.</li>
        <li>Non abbiamo un account: la tua identità è una coppia di chiavi crittografiche.</li>
        <li>Non usiamo cookie di tracciamento né strumenti di analisi di terze parti.</li>
        <li>I messaggi sono cifrati end-to-end: non possiamo leggerli.</li>
        <li>
          I servizi a pagamento (NIP-05, blob, chiamate, inbox) richiedono alcuni
          dati sui nostri server: sono elencati uno per uno più sotto, con per
          quanto li conserviamo.
        </li>
      </ul>

      <h2>Dati trattati sul tuo dispositivo</h2>
      <p>
        Chiavi, messaggi, contatti, impostazioni e cache vengono salvati
        <strong> localmente sul tuo dispositivo</strong> (archiviazione cifrata del browser).
        Questi dati non vengono inviati a noi. Cancellando i dati del sito o
        disinstallando la PWA li rimuovi.
      </p>

      <h2>Dati che transitano sui relay</h2>
      <p>
        Per consegnare i messaggi, Flectos li pubblica su <strong>relay Nostr</strong>:
        server indipendenti, non gestiti da Flectos, che tu stesso puoi scegliere e
        cambiare nelle impostazioni. I messaggi privati sono cifrati (NIP-17/NIP-44),
        quindi i relay vedono solo dati cifrati e non il contenuto. Ogni relay ha una
        propria politica di conservazione, sulla quale Flectos non ha controllo.
      </p>
      {/* I relay non vedono il CONTENUTO, ma vedono il resto — e il resto, per
          una app di messaggistica, e' quasi tutto. Dirlo per esteso e' l'unico
          modo di non far credere che "cifrato" voglia dire "invisibile". */}
      <p>
        I relay non possono leggere i tuoi messaggi, ma vedono <strong>a chi</strong>{' '}
        sono indirizzati e <strong>quando</strong>: l'indirizzamento non e' cifrabile,
        perche' serve al relay per consegnare. Su un relay a cui il tuo client si
        autentica — cosa che accade quando il relay lo richiede — quell'informazione
        e' collegabile alla tua identita'.
      </p>

      <h2>Chiamate</h2>
      <p>
        Audio e video di una chiamata viaggiano <strong>direttamente fra i due
        dispositivi</strong>, cifrati, e non passano da noi. Quando una connessione
        diretta non e' possibile — succede spesso dietro certe reti — passano da un
        server TURN, che inoltra pacchetti cifrati senza poterli leggere ma vede gli
        indirizzi IP dei due capi.
      </p>
      <p>
        La parte da conoscere e' un'altra: per far squillare il telefono dell'altra
        persona, il tuo client pubblica sui relay una <strong>raffica di eventi</strong>{' '}
        cifrati. Il contenuto resta illeggibile, ma la forma no — un relay riconosce
        che e' una chiamata, verso chi, a che ora e per quanto e' durata. Con i
        messaggi succede in misura minore, perche' sono radi; una chiamata lascia una
        firma temporale inconfondibile.
      </p>
      <p>
        Se questo ti riguarda, puoi ridurre il numero di osservatori togliendo dalle
        impostazioni i relay che non ti servono: la chiamata verra' pubblicata su
        meno server. Il costo e' che qualche chiamata potrebbe non agganciarsi al
        primo tentativo.
      </p>

      <h2>Chiave privata</h2>
      <p>
        La tua chiave privata (nsec) è il tuo unico mezzo d'accesso e
        <strong> non è recuperabile</strong>. A seconda del metodo di accesso resta sul
        tuo dispositivo, in un'estensione del browser, in un signer remoto da te scelto,
        oppure protetta da biometria (passkey). Flectos non ne conserva una copia e non
        può ripristinarla se la perdi.
      </p>
      <p>
        Se attivi lo <strong>sblocco biometrico</strong>, una copia della chiave
        <strong> cifrata</strong> viene pubblicata sui relay che hai configurato: è ciò che
        ti permette di entrare da un dispositivo nuovo con la sola passkey. Senza il tuo
        biometrico quella copia è inutilizzabile, e nessuno all'infuori di te può
        decifrarla — Flectos compresa. Disattivando lo sblocco biometrico ne chiediamo la
        cancellazione, ma i relay sono servizi indipendenti e non sono tenuti a onorarla.
      </p>

      <h2>Cookie e tracciamento</h2>
      <p>
        Flectos non utilizza cookie di profilazione né tracker pubblicitari. Viene usato
        solo lo spazio di archiviazione locale del browser necessario al funzionamento
        dell'app (es. la sessione e le impostazioni). Nessuno strumento di analisi
        è attivo, nemesso di prima parte.
      </p>

      <h2>Cosa trattiamo sui nostri server</h2>
      <p>
        I servizi sotto sono opzionali. Quando li usi, i dati elencati arrivano su
        infrastruttura gestita da noi (Cloudflare, vedi oltre). La colonna
        «conservazione» è quello che i nostri sistemi fanno davvero, non un
        proposito.
      </p>
      <table>
        <thead>
          <tr>
            <th>Servizio</th>
            <th>Dati</th>
            <th>Conservazione</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>NIP-05 (nome a pagamento)</td>
            <td>
              nome, chiave pubblica, stato, scadenza, riferimento della transazione
              di pagamento
            </td>
            <td>
              Finché il nome è attivo. Prenotazioni non pagate e finestre di grazia
              scadute vengono rimosse dai controlli periodici. I nomi revocati
              restano in registro come revocati, così che l'indirizzo non diventi
              subito registrabile da un estraneo.
            </td>
          </tr>
          <tr>
            <td>Abbonamenti e pagamenti</td>
            <td>
              chiave pubblica, servizio, importo, identificatore della transazione
              Lightning
            </td>
            <td>
              Le prenotazioni non concluse scadono. Le transazioni concluse restano
              come registrazione contabile finché l'account esiste. Un identificatore
              Lightning è collegabile alla transazione reale: è l'unico punto in cui
              la tua identità pseudonima si lega a un pagamento.
            </td>
          </tr>
          <tr>
            <td>Spazio blob (allegati, backup, Drive)</td>
            <td>
              file <strong>cifrati dal tuo dispositivo</strong> (non leggibili da noi),
              hash, dimensione, proprietario, data di caricamento
            </td>
            <td>
              Finché l'abbonamento è attivo. Puoi cancellare i singoli file
              dall'app; alla scadenza o alla cancellazione account vengono rimossi,
              salvo siano condivisi con altri proprietari (per loro restano).
            </td>
          </tr>
          <tr>
            <td>Notifiche push</td>
            <td>
              indirizzo di consegna del browser, chiavi di cifratura della
              sottoscrizione, chiave pubblica
            </td>
            <td>
              Finché la sottoscrizione è valida. Rimossa a ogni nuova registrazione,
              a errori di consegna o con la cancellazione account. I contenuti delle
              notifiche sono vuoti: solo un segnale di sveglia.
            </td>
          </tr>
          <tr>
            <td>Inbox relay (opzionale)</td>
            <td>
              messaggi in arrivo <strong>cifrati</strong>, orario e dimensione
            </td>
            <td>
              Massimo 90 giorni, poi scadono da soli. Serve a togliere ai relay di
              terzi i metadati del destinatario, non ad aggiungere i nostri.
            </td>
          </tr>
          <tr>
            <td>Promemoria di scadenza</td>
            <td>nome, scadenza, esito dell'invio</td>
            <td>
              Finché l'account esiste. Serve a capire se un avviso è arrivato.
            </td>
          </tr>
          <tr>
            <td>Prevenzione abusi</td>
            <td>contatori di richieste per chiave pubblica e per indirizzo IP</td>
            <td>24 ore.</td>
          </tr>
        </tbody>
      </table>
      <p>
        Base giuridica: i dati dei servizi che hai attivato sono trattati per
        esecuzione del contratto (art. 6.1.b GDPR); le registrazioni contabili per
        obbligo legale (art. 6.1.c); i contatori anti-abuso per legittimo interesse
        (art. 6.1.f). Nessun dato è usato per profilazione o marketing.
      </p>
      <p>
        I contenuti dei messaggi non transitano mai dai nostri server, in nessun
        servizio: l'inbox e i blob ricevono solo cifrati che non possiamo decifrare.
      </p>

      <h2>Chi lavora per noi (responsabili del trattamento)</h2>
      <ul>
        <li>
          <strong>Cloudflare</strong> — hosting dell'app, database D1, storage dei
          blob cifrati, inbox (Durable Objects), server TURN per le chiamate. Vede
          gli indirizzi IP nelle richieste web e i dati sopracitati come nostro
          processore.
        </li>
        <li>
          <strong>ACINQ (phoenixd)</strong> — nodo Lightning che incassa i pagamenti
          e tiene il proprio registro delle transazioni.
        </li>
        <li>
          <strong>Servizi push del produttore del browser</strong> (Google, Mozilla,
          Apple) — consegnano il segnale di notifica. Il contenuto è vuoto, vedono
          solo che il tuo browser ha ricevuto una sveglia da noi.
        </li>
        <li>
          <strong>Gestori dei relay Nostr</strong> — non sono nostri responsabili:
          sono terzi indipendenti, ognuno con la propria informativa.
        </li>
      </ul>

      <h2>I tuoi diritti (GDPR)</h2>
      <p>
        Dalla schermata delle impostazioni puoi <strong>esportare</strong> tutti i
        dati che deteniamo sulla tua chiave pubblica (art. 15 e 20) e{' '}
        <strong>cancellare il tuo account</strong> (art. 17): nomi revocati,
        abbonamenti, blob, notifiche, log rimossi, e ti viene restituita una copia
        finale di ciò che è stato eliminato. La richiesta è firmata con la tua
        chiave, quindi serve solo l'accesso all'app: nessuna email di verifica.
      </p>
      <p>
        Attenzione: la cancellazione è irreversibile e fa perdere i servizi già
        pagati, senza rimborso. I messaggi non sono coinvolti — non sono mai stati
        sui nostri server. Per i dati presenti sui relay valgono le politiche dei
        rispettivi gestori.
      </p>

      <h2>Contatti</h2>
      <p>
        Per richieste relative alla privacy:{' '}
        <a href="mailto:privacy@flectos.com">privacy@flectos.com</a>.
      </p>
    </LegalLayout>
  )
}
