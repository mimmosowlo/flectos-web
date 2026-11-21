# Cronologia web e metadati locali

Dexie versione 6 aggiunge tre tabelle derivate e un indice `expiresAt` sui
messaggi. `messageMeta` conserva ID, conversazione, ordine temporale normalizzato,
flag proprio/fallito e ID gruppo; non conserva testo, anteprime o media in chiaro.
`conversationMeta` riferisce ultimo messaggio, ultimo inviato e confine non letti.
Il contenuto originale e i timestamp legacy non vengono riscritti dalla migrazione.

L'indice viene ricostruito in blocchi da 500, con checkpoint atomico nello stesso
commit. Il callback ready usa Dexie.vip per evitare di attendere la propria
apertura. Una ripresa non rilegge i blocchi già confermati. La prima apertura
deve comunque completare la ricostruzione: non è una migrazione a costo costante.

Le pagine usano `(conversationId,time,id)` e contengono al massimo 100 messaggi.
DM e gruppi condividono hook e virtualizzatore con altezze misurate, chiavi stabili
e overscan. La lettura dello storico non segue automaticamente i messaggi nuovi.
Ricerca e citazioni risolvono gli ID nella conversazione e aprono una finestra
intorno al risultato. Cambio identità e risposte asincrone obsolete sono filtrati.

I riepiloghi ordinari leggono metadati e un solo corpo per conversazione. Il
conteggio non letti usa l'intera conversazione, anche quando il confine è fuori
pagina. Prima del primo invio, il separatore conserva il fallback al badge della
sessione. Gli aggiornamenti salvano dati e metadati nello stesso commit; gli
aggiornamenti differiti restano overlay in memoria e sostituiscono il record
persistito nel calcolo, senza contarne due copie.

La pulizia delle scadenze usa l'indice dedicato in blocchi da 200 ID, anche fuori
pagina; ricontrolla il TTL nella transazione prima di cancellare e aggiorna il
riepilogo. Parte al caricamento della sidebar/chat e ogni 30 secondi a chat aperta.
Non è un processo in background quando l'app è chiusa.

La cache di consegna live mantiene 200 messaggi per massimo 12 conversazioni;
gli invii falliti persistiti sono interrogabili separatamente. Le scritture
differite in attesa della chiave, backup/ripristino, conversioni legacy e cronologia
delle chiamate non costituiscono un limite globale alla memoria del processo.
Il backup canonico resta versione 2. Le tabelle derivate vengono ricostruite e
non introducono nuovi dati nel formato di scambio.

Verifica finale: suite Vitest completa e Chromium con IndexedDB reale su 50.000
messaggi, controlli di paginazione, scadenze, cifratura, ripristino, scroll,
cambio identità e ripresa del checkpoint. Le fixture sono sintetiche e il browser
blocca richieste esterne. Tempi e numero di righe montate dipendono dall'ambiente;
non sono una garanzia di latenza o memoria su ogni dispositivo.
