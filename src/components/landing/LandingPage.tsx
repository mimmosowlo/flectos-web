import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { ThemeToggle } from '../ui/ThemeToggle'
import { DonateButton } from '../donate/DonateButton'
import { Icon } from '../ui/Icon'
import { useTranslation, type TranslationKey } from '../../i18n'
import { useThemeStore } from '../../store/themeStore'
import { LocaleSwitcher } from '../ui/LocaleSwitcher'
import { LocaleSuggestion } from '../ui/LocaleSuggestion'
import { ProductPreview } from './ProductPreview'
import brandIcon from '../../assets/brand-icon.webp'

const BTN_PRIMARY =
  'inline-flex items-center justify-center gap-2 rounded-full font-semibold transition-all duration-200 ease-out-expo ' +
  'bg-gradient-to-br from-primary to-primary-light text-white ' +
  'shadow-[0_12px_28px_-10px_rgba(107,33,168,0.58)] hover:brightness-110 hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] ' +
  'dark:from-purple-500 dark:to-purple-400 dark:text-[#07050b] dark:shadow-[0_12px_30px_-12px_rgba(168,85,247,0.55)]'

const BTN_GHOST =
  'inline-flex items-center justify-center gap-2 rounded-full font-semibold transition-all duration-200 ease-out-expo ' +
  'border border-landing-outline/80 bg-landing-panel text-landing-ink hover:bg-landing-alt hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] ' +
  'dark:border-purple-400/35 dark:bg-[#0d0a14] dark:text-gray-100 dark:hover:bg-[#161124]'

const CARD_SURFACE =
  'rounded-[22px] border border-landing-line bg-landing-panel shadow-[0_16px_42px_-30px_rgba(46,16,101,0.22)] ' +
  'dark:border-purple-400/15 dark:bg-[#0d0a14] dark:shadow-[0_22px_54px_-32px_rgba(0,0,0,0.85)]'

function scrollToSection(id: string) {
  const el = document.getElementById(id)
  if (!el) return
  const reduced =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' })
}

