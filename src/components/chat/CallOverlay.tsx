import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../ui/Icon'
import { Avatar } from '../ui/Avatar'
import { useDialogFocus } from '../ui/useDialogFocus'
import { useCallStore } from '../../store/callStore'
import { useProfileStore } from '../../store/profileStore'
import { useSettingsStore } from '../../store/settingsStore'
import { usePeerName } from './usePeerName'
import { applySink, useAudioOutput } from '../../lib/calls/useAudioOutput'
import { useCallWakeLock } from '../../lib/calls/wakeLock'
import { useTranslation } from '../../i18n'

// Schermata della chiamata in corso: video, stato, controlli.
//
// Compare per le chiamate in uscita fin dallo squillo e per quelle in entrata
// dal momento in cui si accetta. Lo squillo entrante è invece IncomingCallModal.

/** Quanto resta sullo schermo l'avviso "ha attivato la fotocamera". */
const AVVISO_VIDEO_MS = 4000

/**
 * Segnala che il peer ha appena acceso la sua fotocamera.
 *
 * Serve perché il video è unilaterale: lui accende, noi riceviamo, e senza un
 * avviso il layout cambierebbe da solo senza che nessuno abbia detto perché.
 * La NOSTRA fotocamera resta spenta, non c'è niente da autorizzare, solo da
 * sapere.
 */
function useAvvisoVideoPeer(remoteVideo: boolean, nome: string): string | null {
  const { t } = useTranslation()
  const [avviso, setAvviso] = useState(false)
  const precedente = useRef(remoteVideo)
  useEffect(() => {
    // Solo sul fronte di salita: allo spegnimento il layout torna all'avatar e
    // si spiega da sé.
    if (remoteVideo && !precedente.current) {
      setAvviso(true)
      const timer = setTimeout(() => setAvviso(false), AVVISO_VIDEO_MS)
      precedente.current = remoteVideo
      return () => clearTimeout(timer)
    }
    precedente.current = remoteVideo
  }, [remoteVideo])
  // Il testo si compone al RENDER e non nello stato: salvando la frase,
  // cambiando lingua resterebbe congelata in quella di quando è comparsa.
  return avviso ? t('calls.overlay.peerCameraOn', { name: nome }) : null
}

/** Il timer parte da quando la chiamata è connessa, non da quando è iniziata. */
function useElapsed(active: boolean): number {
  const [sec, setSec] = useState(0)
  useEffect(() => {
    if (!active) {
      setSec(0)
      return
    }
    const start = Date.now()
    const iv = setInterval(() => setSec(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(iv)
  }, [active])
  return sec
}

function formatElapsed(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

/** `srcObject` non è un attributo HTML: va assegnato via ref, non in JSX. */
function Video({ stream, muted, className, sinkId }: { stream: MediaStream | null; muted?: boolean; className?: string; sinkId?: string }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.srcObject = stream
    // Su iOS Safari l'attributo autoPlay può non partire dopo l'assegnazione asincrona di srcObject.
    if (stream) void el.play().catch(() => {})
  }, [stream])
  // In videochiamata l'audio remoto esce da QUESTO elemento, non da un <audio>
  // separato: se l'uscita si applicasse solo lì, cambiarla non avrebbe effetto
  // proprio nelle chiamate dove si usano più spesso le cuffie.
  useEffect(() => {
    if (!muted) void applySink(ref.current, sinkId ?? '')
  }, [sinkId, stream, muted])
  return <video ref={ref} autoPlay playsInline muted={muted} className={className} />
}

/**
 * Riproduzione dell'audio remoto nelle chiamate VOCALI, dove non esiste alcun
 * <video> a farlo. Senza questo elemento la chiamata si connette e non si sente
 * nulla, guasto silenzioso e difficile da attribuire.
 */
function RemoteAudio({ stream, sinkId }: { stream: MediaStream | null; sinkId?: string }) {
  const ref = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.srcObject = stream
    if (stream) void el.play().catch(() => {})
  }, [stream])
  useEffect(() => {
    void applySink(ref.current, sinkId ?? '')
  }, [sinkId, stream])
  return <audio ref={ref} autoPlay />
}

