import { useEffect, useState, useRef } from 'react'
import { Icon } from '../ui/Icon'
import { t, useTranslation } from '../../i18n'
import { prefersReducedMotion } from '../../hooks/usePresence'
import type { Messaggio } from '../../i18n/messaggio'

interface Props {
  onRecordingComplete: (file: File) => void
  /** Notifica un errore leggibile (permesso negato, niente mic, non supportato…). */
  onError?: (messaggio: Messaggio) => void
  /** Notifica il genitore quando inizia/finisce la registrazione per evitare overflow su mobile. */
  onRecordingChange?: (recording: boolean) => void
}

// Traduce l'errore di getUserMedia/MediaRecorder in un messaggio per l'utente. I
// messaggi vivono nel dizionario: qui resta solo la MAPPATURA fra nome
// dell'errore e testo, che è la cosa che i test devono difendere. I
// nomi seguono la spec (NotAllowedError, NotFoundError, …); il default copre i casi
// non standard (WebView, TypeError da mediaDevices assente).
export function micErrorMessage(err: unknown): string {
  const name = typeof err === 'object' && err && 'name' in err ? (err as { name?: string }).name : undefined
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return t('chat.mic.denied')
    case 'NotFoundError':
    case 'OverconstrainedError':
      return t('chat.mic.notFound')
    case 'NotReadableError':
      return t('chat.mic.busy')
    default:
      return t('chat.mic.unsupported')
  }
}

