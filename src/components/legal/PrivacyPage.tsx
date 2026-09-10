import { LegalLayout } from './LegalLayout'

// BOZZA da rivedere. Non è consulenza legale: prima della pubblicazione far
// validare da chi di dovere e inserire un contatto reale per le richieste GDPR.
export function PrivacyPage() {
  return (
    <LegalLayout title="Informativa sulla privacy" lastUpdated="giugno 2026">
      <p>
        Flectos è un client di messaggistica per il protocollo Nostr, progettato per
        raccogliere <strong>il minor numero di dati possibile</strong>. Questa pagina
        spiega cosa succede ai tuoi dati quando usi l'applicazione.
      </p>

      <h2>In breve</h2>
      <ul>
        <li>Non chiediamo né conserviamo email, numeri di telefono o nomi reali.</li>
        <li>Non abbiamo un account: la tua identità è una coppia di chiavi crittografiche.</li>
        <li>Non usiamo cookie di tracciamento né strumenti di analisi di terze parti.</li>
        <li>I messaggi sono cifrati end-to-end: non possiamo leggerli.</li>
        <li>Non gestiamo un server centrale che riceve i tuoi dati.</li>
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
        dell'app (es. la sessione e le impostazioni).
      </p>

      <h2>I tuoi diritti (GDPR)</h2>
      <p>
        Poiché non deteniamo i tuoi dati su nostri server, gran parte dei dati è sotto il
        tuo diretto controllo sul dispositivo. Per i dati eventualmente presenti sui relay
        valgono le politiche dei rispettivi gestori. Per domande sul trattamento puoi
        contattarci all'indirizzo indicato di seguito.
      </p>

      <h2>Contatti</h2>
      <p>
        Per richieste relative alla privacy:{' '}
        <a href="mailto:privacy@flectos.com">privacy@flectos.com</a>.
      </p>
    </LegalLayout>
  )
}
