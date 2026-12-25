import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { ThemeToggle } from '../ui/ThemeToggle'
import { DonateButton } from '../donate/DonateButton'
import { Icon } from '../ui/Icon'
import { DEFAULT_RELAYS } from '../../store/relayStore'
import { useTranslation, type TranslationKey } from '../../i18n'
import { Trans } from '../../i18n/Trans'
import { LocaleSwitcher } from '../ui/LocaleSwitcher'
import { LocaleSuggestion } from '../ui/LocaleSuggestion'
import logoSvg from '../../assets/logo.svg'

// Landing pubblica servita su "/" per i visitatori non autenticati.
// Stile scelto: Obsidian & Violet (Light + Scuro AMOLED), 100% locale dentro la
// CSP (script-src 'self', zero richieste a domini esterni).
//
// Vincolo di peso font (`scripts/budget-peso.mjs`): niente emoji o glifi rari
// fuori dal subset Inter `-euro`, così la landing non scarica mai i file `-resto`.
// Ogni icona usa `<Icon>` SVG inline.

const BTN_PRIMARY =
  'inline-flex items-center justify-center gap-2 rounded-full font-semibold transition ' +
  'bg-gradient-to-br from-primary to-primary-light text-white ' +
  'shadow-[0_10px_26px_-10px_rgba(124,58,237,0.6)] hover:brightness-110 ' +
  'dark:from-purple-500 dark:to-purple-400 dark:text-[#07050b] dark:shadow-[0_10px_28px_-12px_rgba(168,85,247,0.55)]'

const BTN_GHOST =
  'inline-flex items-center justify-center gap-2 rounded-full font-semibold transition ' +
  'border border-landing-outline/80 bg-landing-panel text-landing-ink hover:bg-landing-alt ' +
  'dark:border-purple-400/35 dark:bg-[#0d0a14] dark:text-gray-100 dark:hover:bg-[#161124]'

const CARD_SURFACE =
  'rounded-[20px] border border-landing-line bg-landing-panel shadow-[0_14px_38px_-28px_rgba(46,16,101,0.22)] ' +
  'dark:border-purple-400/15 dark:bg-[#0d0a14] dark:shadow-[0_20px_50px_-30px_rgba(0,0,0,0.85)]'

type FeatureIcon = 'lock' | 'network' | 'eyeOff' | 'key' | 'devices' | 'id'
type Voce = { titolo: TranslationKey; corpo: TranslationKey }

function Reveal({ id, children, className = '' }: { id?: string; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced || typeof IntersectionObserver === 'undefined') {
      setShown(true)
      return
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            setShown(true)
            io.unobserve(e.target)
          }
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.05 },
    )
    io.observe(el)
    const safety = window.setTimeout(() => setShown(true), 3000)
    return () => {
      io.disconnect()
      window.clearTimeout(safety)
    }
  }, [])

  return (
    <div
      id={id}
      ref={ref}
      className={`scroll-mt-20 transition-[opacity,transform] duration-500 ease-out ${
        shown ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-3'
      } ${className}`}
    >
      {children}
    </div>
  )
}

function OrbitMark({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <ellipse cx="16" cy="16" rx="12" ry="6" transform="rotate(28 16 16)" stroke="currentColor" strokeWidth="1.6" />
      <ellipse cx="16" cy="16" rx="12" ry="6" transform="rotate(-32 16 16)" stroke="currentColor" strokeWidth="1.6" opacity="0.55" />
      <circle cx="16" cy="16" r="2.4" fill="currentColor" />
    </svg>
  )
}

function OrbitBackdrop({ className = 'opacity-[0.2] dark:opacity-45' }: { className?: string }) {
  return (
    <svg
      className={`pointer-events-none absolute inset-0 w-full h-full ${className}`}
      viewBox="0 0 600 400"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <ellipse cx="445" cy="135" rx="235" ry="120" transform="rotate(26 445 135)" stroke="#A855F7" strokeWidth="1.1" fill="none" />
      <ellipse cx="445" cy="135" rx="235" ry="120" transform="rotate(-30 445 135)" stroke="#A855F7" strokeWidth="1" fill="none" opacity="0.55" />
      <circle cx="445" cy="135" r="3" fill="#A855F7" />
      <circle cx="245" cy="68" r="2.5" fill="#A855F7" opacity="0.6" />
      <circle cx="570" cy="215" r="2.5" fill="#A855F7" />
    </svg>
  )
}

function SectionHead({
  id,
  eyebrow,
  title,
  sub,
}: {
  id: string
  eyebrow?: string
  title: string
  sub?: string
}) {
  return (
    <div className="text-center mb-10">
      <div className="inline-flex items-center gap-2 mb-2.5 text-primary dark:text-purple-400">
        <OrbitMark className="w-5 h-5" />
        {eyebrow && (
          <span className="font-mono text-xs font-semibold uppercase tracking-[0.14em]">
            {eyebrow}
          </span>
        )}
      </div>
      <h2 id={id} className="text-2xl sm:text-3xl font-bold tracking-tight text-landing-ink dark:text-gray-50">
        {title}
      </h2>
      {sub && (
        <p className="mt-2.5 mx-auto max-w-[56ch] text-base text-landing-body dark:text-gray-400">
          {sub}
        </p>
      )}
    </div>
  )
}

function Code({ children }: { children: ReactNode }) {
  return (
    <code className="font-mono text-sm bg-landing-alt text-primary dark:bg-purple-500/15 dark:text-purple-300 px-1.5 py-0.5 rounded">
      {children}
    </code>
  )
}

const VOICE_BARS = [5, 9, 7, 13, 10, 6, 12, 8, 11, 5, 8, 6]
const VOICE_PLAYED = 5

function VoiceBubble({ speed = '1.5×', duration = '0:14' }: { speed?: string; duration?: string }) {
  return (
    <div className="flex items-center gap-2 px-2.5 py-2 rounded-2xl rounded-bl-sm bg-[#1a1526] border border-white/5">
      <span className="w-6 h-6 rounded-full bg-purple-500 flex items-center justify-center shrink-0">
        <Icon name="play" className="w-3 h-3 text-white ml-0.5" />
      </span>
      <div className="flex items-center gap-[2px] h-4 flex-1" aria-hidden="true">
        {VOICE_BARS.map((h, i) => (
          <span
            key={i}
            className="w-[2px] rounded-full"
            style={{ height: h, background: i < VOICE_PLAYED ? '#c4b5fd' : 'rgba(196,181,253,0.32)' }}
          />
        ))}
      </div>
      <span className="text-[11px] tabular-nums text-[#b8aec9]">{duration}</span>
      <span className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] font-mono text-purple-200">{speed}</span>
    </div>
  )
}

