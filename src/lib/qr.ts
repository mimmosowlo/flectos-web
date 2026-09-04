/**
 * Generazione dei QR, con la libreria caricata solo al momento dell'uso.
 *
 * Esiste per una ragione di bundle, non di eleganza. `qrcode` pesa una ventina
 * di kB gzip e serve in cinque schermate di pagamento, nel pannello identità e
 * nel login NIP-46 — mai all'avvio. Ma basta UN import statico in un punto
 * qualsiasi del progetto perché finisca in un chunk sempre caricato, e da lì in
 * poi gli import dinamici di tutti gli altri non spostano più niente: il
 * bundler li risolve su quel chunk.
 *
 * È già successo — quattro import statici avevano annullato i tre dinamici, e
 * il build lo segnalava come INEFFECTIVE_DYNAMIC_IMPORT. Passare tutti da qui
 * è l'unico modo per non doverselo ricordare ogni volta.
 */

// `qrcode` è un modulo CommonJS: l'export sta sotto `default` solo nella forma
// che TypeScript dà all'IMPORT DINAMICO, non a `typeof import('qrcode')`.
// Derivare il tipo dalla funzione evita di scriverlo a mano e di sbagliarlo.
function caricaQrcode() {
  return import('qrcode')
}

// Una sola promessa condivisa: il modulo si scarica una volta anche se due
// componenti chiedono un QR insieme.
let modulo: ReturnType<typeof caricaQrcode> | null = null

function qrcode(): ReturnType<typeof caricaQrcode> {
  modulo ??= caricaQrcode()
  return modulo
}

/** QR come data URL, per un <img>. */
export async function qrDataUrl(text: string, width = 240): Promise<string> {
  const { default: QRCode } = await qrcode()
  return QRCode.toDataURL(text, { margin: 1, width })
}

export interface QrCanvasOptions {
  width?: number
  margin?: number
  color?: { dark: string; light: string }
}

/** QR disegnato su un canvas già presente nel DOM. */
export async function qrToCanvas(
  canvas: HTMLCanvasElement,
  text: string,
  options: QrCanvasOptions = {},
): Promise<void> {
  const { default: QRCode } = await qrcode()
  await QRCode.toCanvas(canvas, text, options)
}
