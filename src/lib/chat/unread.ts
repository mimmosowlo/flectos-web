// Principio unico dei "non letti" (separatore in chat E badge conteggio nella lista):
// tutto ciò che arriva DOPO il tuo ultimo messaggio INVIATO è non letto — inviare
// implica aver letto ciò che precede. Il confine è subito dopo l'ultimo isOwn.
// Funzioni PURE, condivise da ChatWindow (separatore) e chatStore/database (badge).

// Indice del primo messaggio non letto per il separatore in chat.
// - Se hai inviato e l'ultimo inviato è anche l'ultimo in assoluto → nessun non-letto (-1).
// - Se hai inviato → confine subito dopo l'ultimo isOwn.
// - Se non hai mai inviato → fallback al conteggio non-letti tracciato (badge corrente).
// -1 = nessun separatore.
export function firstUnreadFromLastSent(
  msgs: readonly { isOwn: boolean }[],
  initialUnreadCount: number
): number {
  if (msgs.length === 0) return -1
  let lastOwn = -1
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].isOwn) { lastOwn = i; break }
  }
  if (lastOwn >= 0) return lastOwn < msgs.length - 1 ? lastOwn + 1 : -1
  return initialUnreadCount > 0 ? Math.max(0, msgs.length - initialUnreadCount) : -1
}

// Numero di messaggi RICEVUTI dopo il tuo ultimo messaggio inviato — usato per il
// badge dei non letti nella lista conversazioni (ricalcolato dalla history al load,
// così il conteggio sopravvive ai reload e resta coerente col separatore).
// - Se l'ultimo inviato è l'ultimo in assoluto → 0.
// - Se non hai mai inviato → tutti i ricevuti sono non letti.
export function unreadCountFromLastSent(msgs: readonly { isOwn: boolean }[]): number {
  let lastOwn = -1
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].isOwn) { lastOwn = i; break }
  }
  let count = 0
  for (let i = lastOwn + 1; i < msgs.length; i++) {
    if (!msgs[i].isOwn) count++
  }
  return count
}
