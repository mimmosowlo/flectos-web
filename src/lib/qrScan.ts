// Lettura dei QR da un'immagine (fotogramma della fotocamera o foto scelta).
//
// Due livelli:
//  - `BarcodeDetector`, nativo e a costo zero, dove il browser lo offre
//    (Chrome Android, Chrome macOS);
//  - altrimenti jsQR, caricato SOLO al primo uso (iOS Safari, Firefox, Chrome
//    desktop Windows/Linux): pesa ~46 KB gzip e non deve stare nel bundle
//    iniziale, che ha meno di 2 KB di margine.
// Tutto resta sul dispositivo: nessun fotogramma lascia il browser.

/** Lato massimo dell'immagine analizzata: oltre rallenta senza leggere meglio. */
const MAX_SIDE = 800

type Source = HTMLVideoElement | HTMLImageElement | HTMLCanvasElement
export type QrDecoder = (source: Source) => Promise<string | null>

interface NativeDetector {
  detect(source: Source): Promise<{ rawValue: string }[]>
}
interface NativeDetectorCtor {
  new (opts: { formats: string[] }): NativeDetector
  getSupportedFormats?: () => Promise<string[]>
}

async function nativeDecoder(): Promise<QrDecoder | null> {
  const Ctor = (globalThis as { BarcodeDetector?: NativeDetectorCtor }).BarcodeDetector
  if (!Ctor) return null
  try {
    const formats = (await Ctor.getSupportedFormats?.()) ?? []
    if (!formats.includes('qr_code')) return null
    const detector = new Ctor({ formats: ['qr_code'] })
    return async (source) => {
      const found = await detector.detect(source)
      return found[0]?.rawValue ?? null
    }
  } catch {
    return null
  }
}

function sourceSize(source: Source): [number, number] {
  if (source instanceof HTMLVideoElement) return [source.videoWidth, source.videoHeight]
  if (source instanceof HTMLImageElement) return [source.naturalWidth, source.naturalHeight]
  return [source.width, source.height]
}

async function jsQrDecoder(): Promise<QrDecoder> {
  const { default: jsQR } = await import('jsqr')
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('2d canvas unavailable')
  return async (source) => {
    const [w, h] = sourceSize(source)
    if (!w || !h) return null
    const scale = Math.min(1, MAX_SIDE / Math.max(w, h))
    canvas.width = Math.round(w * scale)
    canvas.height = Math.round(h * scale)
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
    // attemptBoth: legge anche i QR chiari su fondo scuro (tema scuro).
    return jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' })?.data ?? null
  }
}

let shared: Promise<QrDecoder> | null = null

/** Il decodificatore migliore disponibile; creato una volta sola. */
export function getQrDecoder(): Promise<QrDecoder> {
  shared ??= nativeDecoder().then((d) => d ?? jsQrDecoder())
  shared.catch(() => { shared = null })
  return shared
}

/** Copia `source` ridotta a `MAX_SIDE` di lato massimo (null se vuota). */
function rimpicciolisci(source: Source): HTMLCanvasElement | null {
  const [w, h] = sourceSize(source)
  if (!w || !h) return null
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(w * scale)
  canvas.height = Math.round(h * scale)
  canvas.getContext('2d')?.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas
}

export interface FotoDeps {
  native: () => Promise<QrDecoder | null>
  jsqr: () => Promise<QrDecoder>
  rimpicciolisci: (source: Source) => Source | null
}

const FOTO_DEPS: FotoDeps = { native: nativeDecoder, jsqr: jsQrDecoder, rimpicciolisci }

/**
 * Legge il QR da una foto scelta. Una foto del telefono e' di 12 MP o piu':
 * il lettore nativo di Chrome Android puo' non trovare nulla a piena
 * risoluzione (QR piccolo nel fotogramma, moire' dello schermo) e jsQR
 * pure. Quindi piu' tentativi, dal piu' economico: nativo sull'originale,
 * nativo sulla copia ridotta, jsQR (che riduce da se').
 */
export async function decodeQrPhoto(img: HTMLImageElement, deps: FotoDeps = FOTO_DEPS): Promise<string | null> {
  const native = await deps.native()
  if (native) {
    const ridotta = deps.rimpicciolisci(img)
    for (const s of ridotta ? [img, ridotta] : [img]) {
      try {
        const text = await native(s)
        if (text) return text
      } catch { /* immagine rifiutata dal lettore nativo: prossimo tentativo */ }
    }
  }
  return (await deps.jsqr())(img)
}

/** Carica un file immagine in un <img> pronto da decodificare. */
export function loadImageFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => { URL.revokeObjectURL(url); resolve(img) }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('unreadable image')) }
    img.src = url
  })
}