export function VoiceRecorder({ onRecordingComplete, onError, onRecordingChange }: Props) {
  const [isRecording, setIsRecording] = useState(false)
  const [isPaused, setIsPaused] = useState(false)
  const [canPause, setCanPause] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const mediaRecorder = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const barRefs = useRef<(HTMLSpanElement | null)[]>([])
  const isStarting = useRef(false)
  // Ogni registrazione ha il SUO stato. Con flag condivisi, "Annulla" seguito
  // subito da una nuova registrazione faceva leggere alla fermata della vecchia
  // il flag già riazzerato dalla nuova: partiva la registrazione annullata, e il
  // suo `onstop` spegneva il microfono di quella appena cominciata.
  // `scarta` = alla fermata NON si invia niente ("Annulla" o componente smontato).
  const sessione = useRef<{ scarta: boolean } | null>(null)
  const montato = useRef(true)
  // `useTranslation` e non il `t` importato: l'etichetta del pulsante viene
  // DISEGNATA, quindi deve cambiare quando cambia la lingua, senza ricaricare.
  // Il `t` del modulo resta per `micErrorMessage`, che gira dentro un catch e
  // non disegna niente.
  const { t: tr } = useTranslation()

  const spegniMicrofono = () => {
    streamRef.current?.getTracks().forEach(t => t.stop())
    streamRef.current = null
  }

  const onRecordingChangeRef = useRef(onRecordingChange)
  onRecordingChangeRef.current = onRecordingChange

  // Smontaggio (cambio chat, chiusura del pannello) durante una registrazione:
  // prima il microfono restava acceso finché la pagina restava aperta, e la
  // registrazione partiva poi verso chissà quale chat. Si scarta e si spegne.
  useEffect(() => {
    onRecordingChangeRef.current?.(isRecording)
  }, [isRecording])

  useEffect(() => {
    montato.current = true
    return () => {
      montato.current = false
      if (sessione.current) sessione.current.scarta = true
      const mr = mediaRecorder.current
      if (mr && mr.state !== 'inactive') mr.stop()
      spegniMicrofono()
      onRecordingChangeRef.current?.(false)
    }
  }, [])

  // Cronometro visibile: avanza solo quando non è in pausa.
  useEffect(() => {
    if (!isRecording || isPaused) return
    const id = setInterval(() => setSeconds(s => s + 1), 1000)
    return () => clearInterval(id)
  }, [isRecording, isPaused])

  // Live 12-bar audio level visualizer via Web Audio AnalyserNode (zero React re-renders per frame).
  useEffect(() => {
    if (!isRecording || isPaused || !streamRef.current || prefersReducedMotion()) {
      for (const bar of barRefs.current) {
        if (bar) bar.style.transform = 'scaleY(0.22)'
      }
      return
    }
    const AudioCtx = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return
    let ctx: AudioContext | null = null
    let source: MediaStreamAudioSourceNode | null = null
    let rafId = 0
    try {
      ctx = new AudioCtx()
      source = ctx.createMediaStreamSource(streamRef.current)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 64
      analyser.smoothingTimeConstant = 0.72
      source.connect(analyser)
      const bins = new Uint8Array(analyser.frequencyBinCount)
      const tick = () => {
        analyser.getByteFrequencyData(bins)
        for (let i = 0; i < 12; i++) {
          const bar = barRefs.current[i]
          if (!bar) continue
          const sample = bins[Math.min(bins.length - 1, i + 1)] ?? 0
          const scale = 0.18 + (sample / 255) * 0.82
          bar.style.transform = `scaleY(${scale.toFixed(3)})`
        }
        rafId = window.requestAnimationFrame(tick)
      }
      rafId = window.requestAnimationFrame(tick)
    } catch {
      if (ctx) void ctx.close().catch(() => {})
      return
    }
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId)
      try { source?.disconnect() } catch { /* ignore */ }
      if (ctx) void ctx.close().catch(() => {})
    }
  }, [isRecording, isPaused])

  const stop = () => {
    if (!mediaRecorder.current || mediaRecorder.current.state === 'inactive') return
    mediaRecorder.current.stop()
    setIsRecording(false)
    setIsPaused(false)
    setCanPause(false)
  }

  const togglePause = () => {
    const mr = mediaRecorder.current
    if (!mr) return
    try {
      if (mr.state === 'recording' && typeof mr.pause === 'function') {
        mr.pause()
        setIsPaused(true)
      } else if (mr.state === 'paused' && typeof mr.resume === 'function') {
        mr.resume()
        setIsPaused(false)
      }
    } catch {
      setCanPause(false)
    }
  }

  const cancel = () => {
    if (sessione.current) sessione.current.scarta = true
    stop()
  }

  const start = async () => {
    if (isStarting.current || isRecording) return
    // Feature-detection: secure context assente o browser che non espone le API
    // (vecchi WebView) → messaggio esplicito invece di un TypeError silenzioso.
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onError?.({ chiave: 'chat.mic.notSupported' })
      return
    }
    isStarting.current = true
    const questa = { scarta: false }
    sessione.current = questa
    let stream: MediaStream | undefined
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      // Smontato mentre il browser chiedeva il permesso: il flusso è arrivato
      // tardi e nessuno lo spegnerebbe più.
      if (!montato.current) {
        stream.getTracks().forEach(t => t.stop())
        return
      }
      streamRef.current = stream

      // Rilevamento progressivo mimeType, Safari non supporta webm
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : ''

      const mr = new MediaRecorder(stream, mimeType ? { mimeType } : {})
      const parti: Blob[] = []
      const flusso = stream

      mr.ondataavailable = (e) => {
        if (e.data.size > 0) parti.push(e.data)
      }

      mr.onstop = () => {
        // Si spegne il PROPRIO flusso, non quello di una registrazione successiva.
        flusso.getTracks().forEach(t => t.stop())
        if (streamRef.current === flusso) streamRef.current = null
        if (questa.scarta) return
        // Leggi il mimeType REALE dal recorder (non quello dichiarato nel costruttore)
        // Su Safari con mimeType='' il browser sceglie audio/mp4 internamente
        const realType = mr.mimeType || mimeType || 'audio/mp4'
        const ext = realType.includes('mp4') ? 'mp4'
                  : realType.includes('ogg') ? 'ogg'
                  : 'webm'
        const blob = new Blob(parti, { type: realType })
        onRecordingComplete(new File([blob], `voice-${Date.now()}.${ext}`, { type: realType }))
      }

      mr.start()
      mediaRecorder.current = mr
      setSeconds(0)
      setIsPaused(false)
      setCanPause(typeof mr.pause === 'function' && typeof mr.resume === 'function')
      setIsRecording(true)
    } catch (err) {
      stream?.getTracks().forEach(t => t.stop())
      streamRef.current = null
      console.error('MediaRecorder errore:', err)
      onError?.({ testo: micErrorMessage(err) })
    } finally {
      isStarting.current = false
    }
  }

  const handleClick = () => {
    if (isRecording) {
      stop()
    } else {
      start()
    }
  }

  const durata = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

  return (
    <>
      {isRecording && (
        <>
          <button
            type="button"
            onClick={cancel}
            className="w-10 h-10 touch:w-11 touch:h-11 rounded-full flex items-center justify-center shrink-0 text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated press-scale transition-colors"
            aria-label={tr('chat.voice.cancel')}
            title={tr('chat.voice.cancel')}
          >
            <Icon name="close" className="w-5 h-5" />
          </button>
          {canPause && (
            <button
              type="button"
              onClick={togglePause}
              className="w-10 h-10 touch:w-11 touch:h-11 rounded-full flex items-center justify-center shrink-0 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-elevated press-scale transition-colors"
              aria-label={tr(isPaused ? 'chat.voice.resume' : 'chat.voice.pause')}
              title={tr(isPaused ? 'chat.voice.resume' : 'chat.voice.pause')}
            >
              <Icon name={isPaused ? 'play' : 'pause'} className="w-4 h-4" />
            </button>
          )}
          <div
            aria-hidden="true"
            className="flex items-center gap-[2px] sm:gap-[3px] h-7 px-2 sm:px-2.5 self-center rounded-full bg-red-500/10 dark:bg-red-500/15 border border-red-500/20"
          >
            {Array.from({ length: 12 }, (_, i) => (
              <span
                key={i}
                ref={(el) => { barRefs.current[i] = el }}
                className={`w-[3px] h-4 rounded-full bg-red-500 dark:bg-red-400 origin-center transition-transform duration-75 ${i >= 8 ? 'hidden sm:block' : ''}`}
                style={{ transform: 'scaleY(0.22)' }}
              />
            ))}
          </div>
          <span
            className={`text-sm tabular-nums shrink-0 self-center ${
              isPaused ? 'text-amber-700 dark:text-amber-300' : 'text-red-600 dark:text-red-400'
            }`}
            role="timer"
            aria-label={tr('chat.voice.elapsed', { time: durata })}
          >
            {durata}
          </span>
        </>
      )}
      <span className="relative inline-flex shrink-0">
        {isRecording && !isPaused && (
          <span
            aria-hidden="true"
            className="motion-call-ripple pointer-events-none absolute inset-0 rounded-full border-2 border-red-500/60"
          />
        )}
        <button
          type="button"
          onClick={handleClick}
          className={`relative w-10 h-10 touch:w-11 touch:h-11 rounded-full press-scale transition-colors flex items-center justify-center shrink-0 ${
            isRecording
              ? isPaused
                ? 'bg-red-600 text-white'
                : 'bg-red-500 text-white shadow-sm'
              : 'bg-gray-100 dark:bg-amoled-elevated text-gray-500 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-amoled-muted'
          }`}
          aria-label={isRecording ? tr('chat.voice.stop') : tr('chat.voice.record')}
        >
          <Icon name="mic" className="w-5 h-5" />
        </button>
      </span>
    </>
  )
}