function QrMiniSvg() {
  return (
    <svg className="w-16 h-16 shrink-0 rounded-xl bg-white p-1.5 border border-black/5" viewBox="0 0 21 21" aria-hidden="true">
      <rect x="0" y="0" width="7" height="7" fill="#111" />
      <rect x="1" y="1" width="5" height="5" fill="#fff" />
      <rect x="2" y="2" width="3" height="3" fill="#111" />
      <rect x="14" y="0" width="7" height="7" fill="#111" />
      <rect x="15" y="1" width="5" height="5" fill="#fff" />
      <rect x="16" y="2" width="3" height="3" fill="#111" />
      <rect x="0" y="14" width="7" height="7" fill="#111" />
      <rect x="1" y="15" width="5" height="5" fill="#fff" />
      <rect x="2" y="16" width="3" height="3" fill="#111" />
      <rect x="9" y="1" width="2" height="2" fill="#111" />
      <rect x="9" y="5" width="3" height="2" fill="#111" />
      <rect x="1" y="9" width="3" height="2" fill="#111" />
      <rect x="6" y="9" width="2" height="3" fill="#111" />
      <rect x="10" y="9" width="3" height="3" fill="#6d28d9" />
      <rect x="15" y="9" width="2" height="2" fill="#111" />
      <rect x="18" y="10" width="3" height="2" fill="#111" />
      <rect x="9" y="14" width="2" height="3" fill="#111" />
      <rect x="13" y="14" width="3" height="2" fill="#111" />
      <rect x="17" y="15" width="3" height="3" fill="#111" />
      <rect x="11" y="18" width="4" height="2" fill="#111" />
    </svg>
  )
}

