import { LegalLayout } from './LegalLayout'

// BOZZA da rivedere. Non è consulenza legale: adattare a giurisdizione, licenza
// reale del progetto ed eventuale entità che pubblica il servizio.
export function TermsPage() {
  return (
    <LegalLayout title="Termini di servizio" lastUpdated="giugno 2026">
      <p>
        Usando Flectos accetti questi termini. Flectos è un software libero fornito
        <strong> così com'è</strong>, senza un'azienda che gestisca i tuoi dati o garantisca
        un servizio continuativo. Leggi con attenzione: la responsabilità della tua chiave
        e dei tuoi messaggi è tua.
      </p>

      <h2>Cos'è Flectos</h2>
      <p>
        Flectos è un'interfaccia (client) per il protocollo decentralizzato Nostr. Non è un
        servizio centralizzato: non hostiamo i tuoi messaggi e non controlliamo i relay su
        cui transitano. Flectos ti mette in condizione di usare la rete Nostr in modo
        cifrato e privato.
      </p>

      <h2>La tua chiave, la tua responsabilità</h2>
      <ul>
        <li>La chiave privata è l'unico modo per accedere al tuo account: custodiscila tu.</li>
        <li>Se la perdi, <strong>non è recuperabile</strong> e perderai l'accesso ai messaggi.</li>
        <li>Se viene compromessa, chi la possiede può impersonarti e leggere i tuoi messaggi.</li>
      </ul>

      <h2>Uso accettabile</h2>
      <p>
        Ti impegni a non usare Flectos per attività illecite, per molestare altri utenti o
        per diffondere contenuti vietati dalla legge applicabile. Sei l'unico responsabile
        dei contenuti che pubblichi e invii.
      </p>

      <h2>Relay di terze parti</h2>
      <p>
        I messaggi transitano su relay gestiti da soggetti indipendenti, con proprie regole
        e disponibilità. Flectos non garantisce la consegna, la persistenza o la
        disponibilità dei relay e non risponde del loro operato.
      </p>

      <h2>Assenza di garanzie</h2>
      <p>
        Il software è fornito "così com'è", senza garanzie di alcun tipo. Nei limiti
        consentiti dalla legge, Flectos e i suoi autori non sono responsabili per perdita di
        dati, di chiavi o di messaggi, né per danni derivanti dall'uso o dall'impossibilità
        d'uso dell'applicazione.
      </p>

      <h2>Software libero</h2>
      <p>
        Flectos è open source, rilasciato sotto licenza <strong>MIT</strong>. Il codice è
        pubblico e verificabile; puoi consultarlo, controllarlo e contribuire su{' '}
        <a href="https://github.com/mimmosowlo/flectos-web" target="_blank" rel="noopener noreferrer">GitHub</a>.
      </p>

      <h2>Modifiche ai termini</h2>
      <p>
        Questi termini possono essere aggiornati. L'uso continuato dell'applicazione dopo una
        modifica costituisce accettazione della versione aggiornata.
      </p>
    </LegalLayout>
  )
}