function BetaBadge({ className = '' }: { className?: string }) {
  const { t } = useTranslation()
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold tracking-wide border border-primary/25 bg-primary/10 text-primary dark:border-purple-400/30 dark:bg-purple-500/15 dark:text-purple-300 ${className}`}
    >
      {t('landing.betaBadge')}
    </span>
  )
}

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
    const safety = window.setTimeout(() => setShown(true), 2500)
    return () => {
      io.disconnect()
      window.clearTimeout(safety)
    }
  }, [])

  return (
    <div
      id={id}
      ref={ref}
      className={`scroll-mt-20 transition-[opacity,transform] duration-700 ease-out-expo ${
        shown ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'
      } ${className}`}
    >
      {children}
    </div>
  )
}

function OrbitBackdrop({ className = 'opacity-[0.18] dark:opacity-40' }: { className?: string }) {
  return (
    <svg
      className={`pointer-events-none absolute inset-0 w-full h-full ${className}`}
      viewBox="0 0 600 400"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <g className="landing-orbit-slow" style={{ transformOrigin: '445px 135px' }}>
        <ellipse cx="445" cy="135" rx="235" ry="120" transform="rotate(26 445 135)" stroke="#A855F7" strokeWidth="1.1" fill="none" />
        <ellipse cx="445" cy="135" rx="235" ry="120" transform="rotate(-30 445 135)" stroke="#A855F7" strokeWidth="1" fill="none" opacity="0.55" />
        <circle cx="445" cy="135" r="3" fill="#A855F7" />
        <circle cx="245" cy="68" r="2.5" fill="#A855F7" opacity="0.6" />
        <circle cx="570" cy="215" r="2.5" fill="#A855F7" />
      </g>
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
  eyebrow: string
  title: string
  sub?: string
}) {
  return (
    <div className="text-center mb-12">
      <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold tracking-wide bg-primary/10 text-primary dark:bg-purple-500/15 dark:text-purple-300 mb-3">
        {eyebrow}
      </span>
      <h2 id={id} className="text-3xl sm:text-4xl font-extrabold tracking-tight text-landing-ink dark:text-gray-50">
        {title}
      </h2>
      {sub && (
        <p className="mt-3 mx-auto max-w-[58ch] text-base sm:text-lg leading-relaxed text-landing-body dark:text-gray-300">
          {sub}
        </p>
      )}
    </div>
  )
}

const FAQ_ITEMS: { q: TranslationKey; a: TranslationKey }[] = [
  { q: 'landing.faq.q1', a: 'landing.faq.a1' },
  { q: 'landing.faq.q2', a: 'landing.faq.a2' },
  { q: 'landing.faq.q3', a: 'landing.faq.a3' },
  { q: 'landing.faq.q4', a: 'landing.faq.a4' },
  { q: 'landing.faq.q5', a: 'landing.faq.a5' },
  { q: 'landing.faq.q6', a: 'landing.faq.a6' },
]

export function LandingPage() {
  const { t } = useTranslation()
  const isDark = useThemeStore((s) => s.theme === 'dark')

  return (
    <div className="h-full overflow-y-auto landing-theme-surface bg-landing-bg dark:bg-[#050507] text-landing-ink dark:text-gray-100">
      <button
        type="button"
        onClick={() => scrollToSection('contenuto')}
        className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2 focus:rounded-lg focus:bg-primary focus:text-white"
      >
        {t('landing.skipToContent')}
      </button>

      <LocaleSuggestion />

      {/* 1. Sticky Navbar */}
      <header
        className="sticky top-0 z-30 backdrop-blur-md landing-theme-surface bg-landing-bg/85 dark:bg-[#050507]/85 border-b border-landing-line dark:border-white/10"
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
      >
        <nav
          className="max-w-6xl mx-auto px-4 sm:px-5 h-16 flex items-center justify-between gap-2 sm:gap-4"
          aria-label={t('landing.nav.main')}
        >
          <div className="flex items-center gap-2 shrink-0">
            <Link
              to="/"
              aria-label="Flectos"
              className="flex items-center gap-2.5 h-11 touch:min-w-11 font-bold text-lg tracking-wide shrink-0"
            >
              <img src={brandIcon} alt="" aria-hidden="true" className="w-8 h-8 rounded-lg ring-1 ring-purple-500/25 shadow-sm" />
              <span className="hidden min-[380px]:inline">FLECTOS</span>
            </Link>
            <BetaBadge className="hidden min-[360px]:inline-flex" />
          </div>

          <div className="hidden lg:flex items-center gap-5 text-sm font-medium text-landing-body dark:text-gray-300">
            <button
              type="button"
              onClick={() => scrollToSection('funzioni')}
              className="hover:text-primary dark:hover:text-purple-300 transition-colors"
            >
              {t('landing.nav.features')}
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('preview')}
              className="hover:text-primary dark:hover:text-purple-300 transition-colors"
            >
              {t('landing.nav.preview')}
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('piattaforme')}
              className="hover:text-primary dark:hover:text-purple-300 transition-colors"
            >
              {t('landing.nav.platforms')}
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('domande')}
              className="hover:text-primary dark:hover:text-purple-300 transition-colors"
            >
              {t('landing.nav.faq')}
            </button>
            <Link
              to="/how-it-works"
              className="text-landing-muted dark:text-gray-400 hover:text-primary dark:hover:text-purple-300 transition-colors"
            >
              {t('landing.nav.howItWorks')}
            </Link>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <LocaleSwitcher className="hidden sm:inline-flex" />
            <ThemeToggle className="w-10 h-10 sm:w-11 sm:h-11 flex items-center justify-center" />
            <Link to="/login" className={`${BTN_PRIMARY} h-10 sm:h-11 px-3.5 sm:px-4 text-xs sm:text-sm whitespace-nowrap`}>
              {t('landing.nav.openApp')}
            </Link>
          </div>
        </nav>
      </header>

      <main id="contenuto">
        {/* 2. Hero */}
        <section className="hero-glow relative overflow-hidden">
          <OrbitBackdrop />
          <div className="relative max-w-6xl mx-auto px-4 sm:px-5 pt-12 pb-16 lg:pt-20 lg:pb-24 grid lg:grid-cols-12 gap-10 lg:gap-8 items-center">
            <div className="lg:col-span-6 text-center lg:text-left">
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold border border-primary/25 bg-primary/10 text-primary dark:border-purple-400/30 dark:bg-purple-500/15 dark:text-purple-300">
                <span className="w-1.5 h-1.5 rounded-full bg-primary dark:bg-purple-400 landing-pulse" aria-hidden="true" />
                {t('landing.hero.badge')}
              </div>

              <h1 className="mt-5 text-4xl sm:text-5xl lg:text-[58px] font-extrabold tracking-[-0.03em] leading-[1.05] text-landing-ink dark:text-gray-50">
                {t('landing.hero.titleLead')}
                <br />
                <span className="text-primary dark:text-purple-400">{t('landing.hero.titleAccent')}</span>
              </h1>

              <p className="mt-5 text-base sm:text-lg text-landing-body dark:text-gray-300 leading-relaxed max-w-[44ch] mx-auto lg:mx-0">
                {t('landing.hero.body')}
              </p>

              <div className="mt-8 flex flex-col sm:flex-row gap-3 justify-center lg:justify-start">
                <Link to="/login" className={`${BTN_PRIMARY} px-7 py-3.5 text-sm sm:text-base whitespace-nowrap`}>
                  {t('landing.hero.ctaPrimary')}
                </Link>
                <button
                  type="button"
                  onClick={() => scrollToSection('piattaforme')}
                  className={`${BTN_GHOST} px-6 py-3.5 text-sm sm:text-base whitespace-nowrap`}
                >
                  <Icon name="download" className="w-4 h-4 shrink-0" />
                  {t('landing.hero.ctaSecondary')}
                </button>
              </div>

              <p className="mt-4 text-xs sm:text-sm font-medium text-landing-muted dark:text-gray-400">
                {t('landing.hero.microcopy')}
              </p>
            </div>

            <div className="lg:col-span-6 relative flex items-center justify-center">
              <div className="relative w-full max-w-[430px] sm:max-w-[470px] aspect-square flex items-center justify-center">
                <img
                  src={isDark ? '/landing/hero-orb-dark.webp' : '/landing/hero-orb-light.webp'}
                  alt={t('landing.hero.orbAlt')}
                  width={744}
                  height={744}
                  fetchPriority="high"
                  decoding="async"
                  className={`w-full h-full object-contain landing-float select-none ${
                    isDark
                      ? 'drop-shadow-[0_28px_48px_rgba(124,58,237,0.28)]'
                      : 'drop-shadow-[0_24px_40px_rgba(107,33,168,0.16)]'
                  }`}
                />

                {/* Subtle glass confirmation chip anchored near lower-left */}
                <div
                  aria-hidden="true"
                  className="absolute bottom-4 left-2 sm:left-0 rounded-2xl border border-landing-line dark:border-purple-400/25 bg-landing-panel/90 dark:bg-[#0d0a14]/90 backdrop-blur-md px-3.5 py-2.5 shadow-[0_18px_40px_-20px_rgba(46,16,101,0.3)] dark:shadow-[0_20px_44px_-18px_rgba(124,58,237,0.32)] flex items-center gap-2.5 motion-pop-in transition-transform duration-300 ease-out-expo hover:-translate-y-0.5"
                >
                  <span className="w-8 h-8 rounded-xl bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300 flex items-center justify-center shrink-0">
                    <Icon name="lock" className="w-4 h-4" />
                  </span>
                  <div className="leading-tight">
                    <p className="text-xs font-bold text-landing-ink dark:text-gray-100">
                      {t('landing.hero.floatChipTitle')}
                    </p>
                    <p className="text-[11px] text-landing-muted dark:text-gray-400">
                      {t('landing.hero.floatChipSub')}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 3. Everyday Benefits */}
        <Reveal id="funzioni" className="border-t border-landing-line dark:border-white/10">
          <section className="max-w-6xl mx-auto px-4 sm:px-5 py-20" aria-labelledby="funzioni-titolo">
            <SectionHead
              id="funzioni-titolo"
              eyebrow={t('landing.benefits.eyebrow')}
              title={t('landing.benefits.title')}
              sub={t('landing.benefits.sub')}
            />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Chat, groups & voice notes */}
              <article className={`${CARD_SURFACE} bento-card group p-6 sm:p-7 flex flex-col sm:flex-row items-center sm:items-start gap-5`}>
                <img
                  src="/landing/feature-chat-3d.webp"
                  alt={t('landing.benefits.chat.alt')}
                  width={440}
                  height={440}
                  loading="lazy"
                  decoding="async"
                  className="w-28 h-28 sm:w-32 sm:h-32 object-contain shrink-0 transition-transform duration-300 ease-out-expo group-hover:scale-[1.05] group-hover:-translate-y-0.5"
                />
                <div className="space-y-2 text-center sm:text-left">
                  <h3 className="text-xl font-bold text-landing-ink dark:text-gray-50">
                    {t('landing.benefits.chat.title')}
                  </h3>
                  <p className="text-sm sm:text-base leading-relaxed text-landing-body dark:text-gray-300">
                    {t('landing.benefits.chat.body')}
                  </p>
                </div>
              </article>

              {/* Voice & video calls */}
              <article className={`${CARD_SURFACE} bento-card group p-6 sm:p-7 flex flex-col sm:flex-row items-center sm:items-start gap-5`}>
                <img
                  src="/landing/feature-calls-3d.webp"
                  alt={t('landing.benefits.calls.alt')}
                  width={440}
                  height={440}
                  loading="lazy"
                  decoding="async"
                  className="w-28 h-28 sm:w-32 sm:h-32 object-contain shrink-0 transition-transform duration-300 ease-out-expo group-hover:scale-[1.05] group-hover:-translate-y-0.5"
                />
                <div className="space-y-2 text-center sm:text-left">
                  <h3 className="text-xl font-bold text-landing-ink dark:text-gray-50">
                    {t('landing.benefits.calls.title')}
                  </h3>
                  <p className="text-sm sm:text-base leading-relaxed text-landing-body dark:text-gray-300">
                    {t('landing.benefits.calls.body')}
                  </p>
                </div>
              </article>

              {/* Files & personal Drive */}
              <article className={`${CARD_SURFACE} bento-card group p-6 sm:p-7 flex flex-col sm:flex-row items-center sm:items-start gap-5`}>
                <img
                  src="/landing/feature-drive-3d.webp"
                  alt={t('landing.benefits.drive.alt')}
                  width={440}
                  height={440}
                  loading="lazy"
                  decoding="async"
                  className="w-28 h-28 sm:w-32 sm:h-32 object-contain shrink-0 transition-transform duration-300 ease-out-expo group-hover:scale-[1.05] group-hover:-translate-y-0.5"
                />
                <div className="space-y-2 text-center sm:text-left">
                  <h3 className="text-xl font-bold text-landing-ink dark:text-gray-50">
                    {t('landing.benefits.drive.title')}
                  </h3>
                  <p className="text-sm sm:text-base leading-relaxed text-landing-body dark:text-gray-300">
                    {t('landing.benefits.drive.body')}
                  </p>
                </div>
              </article>

              {/* Simple access & verifiable contacts */}
              <article className={`${CARD_SURFACE} bento-card group p-6 sm:p-7 flex flex-col justify-between gap-5`}>
                <div className="space-y-2 text-center sm:text-left">
                  <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-primary/10 text-primary dark:bg-purple-500/15 dark:text-purple-300 mx-auto sm:mx-0 transition-transform duration-300 ease-out-expo group-hover:scale-[1.05] group-hover:-translate-y-0.5">
                    <Icon name="fingerprint" className="w-6 h-6" />
                  </div>
                  <h3 className="text-xl font-bold text-landing-ink dark:text-gray-50">
                    {t('landing.benefits.access.title')}
                  </h3>
                  <p className="text-sm sm:text-base leading-relaxed text-landing-body dark:text-gray-300">
                    {t('landing.benefits.access.body')}
                  </p>
                </div>
                <div className="flex flex-wrap justify-center sm:justify-start gap-2 text-xs font-medium">
                  {([
                    { icon: 'key' as const, label: 'landing.benefits.access.pill1' as TranslationKey },
                    { icon: 'qr' as const, label: 'landing.benefits.access.pill2' as TranslationKey },
                    { icon: 'user' as const, label: 'landing.benefits.access.pill3' as TranslationKey },
                    { icon: 'alert' as const, label: 'landing.benefits.access.pill4' as TranslationKey },
                  ]).map((pill) => (
                    <span
                      key={pill.label}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-landing-alt dark:bg-[#130f1e] border border-landing-line dark:border-white/10 text-landing-ink dark:text-gray-200 transition-colors hover:border-primary/35 dark:hover:border-purple-400/35"
                    >
                      <Icon name={pill.icon} className="w-3.5 h-3.5 text-primary dark:text-purple-300" />
                      {t(pill.label)}
                    </span>
                  ))}
                </div>
              </article>
            </div>
          </section>
        </Reveal>

        {/* 4. Faithful Product Preview */}
        <Reveal id="preview" className="border-t border-landing-line dark:border-white/10 bg-landing-alt/40 dark:bg-[#08060d]">
          <section className="max-w-6xl mx-auto px-4 sm:px-5 py-20" aria-labelledby="anteprima-titolo">
            <SectionHead
              id="anteprima-titolo"
              eyebrow={t('landing.preview.eyebrow')}
              title={t('landing.preview.title')}
              sub={t('landing.preview.sub')}
            />
            <ProductPreview />
          </section>
        </Reveal>

        {/* 5. Platforms (Web, Android, Desktop — all Beta) */}
        <Reveal id="piattaforme" className="border-t border-landing-line dark:border-white/10">
          <section className="max-w-6xl mx-auto px-4 sm:px-5 py-20" aria-labelledby="piattaforme-titolo">
            <SectionHead
              id="piattaforme-titolo"
              eyebrow={t('landing.platforms.eyebrow')}
              title={t('landing.platforms.title')}
              sub={t('landing.platforms.sub')}
            />

            <div className="mb-10 flex flex-col items-center gap-4">
              <img
                src="/landing/platforms-devices-3d.webp"
                alt={t('landing.platforms.imageAlt')}
                width={780}
                height={558}
                loading="lazy"
                decoding="async"
                className="w-full max-w-[420px] h-auto object-contain"
              />
              <p className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs sm:text-sm font-medium border border-primary/20 bg-primary/10 text-landing-ink dark:border-purple-400/25 dark:bg-purple-500/10 dark:text-gray-200 text-center">
                <span className="w-2 h-2 rounded-full bg-primary dark:bg-purple-400 shrink-0" aria-hidden="true" />
                {t('landing.platforms.betaBanner')}
              </p>
            </div>

            <div className="grid gap-6 lg:grid-cols-3">
              {/* Card 1: Web */}
              <article className={`${CARD_SURFACE} bento-card group p-6 sm:p-7 flex flex-col justify-between gap-6`}>
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center justify-center w-11 h-11 rounded-2xl bg-primary/10 text-primary dark:bg-purple-500/15 dark:text-purple-300 transition-transform duration-300 ease-out-expo group-hover:scale-105">
                      <Icon name="devices" className="w-5 h-5" />
                    </span>
                    <BetaBadge />
                  </div>
                  <div>
                    <h3 className="text-xl font-bold text-landing-ink dark:text-gray-50">
                      {t('landing.platforms.web.title')}
                    </h3>
                    <p className="mt-2 text-sm sm:text-base leading-relaxed text-landing-body dark:text-gray-300">
                      {t('landing.platforms.web.desc')}
                    </p>
                  </div>

                  <details className="group/ios rounded-2xl border border-landing-line dark:border-white/10 bg-landing-alt/55 dark:bg-[#130f1e] px-4 py-3 text-sm transition-colors hover:border-primary/30 dark:hover:border-purple-400/30">
                    <summary className="flex items-center justify-between gap-2 cursor-pointer list-none font-semibold text-landing-ink dark:text-gray-100">
                      <span>{t('landing.platforms.web.iosSummary')}</span>
                      <Icon name="chevronDown" className="w-4 h-4 text-primary dark:text-purple-300 shrink-0 transition-transform duration-200 ease-out-expo group-open/ios:rotate-180" />
                    </summary>
                    <div className="mt-3 space-y-2 text-xs sm:text-sm text-landing-body dark:text-gray-300 leading-relaxed motion-banner-in">
                      <p>{t('landing.platforms.web.iosBody')}</p>
                      <ol className="list-decimal pl-5 space-y-1">
                        <li>{t('landing.platforms.web.iosStep1')}</li>
                        <li>{t('landing.platforms.web.iosStep2')}</li>
                        <li>{t('landing.platforms.web.iosStep3')}</li>
                      </ol>
                    </div>
                  </details>
                </div>

                <Link to="/login" className={`${BTN_PRIMARY} w-full py-3 px-4 text-sm`}>
                  {t('landing.platforms.web.cta')}
                </Link>
              </article>

              {/* Card 2: Android */}
              <article className={`${CARD_SURFACE} bento-card group p-6 sm:p-7 flex flex-col justify-between gap-6`}>
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center justify-center w-11 h-11 rounded-2xl bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300 transition-transform duration-300 ease-out-expo group-hover:scale-105">
                      <Icon name="download" className="w-5 h-5" />
                    </span>
                    <BetaBadge />
                  </div>
                  <div>
                    <h3 className="text-xl font-bold text-landing-ink dark:text-gray-50">
                      {t('landing.platforms.android.title')}
                    </h3>
                    <p className="mt-2 text-sm sm:text-base leading-relaxed text-landing-body dark:text-gray-300">
                      {t('landing.platforms.android.desc')}
                    </p>
                  </div>
                  <p className="rounded-2xl border border-landing-line dark:border-white/10 bg-landing-alt/55 dark:bg-[#130f1e] px-4 py-3 text-xs sm:text-sm text-landing-body dark:text-gray-300 leading-relaxed">
                    {t('landing.platforms.android.note')}
                  </p>
                </div>

                <div className="space-y-2.5">
                  <Link to="/beta" className={`${BTN_PRIMARY} w-full py-3 px-4 text-sm`}>
                    <Icon name="download" className="w-4 h-4" />
                    {t('landing.platforms.android.ctaPrimary')}
                  </Link>
                  <a
                    href="https://github.com/mimmosowlo/flectos-android/releases"
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`${BTN_GHOST} w-full py-2.5 px-4 text-sm`}
                  >
                    <Icon name="link" className="w-4 h-4" />
                    {t('landing.platforms.android.ctaSecondary')}
                  </a>
                </div>
              </article>

              {/* Card 3: Desktop */}
              <article className={`${CARD_SURFACE} bento-card group p-6 sm:p-7 flex flex-col justify-between gap-6`}>
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center justify-center w-11 h-11 rounded-2xl bg-primary/10 text-primary dark:bg-purple-500/15 dark:text-purple-300 transition-transform duration-300 ease-out-expo group-hover:scale-105">
                      <Icon name="monitor" className="w-5 h-5" />
                    </span>
                    <BetaBadge />
                  </div>
                  <div>
                    <h3 className="text-xl font-bold text-landing-ink dark:text-gray-50">
                      {t('landing.platforms.desktop.title')}
                    </h3>
                    <p className="mt-2 text-sm sm:text-base leading-relaxed text-landing-body dark:text-gray-300">
                      {t('landing.platforms.desktop.desc')}
                    </p>
                  </div>
                  <ul className="rounded-2xl border border-landing-line dark:border-white/10 bg-landing-alt/55 dark:bg-[#130f1e] px-4 py-3 space-y-1.5 text-xs sm:text-sm text-landing-body dark:text-gray-300 leading-relaxed">
                    <li>{t('landing.platforms.desktop.linuxNote')}</li>
                    <li>{t('landing.platforms.desktop.windowsNote')}</li>
                    <li>{t('landing.platforms.desktop.macosNote')}</li>
                  </ul>
                  <p className="text-xs text-landing-muted dark:text-gray-400">
                    {t('landing.platforms.desktop.checksumNote')}
                  </p>
                </div>

                <div className="space-y-2.5">
                  <a
                    href="https://github.com/mimmosowlo/flectos-desktop/releases/latest"
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`${BTN_PRIMARY} w-full py-3 px-4 text-sm`}
                  >
                    <Icon name="download" className="w-4 h-4" />
                    {t('landing.platforms.desktop.ctaPrimary')}
                  </a>
                  <a
                    href="https://github.com/mimmosowlo/flectos-desktop"
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`${BTN_GHOST} w-full py-2.5 px-4 text-sm`}
                  >
                    <Icon name="link" className="w-4 h-4" />
                    {t('landing.platforms.desktop.ctaSecondary')}
                  </a>
                </div>
              </article>
            </div>
          </section>
        </Reveal>

        {/* 6. Trust & Privacy */}
        <Reveal id="fiducia" className="border-t border-landing-line dark:border-white/10 bg-landing-alt/40 dark:bg-[#08060d]">
          <section className="max-w-6xl mx-auto px-4 sm:px-5 py-20" aria-labelledby="fiducia-titolo">
            <div className="grid lg:grid-cols-12 gap-10 items-center">
              <div className="lg:col-span-5 flex justify-center">
                <div className="w-full max-w-[340px] aspect-square flex items-center justify-center">
                  <img
                    src={isDark ? '/landing/privacy-shield-dark.webp' : '/landing/privacy-shield-light.webp'}
                    alt={t('landing.trust.imageAlt')}
                    width={600}
                    height={600}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-contain landing-float drop-shadow-[0_20px_36px_rgba(107,33,168,0.14)] dark:drop-shadow-[0_24px_42px_rgba(124,58,237,0.24)]"
                  />
                </div>
              </div>

              <div className="lg:col-span-7 space-y-6">
                <div className="space-y-3 text-center lg:text-left">
                  <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold tracking-wide bg-emerald-500/12 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                    {t('landing.trust.eyebrow')}
                  </span>
                  <h2 id="fiducia-titolo" className="text-3xl sm:text-4xl font-extrabold tracking-tight text-landing-ink dark:text-gray-50">
                    {t('landing.trust.title')}
                  </h2>
                  <p className="text-base sm:text-lg leading-relaxed text-landing-body dark:text-gray-300 max-w-[58ch] mx-auto lg:mx-0">
                    {t('landing.trust.sub')}
                  </p>
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  {(['p1', 'p2', 'p3'] as const).map((k, idx) => (
                    <article key={k} className={`${CARD_SURFACE} bento-card p-5 space-y-2`}>
                      <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-primary/10 text-primary dark:bg-purple-500/15 dark:text-purple-300">
                        <Icon name={idx === 0 ? 'lock' : idx === 1 ? 'eyeOff' : 'shield'} className="w-4 h-4" />
                      </span>
                      <h3 className="text-sm sm:text-base font-bold text-landing-ink dark:text-gray-100">
                        {t(`landing.trust.${k}.title` as TranslationKey)}
                      </h3>
                      <p className="text-xs sm:text-sm leading-relaxed text-landing-body dark:text-gray-300">
                        {t(`landing.trust.${k}.body` as TranslationKey)}
                      </p>
                    </article>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-center lg:justify-start gap-4 pt-1">
                  <Link to="/how-it-works" className={`${BTN_GHOST} px-5 py-2.5 text-sm`}>
                    <Icon name="shield" className="w-4 h-4" />
                    {t('landing.trust.techCta')}
                  </Link>
                  <Link to="/privacy" className="text-sm font-medium text-primary dark:text-purple-300 hover:underline">
                    {t('landing.trust.privacyLink')}
                  </Link>
                </div>
              </div>
            </div>
          </section>
        </Reveal>

        {/* 7. Essential FAQs */}
        <Reveal id="domande" className="border-t border-landing-line dark:border-white/10">
          <section className="max-w-4xl mx-auto px-4 sm:px-5 py-20" aria-labelledby="faq-titolo">
            <SectionHead
              id="faq-titolo"
              eyebrow={t('landing.faq.eyebrow')}
              title={t('landing.faq.title')}
            />
            <div className="space-y-3">
              {FAQ_ITEMS.map((item) => (
                <details
                  key={item.q}
                  className={`${CARD_SURFACE} group px-5 transition-colors duration-200 hover:border-primary/30 dark:hover:border-purple-400/30 open:border-primary/40 dark:open:border-purple-400/40`}
                >
                  <summary className="flex items-center gap-3 cursor-pointer list-none py-4 text-base sm:text-[17px] font-semibold text-landing-ink dark:text-gray-100">
                    <span>{t(item.q)}</span>
                    <Icon name="chevronDown" className="ml-auto w-5 h-5 text-primary dark:text-purple-400 shrink-0 transition-transform duration-200 ease-out-expo group-open:rotate-180" />
                  </summary>
                  <p className="pb-5 text-sm sm:text-base leading-relaxed text-landing-body dark:text-gray-300 max-w-[70ch] motion-banner-in">
                    {t(item.a)}
                  </p>
                </details>
              ))}
            </div>
          </section>
        </Reveal>

        {/* Voluntary support banner */}
        <Reveal className="border-t border-landing-line dark:border-white/10">
          <section className="max-w-4xl mx-auto px-4 sm:px-5 py-16" aria-labelledby="sostegno-titolo">
            <div className="hero-glow relative overflow-hidden text-center rounded-[24px] border border-primary/25 dark:border-purple-400/30 px-6 py-11">
              <OrbitBackdrop className="opacity-[0.14] dark:opacity-30" />
              <div className="relative space-y-3">
                <h2 id="sostegno-titolo" className="text-2xl sm:text-3xl font-bold tracking-tight text-landing-ink dark:text-gray-50">
                  {t('landing.trust.supportTitle')}
                </h2>
                <p className="mx-auto max-w-[50ch] text-sm sm:text-base leading-relaxed text-landing-body dark:text-gray-300">
                  {t('landing.trust.supportBody')}
                </p>
                <div className="pt-2">
                  <DonateButton className={`${BTN_PRIMARY} px-7 py-3 text-sm sm:text-base`}>
                    <Icon name="bolt" className="w-4 h-4" />
                    {t('landing.trust.supportCta')}
                  </DonateButton>
                </div>
              </div>
            </div>
          </section>
        </Reveal>
      </main>

      {/* 8. Footer */}
      <footer className="border-t border-landing-line dark:border-white/10 bg-landing-panel/60 dark:bg-[#050507]">
        <div className="max-w-6xl mx-auto px-4 sm:px-5 py-12 grid gap-8 md:grid-cols-12 text-sm text-landing-body dark:text-gray-400">
          <div className="md:col-span-5 space-y-3">
            <div className="flex items-center gap-2.5">
              <img src={brandIcon} alt="" aria-hidden="true" className="w-7 h-7 rounded-lg ring-1 ring-purple-500/25" />
              <span className="font-bold text-base tracking-wide text-landing-ink dark:text-gray-100">FLECTOS</span>
              <BetaBadge />
            </div>
            <p className="text-xs sm:text-sm leading-relaxed max-w-[38ch]">
              {t('landing.footer.betaNote')}
            </p>
            <div className="pt-1 flex flex-wrap items-center gap-3">
              <LocaleSwitcher />
            </div>
            <p className="text-xs text-landing-muted dark:text-gray-400 pt-1">
              {t('landing.footer.tagline', { year: new Date().getFullYear() })}
            </p>
          </div>

          <nav aria-label={t('landing.footer.nav')} className="md:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-6">
            <div className="space-y-2.5">
              <p className="text-xs font-bold uppercase tracking-wider text-landing-ink dark:text-gray-200">
                {t('landing.footer.colPlatforms')}
              </p>
              <ul className="space-y-2">
                <li>
                  <Link to="/login" className="hover:text-primary dark:hover:text-purple-300 transition-colors">
                    {t('landing.footer.web')}
                  </Link>
                </li>
                <li>
                  <Link to="/beta" className="hover:text-primary dark:hover:text-purple-300 transition-colors">
                    {t('landing.footer.android')}
                  </Link>
                </li>
                <li>
                  <Link to="/beta" className="hover:text-primary dark:hover:text-purple-300 transition-colors">
                    {t('landing.footer.desktop')}
                  </Link>
                </li>
              </ul>
            </div>

            <div className="space-y-2.5">
              <p className="text-xs font-bold uppercase tracking-wider text-landing-ink dark:text-gray-200">
                {t('landing.footer.colProject')}
              </p>
              <ul className="space-y-2">
                <li>
                  <Link to="/how-it-works" className="hover:text-primary dark:hover:text-purple-300 transition-colors">
                    {t('landing.footer.howItWorks')}
                  </Link>
                </li>
                <li>
                  <a href="https://github.com/mimmosowlo/flectos-web" target="_blank" rel="noopener noreferrer" className="hover:text-primary dark:hover:text-purple-300 transition-colors">
                    {t('landing.footer.githubWeb')}
                  </a>
                </li>
                <li>
                  <a href="https://github.com/mimmosowlo/flectos-android" target="_blank" rel="noopener noreferrer" className="hover:text-primary dark:hover:text-purple-300 transition-colors">
                    {t('landing.footer.githubAndroid')}
                  </a>
                </li>
                <li>
                  <a href="https://github.com/mimmosowlo/flectos-desktop" target="_blank" rel="noopener noreferrer" className="hover:text-primary dark:hover:text-purple-300 transition-colors">
                    {t('landing.footer.githubDesktop')}
                  </a>
                </li>
              </ul>
            </div>

            <div className="space-y-2.5">
              <p className="text-xs font-bold uppercase tracking-wider text-landing-ink dark:text-gray-200">
                {t('landing.footer.colLegal')}
              </p>
              <ul className="space-y-2">
                <li>
                  <Link to="/privacy" className="hover:text-primary dark:hover:text-purple-300 transition-colors">
                    {t('landing.footer.privacy')}
                  </Link>
                </li>
                <li>
                  <Link to="/terms" className="hover:text-primary dark:hover:text-purple-300 transition-colors">
                    {t('landing.footer.terms')}
                  </Link>
                </li>
                <li>
                  <Link to="/security" className="hover:text-primary dark:hover:text-purple-300 transition-colors">
                    {t('landing.footer.security')}
                  </Link>
                </li>
              </ul>
            </div>
          </nav>
        </div>
      </footer>
    </div>
  )
}
