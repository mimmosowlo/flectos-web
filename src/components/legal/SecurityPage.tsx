import { LegalLayout } from './LegalLayout'

// Politica di divulgazione delle vulnerabilità, referenziata da
// /.well-known/security.txt (campo `Policy:`, RFC 9116).
//
// BOZZA da rivedere prima della pubblicazione: è un impegno PUBBLICO, e i tempi
// dichiarati qui vanno scelti da chi poi deve rispettarli. Sono stati tenuti
// volutamente prudenti — "entro" e non "in", nessun premio promesso — perché una
// scadenza mancata su questa pagina vale più di una non scritta.
export function SecurityPage() {
  return (
    <LegalLayout title="Segnalare una vulnerabilità" lastUpdated="settembre 2026">
      <p>
        Se hai trovato un problema di sicurezza in Flectos, vogliamo saperlo. Questa
        pagina dice come segnalarlo, cosa aspettarti e cosa ti chiediamo di non fare.
        È il documento a cui punta il campo <code>Policy</code> del nostro{' '}
        <a href="/.well-known/security.txt">security.txt</a>.
      </p>

      <h2>Come segnalare</h2>
      <p>
        Scrivi a <a href="mailto:security@flectos.com">security@flectos.com</a>. Se
        preferisci, puoi contattarci su Nostr con un messaggio cifrato: in quel caso
        il contenuto non passa da nessuna casella di posta.
      </p>
      <p>
        Aiuta molto ricevere: cosa hai osservato, i passi per riprodurlo, la versione
        o il commit, la piattaforma (web o Android), e l'impatto che ritieni abbia.
        Un proof-of-concept minimo vale più di una descrizione lunga.
      </p>

      <h2>Cosa aspettarti</h2>
      <ul>
        <li>Una conferma di ricezione entro <strong>5 giorni lavorativi</strong>.</li>
        <li>
          Una prima valutazione — se lo consideriamo un problema, e quanto grave — entro{' '}
          <strong>15 giorni</strong> dalla conferma.
        </li>
        <li>
          Aggiornamenti mentre lavoriamo alla correzione, e un avviso quando è
          pubblicata.
        </li>
        <li>
          Il credito pubblico nel commit o nelle note di rilascio, se lo desideri. Puoi
          anche chiedere di restare anonimo.
        </li>
      </ul>
      <p>
        Flectos è un progetto piccolo e <strong>non ha un programma di ricompense</strong>:
        non offriamo denaro per le segnalazioni. Preferiamo dirlo qui piuttosto che
        lasciartelo scoprire dopo.
      </p>

      <h2>Divulgazione</h2>
      <p>
        Ti chiediamo di darci un margine ragionevole per correggere prima di rendere
        pubblico il dettaglio — indicativamente <strong>90 giorni</strong>, meno se il
        problema è già sfruttato o se la correzione esce prima. Se non ti rispondiamo
        entro i tempi scritti sopra, considerati libero di pubblicare: il silenzio è un
        nostro problema, non un vincolo per te.
      </p>
      <p>
        Il codice è pubblico e le correzioni si vedono nei commit: quando una
        segnalazione porta a un cambiamento, il messaggio di commit descrive il
        problema per esteso.
      </p>

      <h2>Cosa ti chiediamo di non fare</h2>
      <ul>
        <li>
          Non accedere, modificare o cancellare dati di altre persone. Se durante una
          prova ti imbatti in dati altrui, fermati e diccelo.
        </li>
        <li>Non degradare il servizio: niente test di carico o denial-of-service.</li>
        <li>Niente ingegneria sociale verso utenti o collaboratori, né accesso fisico.</li>
        <li>
          Prova sulla tua identità e sui tuoi dati. Creare un account di prova è
          gratuito e istantaneo.
        </li>
      </ul>
      <p>
        Se rispetti queste condizioni, non intraprenderemo azioni legali nei tuoi
        confronti per la ricerca svolta, e considereremo la segnalazione fatta in buona
        fede.
      </p>

      <h2>Cosa rientra</h2>
      <p>
        Il client web (<a href="https://flectos.com">flectos.com</a>), l'app Android, e
        i servizi che gestiamo noi sotto <code>flectos.com</code> — identificatori
        NIP-05, storage Blossom, inbox relay, gateway delle notifiche.
      </p>

      <h2>Cosa non rientra</h2>
      <ul>
        <li>
          I <strong>relay Nostr di terzi</strong>. Sono servizi indipendenti che non
          controlliamo: vanno segnalati a chi li gestisce.
        </li>
        <li>
          Le <strong>proprietà note del protocollo</strong> Nostr, per esempio il fatto
          che i metadati di un evento siano visibili ai relay a cui viene pubblicato.
          Se pensi che stiamo esponendo più del necessario, però, quello ci interessa.
        </li>
        <li>
          I risultati di scanner automatici senza un impatto dimostrato, e le
          segnalazioni che riguardano solo la configurazione di header o versioni di
          librerie senza uno sfruttamento concreto.
        </li>
      </ul>
    </LegalLayout>
  )
}