function MultiDeviceMock() {
  const { t } = useTranslation()
  return (
    <div className="relative w-full pb-4 lg:pb-8" aria-hidden="true">
      {/* Desktop Flectos Window */}
      <div className="rounded-[20px] overflow-hidden bg-[#0a0811] text-[#f5f2fb] border border-purple-400/25 shadow-[0_32px_70px_-28px_rgba(24,10,52,0.55)] dark:shadow-[0_34px_80px_-24px_rgba(0,0,0,0.9)] lg:w-[92%]">
        <div className="flex items-center gap-2 px-3.5 py-2.5 bg-[#120e1e] border-b border-white/10 text-xs">
          <span className="flex gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-white/20" />
            <span className="w-2.5 h-2.5 rounded-full bg-white/20" />
            <span className="w-2.5 h-2.5 rounded-full bg-white/20" />
          </span>
          <span className="ml-1.5 font-semibold text-gray-100">{t('landing.mock.desktopTitle')}</span>
          <span className="ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[11px] bg-emerald-500/15 text-emerald-300 border border-emerald-400/25">
            <Icon name="lock" className="w-3 h-3" />
            {t('landing.mock.e2eBadge')}
          </span>
        </div>

        <div className="grid grid-cols-12 min-h-[280px]">
          {/* Sidebar */}
          <div className="col-span-5 border-r border-white/10 p-2.5 space-y-1.5 bg-[#0d0a15]">
            <div className="flex items-center justify-between gap-1 px-2 py-1 text-[11px] text-[#a79ebd]">
              <span className="font-semibold text-gray-200">{t('landing.mock.chats')}</span>
              <span className="px-1.5 py-0.5 rounded-full bg-purple-500/20 text-purple-300 font-medium truncate">
                {t('landing.mock.requests')}
              </span>
            </div>

            <div className="p-2 rounded-xl bg-purple-500/15 border border-purple-400/20 space-y-0.5">
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-full shrink-0 flex items-center justify-center text-[11px] font-bold text-white bg-gradient-to-br from-primary-light to-purple-500">
                  A
                </span>
                <span className="text-xs font-semibold truncate">{t('landing.mock.contact')}</span>
                <Icon name="pushPin" className="ml-auto w-3 h-3 text-purple-300 shrink-0" />
              </div>
              <p className="text-[11px] pl-8 truncate text-[#b8aec9]">{t('landing.mock.fileName')}</p>
            </div>

            <div className="p-2 rounded-xl space-y-0.5">
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-full shrink-0 flex items-center justify-center text-[11px] font-bold text-white bg-emerald-600">
                  T
                </span>
                <span className="text-xs font-semibold truncate">{t('landing.mock.groupName')}</span>
                <span className="ml-auto w-2 h-2 rounded-full bg-purple-400 shrink-0" />
              </div>
              <p className="text-[11px] pl-8 truncate text-[#a79ebd]">
                <span className="text-purple-300 font-medium">{t('landing.mock.draftPrefix')}</span>{' '}
                {t('landing.mock.draftText')}
              </p>
            </div>

            <div className="hidden sm:block p-2 rounded-xl space-y-0.5">
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-full shrink-0 flex items-center justify-center bg-sky-600 text-white">
                  <Icon name="bookmark" className="w-3 h-3" />
                </span>
                <span className="text-xs font-semibold truncate">{t('landing.mock.savedTitle')}</span>
              </div>
              <p className="text-[11px] pl-8 truncate text-[#a79ebd]">{t('landing.mock.savedSub')}</p>
            </div>
          </div>

          {/* Active Chat */}
          <div className="col-span-7 p-3.5 flex flex-col justify-between gap-3 bg-[#08060d]">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-[11px] pb-2 border-b border-white/10">
                <span className="font-semibold text-gray-100 truncate">
                  {t('landing.mock.contact')} ·{' '}
                  <span className="text-emerald-300 font-medium">✓ {t('landing.mock.qrVerified')}</span>
                </span>
                <span className="hidden sm:inline text-[#a79ebd] shrink-0">{t('landing.mock.relaysOk')} ✓</span>
              </div>

              <div className="max-w-[92%] px-3 py-2 rounded-2xl rounded-bl-sm text-xs leading-snug bg-[#1a1526] text-gray-100">
                {t('landing.mock.desktopMsg')}
              </div>

              <div className="max-w-[92%] ml-auto p-2.5 rounded-2xl rounded-br-sm flex items-center gap-2.5 bg-gradient-to-br from-primary to-primary-light text-white">
                <div className="w-8 h-8 rounded-lg bg-black/25 flex items-center justify-center shrink-0">
                  <Icon name="clip" className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold truncate">{t('landing.mock.fileName')}</p>
                  <p className="text-[11px] text-purple-100 truncate">{t('landing.mock.fileMeta')} ✓</p>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 px-3 py-2 rounded-full border border-white/10 bg-[#120e1d] text-[11px] text-[#9a90b3]">
              <span className="truncate">{t('landing.mock.inputPlaceholder')}</span>
              <span className="ml-auto w-6 h-6 rounded-full bg-purple-500 text-white flex items-center justify-center shrink-0">
                <Icon name="send" className="w-3 h-3" />
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Overlapping Smartphone Frame */}
      <div className="mt-5 mx-auto w-[246px] lg:mt-0 lg:mx-0 lg:w-[234px] lg:absolute lg:right-0 lg:bottom-0 rounded-[32px] p-2.5 bg-[#08060c] border border-purple-400/35 text-white shadow-[0_28px_60px_-18px_rgba(0,0,0,0.82)]">
        <div className="rounded-[23px] overflow-hidden bg-[#050508]">
          <div className="flex items-center gap-2 px-3 py-2.5 bg-[#120d1d] border-b border-white/10">
            <span className="w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold bg-gradient-to-br from-primary-light to-purple-500">
              A
            </span>
            <span className="text-xs font-semibold">{t('landing.mock.contact')}</span>
            <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-emerald-300 font-medium">
              <Icon name="lock" className="w-3 h-3" /> E2E
            </span>
          </div>
          <div className="p-3 space-y-2.5">
            <div className="flex justify-end">
              <span className="px-2.5 py-1.5 rounded-2xl rounded-br-sm text-xs bg-primary-light text-white leading-snug">
                {t('landing.mock.question')}
              </span>
            </div>
            <VoiceBubble />
            <div className="flex justify-end">
              <span className="px-2.5 py-1.5 rounded-2xl rounded-br-sm text-xs bg-primary-light text-white leading-snug">
                {t('landing.mock.closing')}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-400/25 text-[11px] text-emerald-300">
              <span className="inline-flex items-center gap-1 truncate">
                <Icon name="image" className="w-3 h-3 shrink-0" />
                {t('landing.mock.photoSent')}
              </span>
              <span className="font-semibold shrink-0">{t('landing.mock.exifStripped')}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

const GARANZIE: ({ icon: FeatureIcon } & Voce)[] = [
  { icon: 'lock', titolo: 'landing.guarantees.e2e.title', corpo: 'landing.guarantees.e2e.body' },
  { icon: 'network', titolo: 'landing.guarantees.relays.title', corpo: 'landing.guarantees.relays.body' },
  { icon: 'eyeOff', titolo: 'landing.guarantees.noData.title', corpo: 'landing.guarantees.noData.body' },
  { icon: 'key', titolo: 'landing.guarantees.key.title', corpo: 'landing.guarantees.key.body' },
  { icon: 'devices', titolo: 'landing.guarantees.platforms.title', corpo: 'landing.guarantees.platforms.body' },
  { icon: 'id', titolo: 'landing.guarantees.identity.title', corpo: 'landing.guarantees.identity.body' },
]

const PASSI: Voce[] = [
  { titolo: 'landing.steps.identity.title', corpo: 'landing.steps.identity.body' },
  { titolo: 'landing.steps.find.title', corpo: 'landing.steps.find.body' },
  { titolo: 'landing.steps.write.title', corpo: 'landing.steps.write.body' },
]

const STATO: {
  kind: 'web' | 'desktop' | 'android' | 'ios'
  icon: 'devices' | 'monitor' | 'download' | 'shield'
  nome: TranslationKey
  stato: TranslationKey
  desc: TranslationKey
  action: TranslationKey
}[] = [
  {
    kind: 'web',
    icon: 'devices',
    nome: 'landing.roadmap.web',
    stato: 'landing.roadmap.status.available',
    desc: 'landing.roadmap.desc.web',
    action: 'landing.roadmap.action.openWeb',
  },
  {
    kind: 'desktop',
    icon: 'monitor',
    nome: 'landing.roadmap.desktop',
    stato: 'landing.roadmap.status.desktopBeta',
    desc: 'landing.roadmap.desc.desktop',
    action: 'landing.roadmap.action.downloadDesktop',
  },
  {
    kind: 'android',
    icon: 'download',
    nome: 'landing.roadmap.android',
    stato: 'landing.roadmap.status.androidAvailable',
    desc: 'landing.roadmap.desc.android',
    action: 'landing.roadmap.action.downloadAndroid',
  },
  {
    kind: 'ios',
    icon: 'shield',
    nome: 'landing.roadmap.ios',
    stato: 'landing.roadmap.status.iosPwa',
    desc: 'landing.roadmap.desc.ios',
    action: 'landing.roadmap.action.iosGuide',
  },
]

const DESKTOP_TARGETS: {
  title: TranslationKey
  format: TranslationKey
  body: TranslationKey
}[] = [
  {
    title: 'landing.desktop.linux.title',
    format: 'landing.desktop.linux.format',
    body: 'landing.desktop.linux.body',
  },
  {
    title: 'landing.desktop.windows.title',
    format: 'landing.desktop.windows.format',
    body: 'landing.desktop.windows.body',
  },
  {
    title: 'landing.desktop.macos.title',
    format: 'landing.desktop.macos.format',
    body: 'landing.desktop.macos.body',
  },
]

const CODE_REPOS: { label: TranslationKey; href: string }[] = [
  { label: 'landing.under.code.webLink', href: 'https://github.com/mimmosowlo/flectos-web' },
  { label: 'landing.under.code.desktopLink', href: 'https://github.com/mimmosowlo/flectos-desktop' },
  { label: 'landing.under.code.androidLink', href: 'https://github.com/mimmosowlo/flectos-android' },
]

const DOMANDE: { domanda: TranslationKey; risposta: TranslationKey }[] = [
  { domanda: 'landing.faq.q1', risposta: 'landing.faq.a1' },
  { domanda: 'landing.faq.q2', risposta: 'landing.faq.a2' },
  { domanda: 'landing.faq.q3', risposta: 'landing.faq.a3' },
  { domanda: 'landing.faq.q4', risposta: 'landing.faq.a4' },
  { domanda: 'landing.faq.q5', risposta: 'landing.faq.a5' },
  { domanda: 'landing.faq.q6', risposta: 'landing.faq.a6' },
  { domanda: 'landing.faq.q7', risposta: 'landing.faq.a7' },
  { domanda: 'landing.faq.q8', risposta: 'landing.faq.a8' },
  { domanda: 'landing.faq.q9', risposta: 'landing.faq.a9' },
  { domanda: 'landing.faq.q10', risposta: 'landing.faq.a10' },
]

export function LandingPage() {
  const { t } = useTranslation()

  return (
    <div className="h-full overflow-y-auto bg-landing-bg dark:bg-[#050507] text-landing-ink dark:text-gray-100">
      <a
        href="#contenuto"
        className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50
          focus:px-4 focus:py-2 focus:rounded-lg focus:bg-primary focus:text-white"
      >
        {t('landing.skipToContent')}
      </a>

      <LocaleSuggestion />

      {/* Header glass */}
      <header
        className="sticky top-0 z-30 backdrop-blur-md bg-landing-bg/85 dark:bg-[#050507]/80 border-b border-landing-line dark:border-white/10"
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
      >
        <nav className="max-w-6xl mx-auto px-5 h-16 flex items-center justify-between gap-4" aria-label={t('landing.nav.main')}>
          <Link
            to="/"
            aria-label="Flectos"
            className="flex items-center gap-2.5 h-11 touch:min-w-11 font-bold text-lg tracking-wide shrink-0"
          >
            <img src={logoSvg} alt="" aria-hidden="true" className="w-8 h-8 rounded-lg" />
            <span className="hidden min-[360px]:inline">FLECTOS</span>
          </Link>

          <div className="hidden md:flex items-center gap-6 text-sm font-medium text-landing-body dark:text-gray-400">
            <a href="#funzioni" className="hover:text-primary dark:hover:text-purple-300 transition-colors">
              {t('landing.nav.features')}
            </a>
            <a href="#garanzie" className="hover:text-primary dark:hover:text-purple-300 transition-colors">
              {t('landing.nav.guarantees')}
            </a>
            <a href="#piattaforme" className="hover:text-primary dark:hover:text-purple-300 transition-colors">
              {t('landing.nav.platforms')}
            </a>
            <a href="#domande" className="hover:text-primary dark:hover:text-purple-300 transition-colors">
              {t('landing.nav.faq')}
            </a>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <ThemeToggle className="w-11 h-11 flex items-center justify-center" />
            <DonateButton className={`${BTN_GHOST} hidden sm:inline-flex gap-1.5 h-11 px-4 text-sm`}>
              <Icon name="bolt" className="w-4 h-4" />
              {t('landing.nav.donate')}
            </DonateButton>
            <Link to="/login" className={`${BTN_PRIMARY} h-11 px-4 text-sm`}>
              {t('landing.nav.start')}
            </Link>
          </div>
        </nav>
      </header>

      <main id="contenuto">
        {/* ── Hero multi-dispositivo ──────────────────────────────────────── */}
        <section className="hero-glow relative overflow-hidden">
          <OrbitBackdrop />
          <div className="relative max-w-6xl mx-auto px-5 pt-14 pb-16 lg:pt-20 lg:pb-20 grid lg:grid-cols-12 gap-10 lg:gap-8 items-center">
            <div className="lg:col-span-5 text-center lg:text-left">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-mono font-medium border border-primary/25 bg-primary/10 text-primary dark:border-purple-400/30 dark:bg-purple-500/15 dark:text-purple-300">
                <span className="w-1.5 h-1.5 rounded-full bg-primary dark:bg-purple-400 landing-pulse" aria-hidden="true" />
                {t('landing.hero.badge')}
              </div>

              <h1 className="mt-5 text-4xl sm:text-5xl lg:text-[60px] font-extrabold tracking-[-0.03em] leading-[1.03] text-landing-ink dark:text-gray-50">
                {t('landing.hero.titleLead')}
                <br />
                <span className="text-primary dark:text-purple-400">{t('landing.hero.titleAccent')}</span>
              </h1>

              <p className="mt-5 text-base sm:text-lg text-landing-body dark:text-gray-300 leading-relaxed max-w-[40ch] mx-auto lg:mx-0">
                {t('landing.hero.body')}
              </p>

              <div className="mt-8 flex flex-col sm:flex-row sm:flex-wrap gap-3 justify-center lg:justify-start">
                <Link to="/login" className={`${BTN_PRIMARY} px-6 py-3.5 text-sm sm:text-base`}>
                  {t('landing.nav.start')}
                </Link>
                <a href="#piattaforme" className={`${BTN_GHOST} px-6 py-3.5 text-sm sm:text-base`}>
                  <Icon name="download" className="w-4 h-4" />
                  {t('landing.hero.downloadApps')}
                </a>
                <a href="#come-iniziare" className={`${BTN_GHOST} px-5 py-3.5 text-sm sm:text-base`}>
                  {t('landing.hero.howItWorks')}
                </a>
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-center lg:justify-start gap-x-4 gap-y-1.5 text-xs font-medium text-landing-body dark:text-gray-400">
                <span className="inline-flex items-center gap-1.5">
                  <span className="text-emerald-600 dark:text-emerald-400" aria-hidden="true">●</span>
                  {t('landing.hero.trustNoPhone')}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="text-emerald-600 dark:text-emerald-400" aria-hidden="true">●</span>
                  {t('landing.hero.trustNoEmail')}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="text-emerald-600 dark:text-emerald-400" aria-hidden="true">●</span>
                  {t('landing.hero.trustNoExternal')}
                </span>
              </div>
              <p className="mt-2 text-xs text-landing-muted dark:text-gray-400">
                {t('landing.hero.trust')}
              </p>
            </div>

            <div className="lg:col-span-7">
              <MultiDeviceMock />
            </div>
          </div>
        </section>

        {/* ── Bento Grid Funzioni ─────────────────────────────────────────── */}
        <Reveal id="funzioni" className="border-t border-landing-line dark:border-white/10">
          <section className="max-w-6xl mx-auto px-5 py-20" aria-labelledby="funzioni-titolo">
            <SectionHead
              id="funzioni-titolo"
              eyebrow={t('landing.features.title')}
              title={t('landing.features.headline')}
              sub={t('landing.features.sub')}
            />

            <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
              {/* Card 1: Chat, gruppi e vocali */}
              <article className={`${CARD_SURFACE} bento-card md:col-span-7 p-6 flex flex-col justify-between gap-5`}>
                <div className="space-y-2">
                  <div className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-primary/10 text-primary dark:bg-purple-500/15 dark:text-purple-300">
                    <Icon name="chat" className="w-5 h-5" />
                  </div>
                  <h3 className="text-lg font-bold text-landing-ink dark:text-gray-50">
                    {t('landing.features.chat.title')}
                  </h3>
                  <p className="text-sm sm:text-base leading-relaxed text-landing-body dark:text-gray-400">
                    {t('landing.features.chat.body')}
                  </p>
                </div>

                <div className="rounded-2xl border border-landing-line dark:border-white/10 bg-landing-alt/65 dark:bg-[#130f1e] p-3.5 space-y-3" aria-hidden="true">
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-landing-panel dark:bg-[#0b0912] border border-landing-line/70 dark:border-white/10 text-xs">
                    <span className="inline-flex items-center gap-1.5 truncate text-landing-ink dark:text-gray-200">
                      <Icon name="pushPin" className="w-3.5 h-3.5 text-primary dark:text-purple-400 shrink-0" />
                      <strong className="font-semibold text-primary dark:text-purple-300">{t('landing.bento.pinnedLabel')}</strong>
                      <span className="truncate">{t('landing.bento.pinnedSample')}</span>
                    </span>
                    <span className="shrink-0 px-2 py-0.5 rounded-full bg-primary/10 text-primary dark:bg-purple-500/20 dark:text-purple-300 font-medium">
                      {t('landing.bento.requestsBadge')}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="flex-1 min-w-[210px] max-w-[300px]">
                      <VoiceBubble speed="1.5×" duration="0:42" />
                    </div>
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-landing-panel dark:bg-[#0b0912] border border-landing-line dark:border-white/10 text-landing-ink dark:text-gray-200">
                      <Icon name="check" className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                      <Icon name="bookmark" className="w-3 h-3 text-primary dark:text-purple-300" />
                      <Icon name="reply" className="w-3 h-3 text-landing-muted dark:text-gray-400" />
                    </span>
                    <span className="ml-auto font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                      NIP-17
                    </span>
                  </div>
                </div>
              </article>

              {/* Card 2: Chiamate vocali e video */}
              <article className={`${CARD_SURFACE} bento-card md:col-span-5 p-6 flex flex-col justify-between gap-5`}>
                <div className="space-y-2">
                  <div className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                    <Icon name="phone" className="w-5 h-5" />
                  </div>
                  <h3 className="text-lg font-bold text-landing-ink dark:text-gray-50">
                    {t('landing.features.calls.title')}
                  </h3>
                  <p className="text-sm sm:text-base leading-relaxed text-landing-body dark:text-gray-400">
                    {t('landing.features.calls.body')}
                  </p>
                </div>

                <div className="rounded-2xl border border-landing-line dark:border-white/10 bg-landing-alt/65 dark:bg-[#130f1e] p-3.5 space-y-3" aria-hidden="true">
                  <div className="flex items-center gap-3">
                    <span className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold text-white bg-gradient-to-br from-emerald-600 to-emerald-400 shrink-0">
                      M
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-landing-ink dark:text-gray-100 truncate">
                        {t('landing.bento.callContact')}
                      </p>
                      <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        {t('landing.bento.callActive')}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 text-xs">
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-medium bg-emerald-500/12 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                      <Icon name="shield" className="w-3.5 h-3.5" />
                      {t('landing.bento.callProtected')}
                    </span>
                    <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-landing-panel dark:bg-[#0b0912] border border-landing-line dark:border-white/10 text-landing-body dark:text-gray-300">
                      {t('landing.bento.callContactsOnly')}
                    </span>
                  </div>
                </div>
              </article>

              {/* Card 3: Drive cifrato */}
              <article className={`${CARD_SURFACE} bento-card md:col-span-5 p-6 flex flex-col justify-between gap-5`}>
                <div className="space-y-2">
                  <div className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-primary/10 text-primary dark:bg-purple-500/15 dark:text-purple-300">
                    <Icon name="download" className="w-5 h-5" />
                  </div>
                  <h3 className="text-lg font-bold text-landing-ink dark:text-gray-50">
                    {t('landing.features.files.title')}
                  </h3>
                  <p className="text-sm sm:text-base leading-relaxed text-landing-body dark:text-gray-400">
                    {t('landing.features.files.body')}
                  </p>
                </div>

                <div className="rounded-2xl border border-landing-line dark:border-white/10 bg-landing-alt/65 dark:bg-[#130f1e] p-3.5 space-y-2" aria-hidden="true">
                  <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-landing-panel dark:bg-[#0b0912] border border-landing-line/70 dark:border-white/10 text-xs text-landing-muted dark:text-gray-400">
                    <Icon name="search" className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{t('landing.bento.driveSearch')}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-landing-panel dark:bg-[#0b0912] text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium truncate text-landing-ink dark:text-gray-100">
                      <Icon name="link" className="w-3.5 h-3.5 text-primary dark:text-purple-300 shrink-0" />
                      {t('landing.mock.fileName')}
                    </span>
                    <span className="font-mono text-primary dark:text-purple-300 shrink-0">#k=8f9a…</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-landing-panel dark:bg-[#0b0912] text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium truncate text-landing-ink dark:text-gray-100">
                      <Icon name="image" className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      {t('landing.bento.photoName')}
                    </span>
                    <span className="px-2 py-0.5 rounded-full font-medium bg-emerald-500/12 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300 shrink-0">
                      {t('landing.bento.exifBadge')}
                    </span>
                  </div>
                </div>
              </article>

              {/* Card 4: Identità, avvisi e Passkey */}
              <article className={`${CARD_SURFACE} bento-card md:col-span-7 p-6 flex flex-col justify-between gap-5`}>
                <div className="space-y-2">
                  <div className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-amber-500/12 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                    <Icon name="fingerprint" className="w-5 h-5" />
                  </div>
                  <h3 className="text-lg font-bold text-landing-ink dark:text-gray-50">
                    {t('landing.features.security.title')}
                  </h3>
                  <p className="text-sm sm:text-base leading-relaxed text-landing-body dark:text-gray-400">
                    {t('landing.features.security.body')}
                  </p>
                </div>

                <div className="rounded-2xl border border-landing-line dark:border-white/10 bg-landing-alt/65 dark:bg-[#130f1e] p-3.5 flex flex-col sm:flex-row items-center gap-4" aria-hidden="true">
                  <QrMiniSvg />
                  <div className="flex-1 min-w-0 w-full space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                        <Icon name="shield" className="w-4 h-4" />
                        {t('landing.mock.qrVerified')}
                      </span>
                      <span className="font-mono text-landing-muted dark:text-gray-400">
                        {t('landing.bento.safetyCode')}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2 text-xs">
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-medium bg-amber-500/15 text-amber-800 dark:text-amber-300">
                        <Icon name="alert" className="w-3.5 h-3.5" />
                        {t('landing.bento.alertChanged')}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-landing-panel dark:bg-[#0b0912] border border-landing-line dark:border-white/10 text-landing-ink dark:text-gray-200 font-medium">
                        <Icon name="key" className="w-3.5 h-3.5 text-primary dark:text-purple-300" />
                        {t('landing.bento.passkeyChip')}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-landing-panel dark:bg-[#0b0912] border border-landing-line dark:border-white/10 text-landing-ink dark:text-gray-200 font-medium">
                        <Icon name="fingerprint" className="w-3.5 h-3.5 text-primary dark:text-purple-300" />
                        {t('landing.bento.biometricChip')}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-landing-panel dark:bg-[#0b0912] border border-landing-line dark:border-white/10 text-landing-ink dark:text-gray-200 font-medium">
                        <Icon name="user" className="w-3.5 h-3.5 text-primary dark:text-purple-300" />
                        {t('landing.bento.multiAccountChip')}
                      </span>
                    </div>
                  </div>
                </div>
              </article>
            </div>
          </section>
        </Reveal>

        {/* ── Garanzie & Architettura visiva ──────────────────────────────── */}
        <Reveal id="garanzie" className="border-t border-landing-line dark:border-white/10">
          <section className="max-w-6xl mx-auto px-5 py-20" aria-labelledby="perche-flectos">
            <SectionHead id="perche-flectos" title={t('landing.why.title')} />

            {/* Flusso cifrato a 3 nodi */}
            <div className="mb-8 grid grid-cols-1 md:grid-cols-3 gap-4">
              {([
                { icon: 'lock' as const, title: 'landing.arch.device.title', body: 'landing.arch.device.body' },
                { icon: 'network' as const, title: 'landing.arch.relays.title', body: 'landing.arch.relays.body' },
                { icon: 'shield' as const, title: 'landing.arch.recipient.title', body: 'landing.arch.recipient.body' },
              ] as const).map((node, idx) => (
                <div
                  key={node.title}
                  className="relative flex items-start gap-3.5 p-4 rounded-2xl border border-landing-line dark:border-purple-400/20 bg-landing-panel dark:bg-[#0d0a14]"
                >
                  <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-primary/10 text-primary dark:bg-purple-500/15 dark:text-purple-300 shrink-0 font-mono text-xs font-bold">
                    <Icon name={node.icon} className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-landing-ink dark:text-gray-100">
                      <span className="font-mono text-xs text-primary dark:text-purple-400 mr-1.5">0{idx + 1}</span>
                      {t(node.title)}
                    </p>
                    <p className="mt-0.5 text-sm text-landing-body dark:text-gray-400">{t(node.body)}</p>
                  </div>
                </div>
              ))}
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {GARANZIE.map((g) => (
                <article key={g.titolo} className={`${CARD_SURFACE} p-6`}>
                  <div className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-primary/10 text-primary dark:bg-purple-500/15 dark:text-purple-300">
                    <Icon name={g.icon} className="w-5 h-5" />
                  </div>
                  <h3 className="mt-4 text-base font-bold text-landing-ink dark:text-gray-100">{t(g.titolo)}</h3>
                  <p className="mt-2 text-sm sm:text-base leading-relaxed text-landing-body dark:text-gray-400">{t(g.corpo)}</p>
                </article>
              ))}
            </div>
          </section>
        </Reveal>

        {/* ── Come iniziare (banda Obsidian a piena larghezza) ────────────── */}
        <Reveal id="come-iniziare">
          <section className="relative overflow-hidden bg-[#050507] text-gray-50 border-y border-white/10" aria-labelledby="come-iniziare-titolo">
            <OrbitBackdrop className="opacity-40" />
            <div className="relative max-w-6xl mx-auto px-5 py-20">
              <div className="text-center mb-12">
                <OrbitMark className="w-6 h-6 mx-auto mb-2.5 text-purple-300" />
                <h2 id="come-iniziare-titolo" className="text-2xl sm:text-3xl font-bold tracking-tight">
                  {t('landing.start.title')}
                </h2>
              </div>
              <ol className="relative grid gap-6 sm:grid-cols-3">
                {PASSI.map((p, n) => (
                  <li key={p.titolo} className="rounded-2xl border border-purple-400/20 bg-[#0d0a14]/90 p-6 backdrop-blur-sm">
                    <span
                      className="flex items-center justify-center w-10 h-10 rounded-full font-bold text-sm
                        bg-gradient-to-br from-purple-500 to-purple-400 text-[#07050b] shadow-[0_8px_22px_-8px_rgba(168,85,247,0.7)]"
                      aria-hidden="true"
                    >
                      {n + 1}
                    </span>
                    <h3 className="mt-4 text-lg font-bold text-white">{t(p.titolo)}</h3>
                    <p className="mt-2 text-sm sm:text-base leading-relaxed text-gray-300">{t(p.corpo)}</p>
                  </li>
                ))}
              </ol>
            </div>
          </section>
        </Reveal>

        {/* ── Piattaforme (A che punto siamo) ─────────────────────────────── */}
        <Reveal id="piattaforme" className="border-t border-landing-line dark:border-white/10">
          <section className="max-w-6xl mx-auto px-5 py-20" aria-labelledby="roadmap-titolo">
            <SectionHead
              id="roadmap-titolo"
              title={t('landing.roadmap.title')}
              sub={t('landing.roadmap.sub')}
            />

            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {STATO.map((s) => (
                <div key={s.nome} className={`${CARD_SURFACE} bento-card p-6 flex flex-col justify-between gap-5`}>
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-primary/10 text-primary dark:bg-purple-500/15 dark:text-purple-300 shrink-0">
                        <Icon name={s.icon} className="w-5 h-5" />
                      </span>
                      <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold uppercase tracking-[0.06em] bg-emerald-500/12 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300 text-right">
                        {t(s.stato)}
                      </span>
                    </div>
                    <h3 className="text-lg font-bold text-landing-ink dark:text-gray-100">{t(s.nome)}</h3>
                    <p className="text-sm leading-relaxed text-landing-body dark:text-gray-400">
                      {t(s.desc)}
                    </p>
                  </div>

                  <div>
                    {s.kind === 'web' && (
                      <Link to="/login" className={`${BTN_PRIMARY} w-full py-2.5 px-4 text-sm`}>
                        {t(s.action)}
                      </Link>
                    )}
                    {s.kind === 'desktop' && (
                      <div className="space-y-2">
                        <a href="#desktop-download" className={`${BTN_GHOST} w-full py-2.5 px-4 text-sm`}>
                          <Icon name="download" className="w-4 h-4" />
                          {t(s.action)}
                        </a>
                        <a
                          href="https://github.com/mimmosowlo/flectos-desktop/releases/latest"
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`${BTN_GHOST} w-full py-2.5 px-4 text-sm`}
                        >
                          <Icon name="link" className="w-4 h-4" />
                          {t('landing.roadmap.action.githubDesktop')}
                        </a>
                      </div>
                    )}
                    {s.kind === 'android' && (
                      <div className="space-y-2">
                        <Link to="/beta" className={`${BTN_GHOST} w-full py-2.5 px-4 text-sm`}>
                          {t(s.action)}
                        </Link>
                        <a
                          href="https://github.com/mimmosowlo/flectos-android/releases"
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`${BTN_GHOST} w-full py-2.5 px-4 text-sm`}
                        >
                          <Icon name="link" className="w-4 h-4" />
                          {t('landing.roadmap.action.githubAndroid')}
                        </a>
                      </div>
                    )}
                    {s.kind === 'ios' && (
                      <a href="#pwa-ios" className={`${BTN_GHOST} w-full py-2.5 px-4 text-sm`}>
                        {t(s.action)}
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div
              id="desktop-download"
              className={`${CARD_SURFACE} border-primary/25 dark:border-purple-400/25 scroll-mt-24 mt-6 p-6 sm:p-7 space-y-5`}
            >
              <div className="space-y-2">
                <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-xs font-mono font-semibold bg-primary/10 text-primary dark:bg-purple-500/15 dark:text-purple-300">
                  <Icon name="monitor" className="w-3.5 h-3.5" />
                  {t('landing.desktop.badge')}
                </div>
                <h3 className="text-lg sm:text-xl font-bold text-landing-ink dark:text-gray-100">
                  {t('landing.desktop.title')}
                </h3>
                <p className="text-sm sm:text-base text-landing-body dark:text-gray-400 leading-relaxed max-w-[74ch]">
                  {t('landing.desktop.intro')}
                </p>
              </div>

              <div className="grid gap-3 md:grid-cols-3">
                {DESKTOP_TARGETS.map((target) => (
                  <div
                    key={target.title}
                    className="rounded-xl border border-landing-line dark:border-white/10 bg-landing-alt/55 dark:bg-[#130f1e] p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-sm font-bold text-landing-ink dark:text-gray-100">
                        {t(target.title)}
                      </h4>
                      <span className="shrink-0 px-2 py-0.5 rounded-md font-mono text-[11px] font-semibold bg-landing-panel dark:bg-[#0b0912] border border-landing-line dark:border-white/10 text-primary dark:text-purple-300">
                        {t(target.format)}
                      </span>
                    </div>
                    <p className="text-sm text-landing-body dark:text-gray-300 leading-relaxed">
                      {t(target.body)}
                    </p>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <a
                  href="https://github.com/mimmosowlo/flectos-desktop/releases/latest"
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${BTN_PRIMARY} px-5 py-2.5 text-sm`}
                >
                  <Icon name="download" className="w-4 h-4" />
                  {t('landing.desktop.ctaReleases')}
                </a>
                <a
                  href="https://github.com/mimmosowlo/flectos-desktop"
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${BTN_GHOST} px-5 py-2.5 text-sm`}
                >
                  <Icon name="link" className="w-4 h-4" />
                  {t('landing.desktop.ctaSource')}
                </a>
                <span className="text-xs text-landing-muted dark:text-gray-400">
                  {t('landing.desktop.checksumNote')}
                </span>
              </div>
            </div>

            <div
              id="pwa-ios"
              className={`${CARD_SURFACE} scroll-mt-24 mt-6 p-6 sm:p-7 space-y-4`}
            >
              <div className="space-y-1.5">
                <h3 className="text-base sm:text-lg font-bold text-landing-ink dark:text-gray-100">
                  {t('landing.iosPwa.title')}
                </h3>
                <p className="text-sm sm:text-base text-landing-body dark:text-gray-400 leading-relaxed max-w-[72ch]">
                  {t('landing.iosPwa.intro')}
                </p>
              </div>
              <ol className="grid gap-3 md:grid-cols-3">
                {[t('landing.iosPwa.step1'), t('landing.iosPwa.step2'), t('landing.iosPwa.step3')].map((step, i) => (
                  <li
                    key={i}
                    className="rounded-xl border border-landing-line dark:border-white/10 bg-landing-alt/55 dark:bg-[#130f1e] p-4 text-sm text-landing-body dark:text-gray-300 leading-relaxed"
                  >
                    <span className="font-mono text-xs font-bold text-primary dark:text-purple-400 block mb-1">
                      0{i + 1}
                    </span>
                    {step}
                  </li>
                ))}
              </ol>
              <div>
                <Link to="/login" className={`${BTN_GHOST} px-5 py-2.5 text-sm`}>
                  {t('landing.iosPwa.cta')}
                </Link>
              </div>
            </div>
          </section>
        </Reveal>

        {/* ── Sotto il cofano & Relay ─────────────────────────────────────── */}
        <Reveal id="sotto-il-cofano" className="border-t border-landing-line dark:border-white/10">
          <section className="max-w-6xl mx-auto px-5 py-20" aria-labelledby="cofano-titolo">
            <SectionHead
              id="cofano-titolo"
              title={t('landing.under.title')}
              sub={t('landing.under.sub')}
            />
            <div className="grid gap-6 lg:grid-cols-12 items-start">
              <dl className={`${CARD_SURFACE} lg:col-span-6 p-6 grid gap-5`}>
                <div>
                  <dt className="text-xs font-mono font-semibold uppercase tracking-[0.12em] text-primary dark:text-purple-400">
                    {t('landing.under.protocol.label')}
                  </dt>
                  <dd className="mt-1.5 text-sm sm:text-base leading-relaxed text-landing-body dark:text-gray-300">
                    {t('landing.under.protocol.body')}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-mono font-semibold uppercase tracking-[0.12em] text-primary dark:text-purple-400">
                    {t('landing.under.crypto.label')}
                  </dt>
                  <dd className="mt-1.5 text-sm sm:text-base leading-relaxed text-landing-body dark:text-gray-300">
                    <Trans k="landing.under.crypto.body" code={Code} />
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-mono font-semibold uppercase tracking-[0.12em] text-primary dark:text-purple-400">
                    {t('landing.under.relays.label')}
                  </dt>
                  <dd className="mt-1.5 text-sm sm:text-base leading-relaxed text-landing-body dark:text-gray-300">
                    {t('landing.under.relays.body')}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-mono font-semibold uppercase tracking-[0.12em] text-primary dark:text-purple-400">
                    {t('landing.under.interop.label')}
                  </dt>
                  <dd className="mt-1.5 text-sm sm:text-base leading-relaxed text-landing-body dark:text-gray-300">
                    <Trans k="landing.under.interop.body" code={Code} />
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-mono font-semibold uppercase tracking-[0.12em] text-primary dark:text-purple-400">
                    {t('landing.under.code.label')}
                  </dt>
                  <dd className="mt-1.5 text-sm sm:text-base leading-relaxed text-landing-body dark:text-gray-300">
                    <p>{t('landing.under.code.body')}</p>
                    <div className="flex flex-wrap gap-x-5 gap-y-2 mt-2.5">
                      {CODE_REPOS.map((repo) => (
                        <a
                          key={repo.href}
                          href={repo.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary dark:text-purple-400 hover:underline"
                        >
                          <Icon name="link" className="w-4 h-4" />
                          {t(repo.label)}
                        </a>
                      ))}
                    </div>
                  </dd>
                </div>
              </dl>

              <div className="lg:col-span-6 space-y-5">
                <div className={`${CARD_SURFACE} p-6 space-y-4`}>
                  <div>
                    <h3 className="text-lg font-bold text-landing-ink dark:text-gray-100">
                      {t('landing.relays.title')}
                    </h3>
                    <p className="mt-1 text-sm text-landing-body dark:text-gray-400">
                      {t('landing.relays.sub')}
                    </p>
                  </div>
                  <ul className="border border-landing-line dark:border-white/10 rounded-xl overflow-hidden">
                    {DEFAULT_RELAYS.map((r) => (
                      <li
                        key={r}
                        className="flex flex-wrap items-center gap-2 px-3.5 py-3 border-t first:border-t-0 border-landing-line dark:border-white/10 bg-landing-alt/40 dark:bg-[#130f1e]"
                      >
                        <code className="font-mono text-xs sm:text-sm text-landing-ink dark:text-gray-100 break-all">{r}</code>
                        <span className="ml-auto text-[11px] font-semibold uppercase tracking-[0.06em] text-landing-muted dark:text-gray-400">
                          {t('landing.relays.tag')}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className={`${CARD_SURFACE} p-6 text-sm sm:text-base leading-relaxed text-landing-body dark:text-gray-300`}>
                  <strong className="font-bold text-landing-ink dark:text-gray-100">{t('landing.relays.operator.lead')}</strong>{' '}
                  <Trans k="landing.relays.operator.body" code={Code} />
                </div>
              </div>
            </div>
          </section>
        </Reveal>

        {/* ── Domande scomode ─────────────────────────────────────────────── */}
        <Reveal id="domande" className="border-t border-landing-line dark:border-white/10">
          <section className="max-w-4xl mx-auto px-5 py-20" aria-labelledby="faq-titolo">
            <SectionHead id="faq-titolo" title={t('landing.faq.title')} />
            <div className="space-y-3">
              {DOMANDE.map((d) => (
                <details
                  key={d.domanda}
                  className={`${CARD_SURFACE} group px-5 open:border-primary/40 dark:open:border-purple-400/40`}
                >
                  <summary className="flex items-center gap-3 cursor-pointer list-none py-4 text-base sm:text-[17px] font-semibold text-landing-ink dark:text-gray-100">
                    {t(d.domanda)}
                    <span className="ml-auto text-primary dark:text-purple-400 text-xl font-normal group-open:hidden shrink-0" aria-hidden="true">+</span>
                    <span className="ml-auto hidden text-primary dark:text-purple-400 text-xl font-normal group-open:inline shrink-0" aria-hidden="true">–</span>
                  </summary>
                  <p className="pb-5 text-sm sm:text-base leading-relaxed text-landing-body dark:text-gray-400 max-w-[70ch]">
                    {t(d.risposta)}
                  </p>
                </details>
              ))}
            </div>
          </section>
        </Reveal>

        {/* ── Sostegno ────────────────────────────────────────────────────── */}
        <Reveal className="border-t border-landing-line dark:border-white/10">
          <section className="max-w-4xl mx-auto px-5 py-20" aria-labelledby="sostegno-titolo">
            <div className="hero-glow relative overflow-hidden text-center rounded-[24px] border border-primary/25 dark:border-purple-400/30 px-6 py-12">
              <OrbitBackdrop className="opacity-[0.16] dark:opacity-35" />
              <div className="relative">
                <h2 id="sostegno-titolo" className="text-2xl sm:text-3xl font-bold tracking-tight text-landing-ink dark:text-gray-50">
                  {t('landing.support.title')}
                </h2>
                <p className="mt-3 mx-auto max-w-[50ch] text-base leading-relaxed text-landing-body dark:text-gray-300">
                  {t('landing.support.body')}
                </p>
                <DonateButton className={`${BTN_PRIMARY} mt-7 px-7 py-3.5 text-sm sm:text-base`}>
                  <Icon name="bolt" className="w-4 h-4" />
                  {t('landing.support.title')}
                </DonateButton>
              </div>
            </div>
          </section>
        </Reveal>
      </main>

      {/* Footer */}
      <footer className="border-t border-landing-line dark:border-white/10">
        <div className="max-w-6xl mx-auto px-5 py-8 flex flex-col sm:flex-row gap-5 sm:items-center sm:justify-between text-sm text-landing-body dark:text-gray-400">
          <div className="flex items-center gap-2.5">
            <img src={logoSvg} alt="" aria-hidden="true" className="w-6 h-6 rounded" />
            <span>{t('landing.footer.tagline', { year: new Date().getFullYear() })}</span>
          </div>
          <nav aria-label={t('landing.footer.legalNav')} className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <LocaleSwitcher />
            <DonateButton className="py-3 inline-flex items-center gap-1.5 hover:text-primary dark:hover:text-purple-400 transition-colors">
              <Icon name="bolt" className="w-4 h-4" />
              {t('landing.nav.donate')}
            </DonateButton>
            <a href="#desktop-download" className="py-3 hover:text-primary dark:hover:text-purple-400 transition-colors">{t('landing.footer.desktop')}</a>
            <Link to="/beta" className="py-3 hover:text-primary dark:hover:text-purple-400 transition-colors">{t('landing.footer.android')}</Link>
            <Link to="/privacy" className="py-3 hover:text-primary dark:hover:text-purple-400 transition-colors">{t('landing.footer.privacy')}</Link>
            <Link to="/terms" className="py-3 hover:text-primary dark:hover:text-purple-400 transition-colors">{t('landing.footer.terms')}</Link>
            <Link to="/security" className="py-3 hover:text-primary dark:hover:text-purple-400 transition-colors">{t('landing.footer.security')}</Link>
            <a
              href="https://github.com/mimmosowlo/flectos-web"
              target="_blank"
              rel="noopener noreferrer"
              className="py-3 hover:text-primary dark:hover:text-purple-400 transition-colors"
              title={t('landing.footer.code.title')}
            >
              {t('landing.footer.code')}
            </a>
          </nav>
        </div>
      </footer>
    </div>
  )
}