/**
 * Scelta dell'uscita audio (cuffie, casse, monitor…).
 *
 * Si sceglie fra le uscite che il BROWSER elenca, non fra capsula e
 * altoparlante: quelle compaiono solo se il sistema decide di esporle. Su
 * Chrome Android l'API non esiste affatto, quindi lì il controllo non c'è; su
 * Safari 18.4+ (iOS compreso) esiste, e cosa contenga l'elenco lo decide iOS.
 * Vedi la tabella in lib/calls/useAudioOutput.ts.
 *
 * SPARISCE dove non è supportato, invece di mostrarsi disabilitato: un pulsante
 * inerte prometterebbe qualcosa che non manteniamo. E compare solo con più di
 * un'uscita, con una sola non c'è niente da scegliere.
 */
function AudioOutputPicker({ uscita }: { uscita: ReturnType<typeof useAudioOutput> }) {
  const { t } = useTranslation()
  const [aperto, setAperto] = useState(false)
  if (!uscita.supported || uscita.devices.length < 2) return null

  return (
    <div className="relative">
      <button
        onClick={() => setAperto((v) => !v)}
        title={t('calls.overlay.audioDevice')}
        aria-label={t('calls.overlay.chooseAudio')}
        aria-expanded={aperto}
        className="w-12 h-12 rounded-full flex items-center justify-center press-scale transition-colors bg-white/10 text-white hover:bg-white/20"
      >
        <Icon name="devices" className="w-5 h-5" />
      </button>

      {aperto && (
        <div
          className="motion-popover-in origin-bottom absolute bottom-full mb-2 left-1/2 -translate-x-1/2 min-w-[13rem] max-w-[16rem] rounded-xl bg-gray-900/95 dark:bg-amoled-surface/95 backdrop-blur-md border border-white/15 shadow-modal-dark py-1 z-10"
          role="menu"
        >
          {uscita.devices.map((d, i) => (
            <button
              key={d.deviceId || `out-${i}`}
              role="menuitemradio"
              aria-checked={uscita.selected === d.deviceId}
              onClick={() => {
                uscita.select(d.deviceId)
                setAperto(false)
              }}
              className="w-full text-left px-3 py-2 text-sm text-white hover:bg-white/10 flex items-center gap-2"
            >
              <span className="w-4 shrink-0">{uscita.selected === d.deviceId ? '✓' : ''}</span>
              {/* L'etichetta è vuota finché il browser non ha i permessi media:
                  durante una chiamata li abbiamo, ma il ripiego serve comunque. */}
              <span className="truncate">{d.label || t('calls.overlay.outputN', { n: i + 1 })}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** Shell dialog a schermo intero con focus trap (senza chiusura su Esc). */
function CallDialogShell({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useDialogFocus(ref)
  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      tabIndex={-1}
      className="motion-backdrop-in fixed inset-0 desktop-below-titlebar z-[60] bg-[#07050c] dark:bg-amoled-bg bg-[radial-gradient(65%_55%_at_50%_42%,rgba(124,58,237,0.22),transparent_70%)] flex flex-col focus:outline-none"
    >
      {children}
    </div>
  )
}

export function CallOverlay() {
  const { t } = useTranslation()
  const status = useCallStore((s) => s.status)
  const direction = useCallStore((s) => s.direction)
  const peerPubkey = useCallStore((s) => s.peerPubkey)
  const videoCallsEnabled = useSettingsStore((s) => s.videoCallsEnabled)
  const localStream = useCallStore((s) => s.localStream)
  const remoteStream = useCallStore((s) => s.remoteStream)
  const micMuted = useCallStore((s) => s.micMuted)
  const localVideo = useCallStore((s) => s.localVideo)
  const cameraFacing = useCallStore((s) => s.cameraFacing)
  const remoteVideoInArrivo = useCallStore((s) => s.remoteVideo)
  const videoBusy = useCallStore((s) => s.videoBusy)
  const relayActive = useCallStore((s) => s.relayActive)
  const addressExposed = useCallStore((s) => s.addressExposed)
  const errore = useCallStore((s) => s.error)
  const dismissError = useCallStore((s) => s.dismissError)
  const hangup = useCallStore((s) => s.hangup)
  const toggleMic = useCallStore((s) => s.toggleMic)
  const toggleCamera = useCallStore((s) => s.toggleCamera)
  const switchCamera = useCallStore((s) => s.switchCamera)
  const profile = useProfileStore((s) => (peerPubkey ? s.profiles[peerPubkey] : undefined))
  const nome = usePeerName(peerPubkey)
  const [minimized, setMinimized] = useState(false)
  const [hasMultipleCameras, setHasMultipleCameras] = useState(false)

  const connected = status === 'connected'
  const elapsed = useElapsed(connected)

  const visibile =
    peerPubkey != null &&
    (status === 'connecting' || status === 'connected' || (status === 'offering' && direction === 'out'))

  // Il layout segue chi manda video ADESSO, non come la chiamata è cominciata:
  // una vocale può diventare video a metà, e viceversa. `callType` resta il tag
  // del 25050 e non descrive più lo stato corrente, quindi qui non compare.
  //
  // Spegnere resta sempre possibile, anche se le videochiamate sono state
  // disattivate nelle impostazioni a fotocamera già accesa: togliere il bottone
  // lascerebbe l'utente senza modo di chiudere la propria fotocamera.
  const videoAmmesso = videoCallsEnabled || localVideo
  // Con le videochiamate spente il video del peer NON si mostra. Il filtro
  // esiste già sull'offer entrante (callStore), ma lì copre solo le chiamate
  // NATE video: chi accende la fotocamera a metà lo aggirava. L'impostazione
  // spegne la funzione, non solo il pulsante.
  //
  // Il media continua ad arrivare, rifiutarlo davvero vorrebbe dire portare il
  // nostro transceiver a inactive, ma non finisce sullo schermo, e senza
  // nemmeno l'avviso: annunciare una fotocamera accesa che poi non si vede
  // sarebbe indicare qualcosa di invisibile.
  const remoteVideo = remoteVideoInArrivo && videoCallsEnabled

  // Prima del return anticipato: gli hook si chiamano sempre, e questi
  // dipendono solo da valori già calcolati sopra.
  const uscita = useAudioOutput(visibile)
  const avvisoVideo = useAvvisoVideoPeer(remoteVideo, nome)
  // Lo schermo resta acceso per tutta la chiamata: è l'unica difesa web contro
  // la sospensione del microfono quando il telefono si blocca (vedi wakeLock.ts).
  useCallWakeLock(visibile)

  useEffect(() => {
    if (!visibile) setMinimized(false)
  }, [visibile, peerPubkey])

  // Mostra il tasto "Cambia fotocamera" solo se il dispositivo espone 2+ camere.
  useEffect(() => {
    if (!visibile || !localVideo || !navigator.mediaDevices?.enumerateDevices) {
      setHasMultipleCameras(false)
      return
    }
    let cancelled = false
    navigator.mediaDevices
      .enumerateDevices()
      .then((devices) => {
        if (cancelled) return
        setHasMultipleCameras(devices.filter((d) => d.kind === 'videoinput').length >= 2)
      })
      .catch(() => {
        if (!cancelled) setHasMultipleCameras(false)
      })
    return () => {
      cancelled = true
    }
  }, [visibile, localVideo])

  if (!visibile) return null

  const stato =
    status === 'offering'
      ? t('calls.overlay.ringing')
      : status === 'connecting'
      ? t('calls.overlay.connecting')
      : formatElapsed(elapsed)

  return createPortal(
    <>
      {/* Audio remoto sempre montato per tutta la durata della chiamata,
          anche quando l'overlay viene ridotto a barra compatta. */}
      <RemoteAudio stream={remoteStream} sinkId={uscita.selected} />

      {minimized ? (
        <div
          role="region"
          aria-label={nome}
          className="motion-toast-in fixed left-1/2 -translate-x-1/2 z-[60] w-[calc(100%-1.5rem)] max-w-md rounded-2xl bg-emerald-600/95 dark:bg-emerald-700/95 backdrop-blur-md text-white shadow-modal-dark border border-white/15 flex items-center gap-2 px-3 py-2"
          style={{ top: 'calc(var(--desktop-titlebar-h, 0px) + 0.5rem + env(safe-area-inset-top, 0px))' }}
        >
          <button
            type="button"
            onClick={() => setMinimized(false)}
            title={t('calls.overlay.expand')}
            aria-label={t('calls.overlay.expand')}
            className="flex-1 min-w-0 flex items-center gap-2.5 text-left"
          >
            <span className="w-2.5 h-2.5 rounded-full bg-white animate-pulse shrink-0" />
            <span className="text-sm font-medium truncate">{nome}</span>
            <span className="text-xs text-white/85 tabular-nums shrink-0">{stato}</span>
          </button>
          <button
            type="button"
            onClick={toggleMic}
            title={micMuted ? t('calls.overlay.micOn') : t('calls.overlay.micOff')}
            aria-label={micMuted ? t('calls.overlay.micOn') : t('calls.overlay.micOff')}
            aria-pressed={micMuted}
            className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 press-scale transition-colors ${
              micMuted ? 'bg-white text-gray-900' : 'bg-white/15 text-white hover:bg-white/25'
            }`}
          >
            <Icon name="mic" className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => void hangup()}
            title={t('calls.overlay.hangup')}
            aria-label={t('calls.overlay.hangup')}
            className="w-9 h-9 rounded-full bg-red-500 hover:bg-red-600 text-white flex items-center justify-center shrink-0 press-scale transition-colors"
          >
            <Icon name="phoneOff" className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <CallDialogShell label={nome}>
          {/* I guasti locali durante una chiamata vanno mostrati QUI. Il banner
              acceso in ChatWindow esiste da prima, ma l'overlay copre la chat: un
              errore emesso a chiamata in corso (fotocamera che non si accende,
              microfono perso) finiva scritto sotto uno schermo intero, cioè mai
              letto. */}
          {errore && (
            <div
              role="alert"
              className="shrink-0 px-4 py-2 bg-red-950/80 border-b border-red-900/60 flex items-center justify-between gap-2"
              style={{ paddingTop: 'calc(0.5rem + env(safe-area-inset-top, 0px))' }}
            >
              <p className="text-xs text-red-200">{errore}</p>
              <button
                onClick={dismissError}
                aria-label={t('chat.dismissError')}
                className="shrink-0 text-red-300 hover:text-red-100 transition-colors"
              >
                <Icon name="close" className="w-4 h-4" />
              </button>
            </div>
          )}
          {/* Area video / avatar */}
          <div className="relative flex-1 min-h-0 flex items-center justify-center">
            {/* Il grande è il video DEL PEER: si mostra se sta mandando lui, non se
                stiamo mandando noi. Con la nostra fotocamera accesa e la sua spenta
                resta l'avatar, ed è giusto, non c'è niente di suo da guardare. */}
            {/* muted sul <video> remoto: l'audio esce sempre da <RemoteAudio> qui
                sopra, così accendere o spegnere il video a metà chiamata o ridurre
                l'overlay non interrompe l'audio né incappa nelle policy autoplay di Safari. */}
            {remoteVideo && remoteStream ? (
              <Video stream={remoteStream} muted className="w-full h-full object-contain bg-black" />
            ) : (
              <div className="flex flex-col items-center gap-5">
                <div className="relative flex items-center justify-center">
                  {!connected && (
                    <>
                      <span
                        aria-hidden="true"
                        className="motion-call-ripple pointer-events-none absolute inset-0 rounded-full border-2 border-purple-400/55"
                      />
                      <span
                        aria-hidden="true"
                        className="motion-call-ripple pointer-events-none absolute inset-0 rounded-full border-2 border-purple-400/40"
                        style={{ animationDelay: '0.7s' }}
                      />
                    </>
                  )}
                  <div
                    className={`relative rounded-full transition-shadow duration-500 ${
                      connected ? 'ring-2 ring-purple-400/45 shadow-[0_0_38px_rgba(124,58,237,0.38)]' : ''
                    }`}
                  >
                    <Avatar pubkey={peerPubkey} picture={profile?.picture} name={nome} size="lg" />
                  </div>
                </div>
                <p className="text-lg font-semibold text-white break-all px-6 text-center">{nome}</p>
              </div>
            )}

            {localVideo && localStream && (
              <div className="motion-pop-in absolute bottom-4 right-4 max-w-[8rem] max-h-[10rem] rounded-2xl overflow-hidden border border-white/25 shadow-2xl bg-black">
                {/* muted sul proprio video: senza, si sente l'eco della propria voce.
                    Specchiatura orizzontale solo per la camera frontale; object-contain
                    adatta il PiP sia a webcam orizzontali sia a telefoni ruotati. */}
                <Video
                  stream={localStream}
                  muted
                  className={`block max-w-[8rem] max-h-[10rem] w-auto h-auto object-contain ${cameraFacing === 'user' ? '-scale-x-100' : ''}`}
                />
              </div>
            )}

            <button
              type="button"
              onClick={() => setMinimized(true)}
              title={t('calls.overlay.minimize')}
              aria-label={t('calls.overlay.minimize')}
              className="absolute left-4 z-10 w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors"
              style={{ top: errore ? '0.75rem' : 'calc(0.75rem + env(safe-area-inset-top, 0px))' }}
            >
              <Icon name="chevronDown" className="w-5 h-5" />
            </button>

            <div
              className="absolute left-0 right-0 flex flex-col items-center gap-1.5 pointer-events-none px-16"
              style={{ top: errore ? '1rem' : 'calc(1rem + env(safe-area-inset-top, 0px))' }}
            >
              {remoteVideo && remoteStream && (
                <p className="text-sm font-medium text-white/90 break-all px-6 text-center">{nome}</p>
              )}
              <p className="text-xs text-white/70 tabular-nums">{stato}</p>
              {avvisoVideo && (
                <p role="status" className="text-xs text-white bg-white/15 rounded-full px-3 py-1">
                  {avvisoVideo}
                </p>
              )}
              {/* Detto in entrambi i casi, non solo in quello buono: sapere che la
                  connessione e' diretta e' l'informazione che serve per decidere di
                  riagganciare, e tacerla equivarrebbe a nasconderla. */}
              {/* Tre stati, non due. "Via relay" NON significa "indirizzo non
                  rivelato": se la protezione non era attiva dall'inizio, i candidate
                  col nostro indirizzo sono già stati consegnati al peer e il
                  ripiego sul relay non li richiama indietro. Dirlo protetto in quel
                  caso era la bugia peggiore di questa schermata. */}
              <p className="text-[11px] text-white/60 inline-flex items-center gap-1">
                <Icon name="shield" className="w-3 h-3" />
                {!addressExposed && relayActive
                  ? t('calls.overlay.routeRelayHidden')
                  : relayActive
                  ? t('calls.overlay.routeRelayExposed')
                  : t('calls.overlay.routeDirect')}
              </p>
            </div>
          </div>

          {/* Controlli */}
          <div className="shrink-0 flex items-center justify-center py-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
            <div className="flex items-center gap-2 sm:gap-3 px-3 sm:px-4 py-2 sm:py-2.5 rounded-full bg-white/10 backdrop-blur-md border border-white/15 shadow-2xl">
            <button
              onClick={toggleMic}
              title={micMuted ? t('calls.overlay.micOn') : t('calls.overlay.micOff')}
              aria-label={micMuted ? t('calls.overlay.micOn') : t('calls.overlay.micOff')}
              aria-pressed={micMuted}
              className={`w-12 h-12 rounded-full flex items-center justify-center press-scale transition-colors ${
                micMuted ? 'bg-white text-gray-900' : 'bg-white/10 text-white hover:bg-white/20'
              }`}
            >
              <Icon name="mic" className="w-5 h-5" />
            </button>

            {/* Il bottone c'è anche in una chiamata VOCALE: è l'unico modo di
                passare al video senza riagganciare, ed è il motivo di tutto questo.
                Solo a chiamata connessa, però: prima non esiste PeerConnection e
                non c'è niente da rinegoziare. */}
            {videoAmmesso && connected && (
              <button
                onClick={() => void toggleCamera()}
                disabled={videoBusy}
                title={localVideo ? t('calls.overlay.cameraOn') : t('calls.overlay.cameraOff')}
                aria-label={localVideo ? t('calls.overlay.cameraOn') : t('calls.overlay.cameraOff')}
                aria-pressed={localVideo}
                className={`w-12 h-12 rounded-full flex items-center justify-center press-scale transition-colors disabled:opacity-50 ${
                  localVideo ? 'bg-white text-gray-900' : 'bg-white/10 text-white hover:bg-white/20'
                }`}
              >
                <Icon name="camera" className="w-5 h-5" />
              </button>
            )}

            {localVideo && connected && hasMultipleCameras && (
              <button
                onClick={() => void switchCamera()}
                disabled={videoBusy}
                title={t('calls.overlay.switchCamera')}
                aria-label={t('calls.overlay.switchCamera')}
                className="w-12 h-12 rounded-full flex items-center justify-center press-scale transition-colors bg-white/10 text-white hover:bg-white/20 disabled:opacity-50"
              >
                <Icon name="refresh" className="w-5 h-5" />
              </button>
            )}

            <AudioOutputPicker uscita={uscita} />

            <button
              onClick={() => void hangup()}
              title={t('calls.overlay.hangup')}
              aria-label={t('calls.overlay.hangup')}
              className="w-14 h-14 rounded-full bg-red-500 text-white flex items-center justify-center hover:bg-red-600 press-scale transition-colors shadow-lg"
            >
              <Icon name="phoneOff" className="w-6 h-6" />
            </button>
            </div>
          </div>
        </CallDialogShell>
      )}
    </>,
    document.body,
  )
}
