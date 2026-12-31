import { useEffect, type ReactNode } from 'react'
import { Link } from 'react-router'
import { ThemeToggle } from '../ui/ThemeToggle'
import { LocaleSwitcher } from '../ui/LocaleSwitcher'
import { Icon } from '../ui/Icon'
import { DEFAULT_RELAYS } from '../../store/relayStore'
import { useTechnicalTranslation, type TechnicalKey } from '../../i18n/technical'
import brandIcon from '../../assets/brand-icon.webp'

const BTN_PRIMARY =
  'inline-flex items-center justify-center gap-2 rounded-full font-semibold transition-all duration-200 ease-out-expo ' +
  'bg-gradient-to-br from-primary to-primary-light text-white ' +
  'shadow-[0_10px_26px_-10px_rgba(124,58,237,0.6)] hover:brightness-110 hover:-translate-y-0.5 active:scale-[0.98] ' +
  'dark:from-purple-500 dark:to-purple-400 dark:text-[#07050b] dark:shadow-[0_10px_28px_-12px_rgba(168,85,247,0.55)]'

const BTN_GHOST =
  'inline-flex items-center justify-center gap-2 rounded-full font-semibold transition-all duration-200 ease-out-expo ' +
  'border border-landing-outline/80 bg-landing-panel text-landing-ink hover:bg-landing-alt hover:-translate-y-0.5 active:scale-[0.98] ' +
  'dark:border-purple-400/35 dark:bg-[#0d0a14] dark:text-gray-100 dark:hover:bg-[#161124]'

const CARD_SURFACE =
  'rounded-[20px] border border-landing-line bg-landing-panel shadow-[0_14px_38px_-28px_rgba(46,16,101,0.22)] ' +
  'dark:border-purple-400/15 dark:bg-[#0d0a14] dark:shadow-[0_20px_50px_-30px_rgba(0,0,0,0.85)]'

function scrollToSection(id: string) {
  const el = document.getElementById(id)
  if (!el) return
  const reduced =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' })
}

type StatusTone = 'emerald' | 'purple' | 'amber' | 'neutral'

function StatusPill({ tone, children }: { tone: StatusTone; children: ReactNode }) {
  const cls =
    tone === 'emerald'
      ? 'bg-emerald-500/12 text-emerald-800 border-emerald-500/25 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-400/25'
      : tone === 'purple'
        ? 'bg-primary/10 text-primary border-primary/20 dark:bg-purple-500/15 dark:text-purple-300 dark:border-purple-400/25'
        : tone === 'amber'
          ? 'bg-amber-500/12 text-amber-800 border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-400/30'
          : 'bg-landing-alt text-landing-body border-landing-line dark:bg-white/10 dark:text-gray-300 dark:border-white/15'
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${cls}`}>
      {children}
    </span>
  )
}

function CryptoFlowDiagram() {
  const { t } = useTechnicalTranslation()
  return (
    <div className={`${CARD_SURFACE} p-5 sm:p-6 overflow-x-auto`}>
      <svg
        viewBox="0 0 860 230"
        role="img"
        aria-label={t('tech.arch.diagram.aria')}
        className="w-full min-w-[640px] h-auto select-none"
      >
        {/* Untrusted network & storage perimeter */}
        <rect
          x="265"
          y="14"
          width="330"
          height="176"
          rx="18"
          strokeWidth="1.5"
          strokeDasharray="5 5"
          className="fill-primary/[0.03] dark:fill-purple-500/[0.06] stroke-primary/30 dark:stroke-purple-400/35"
        />
        <text
          x="430"
          y="212"
          textAnchor="middle"
          fontFamily="Inter, system-ui, sans-serif"
          className="fill-primary dark:fill-purple-300 text-[11px] font-semibold"
        >
          {t('tech.arch.diagram.boundary')}
        </text>

        {/* Connector paths: base + animated dashed flow */}
        <g aria-hidden="true">
          <path d="M 222 86 C 254 86, 260 61, 292 61" strokeWidth="1.5" fill="none" className="stroke-primary/25 dark:stroke-purple-400/25" />
          <path d="M 222 118 C 254 118, 260 143, 292 143" strokeWidth="1.5" fill="none" className="stroke-primary/25 dark:stroke-purple-400/25" />
          <path d="M 568 61 C 600 61, 606 86, 638 86" strokeWidth="1.5" fill="none" className="stroke-primary/25 dark:stroke-purple-400/25" />
          <path d="M 568 143 C 600 143, 606 118, 638 118" strokeWidth="1.5" fill="none" className="stroke-primary/25 dark:stroke-purple-400/25" />

          <path d="M 222 86 C 254 86, 260 61, 292 61" strokeWidth="2" strokeLinecap="round" fill="none" className="stroke-primary dark:stroke-purple-400 tech-flow-dash" />
          <path d="M 222 118 C 254 118, 260 143, 292 143" strokeWidth="2" strokeLinecap="round" fill="none" className="stroke-primary dark:stroke-purple-400 tech-flow-dash" />
          <path d="M 568 61 C 600 61, 606 86, 638 86" strokeWidth="2" strokeLinecap="round" fill="none" className="stroke-primary dark:stroke-purple-400 tech-flow-dash" />
          <path d="M 568 143 C 600 143, 606 118, 638 118" strokeWidth="2" strokeLinecap="round" fill="none" className="stroke-primary dark:stroke-purple-400 tech-flow-dash" />
        </g>

        {/* Left node: Sender device */}
        <g>
          <rect
            x="16"
            y="58"
            width="206"
            height="88"
            rx="16"
            strokeWidth="1.5"
            className="fill-white dark:fill-[#130f1e] stroke-emerald-600/45 dark:stroke-emerald-400/45"
          />
          <g transform="translate(107, 69)" className="stroke-emerald-700 dark:stroke-emerald-300" fill="none" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="4" y="10" width="14" height="10" rx="2" />
            <path d="M7 10V7a4 4 0 0 1 8 0v3" />
          </g>
          <text
            x="119"
            y="108"
            textAnchor="middle"
            fontFamily="Inter, system-ui, sans-serif"
            className="fill-landing-ink dark:fill-gray-100 text-[13px] font-bold"
          >
            {t('tech.arch.diagram.senderTitle')}
          </text>
          <text
            x="119"
            y="128"
            textAnchor="middle"
            fontFamily="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
            className="fill-landing-body dark:fill-gray-300 text-[10.5px]"
          >
            {t('tech.arch.diagram.senderSub')}
          </text>
        </g>

        {/* Center top node: Nostr relays */}
        <g>
          <rect
            x="292"
            y="28"
            width="276"
            height="66"
            rx="14"
            strokeWidth="1.5"
            className="fill-white dark:fill-[#130f1e] stroke-primary/35 dark:stroke-purple-400/35"
          />
          <text
            x="430"
            y="57"
            textAnchor="middle"
            fontFamily="Inter, system-ui, sans-serif"
            className="fill-landing-ink dark:fill-gray-100 text-[13px] font-bold"
          >
            {t('tech.arch.diagram.relaysTitle')}
          </text>
          <text
            x="430"
            y="77"
            textAnchor="middle"
            fontFamily="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
            className="fill-landing-body dark:fill-gray-300 text-[10.5px]"
          >
            {t('tech.arch.diagram.relaysSub')}
          </text>
        </g>

        {/* Center bottom node: Blossom storage */}
        <g>
          <rect
            x="292"
            y="110"
            width="276"
            height="66"
            rx="14"
            strokeWidth="1.5"
            className="fill-white dark:fill-[#130f1e] stroke-primary/35 dark:stroke-purple-400/35"
          />
          <text
            x="430"
            y="139"
            textAnchor="middle"
            fontFamily="Inter, system-ui, sans-serif"
            className="fill-landing-ink dark:fill-gray-100 text-[13px] font-bold"
          >
            {t('tech.arch.diagram.blossomTitle')}
          </text>
          <text
            x="430"
            y="159"
            textAnchor="middle"
            fontFamily="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
            className="fill-landing-body dark:fill-gray-300 text-[10.5px]"
          >
            {t('tech.arch.diagram.blossomSub')}
          </text>
        </g>

        {/* Right node: Recipient device */}
        <g>
          <rect
            x="638"
            y="58"
            width="206"
            height="88"
            rx="16"
            strokeWidth="1.5"
            className="fill-white dark:fill-[#130f1e] stroke-emerald-600/45 dark:stroke-emerald-400/45"
          />
          <g transform="translate(730, 69)" className="stroke-emerald-700 dark:stroke-emerald-300" fill="none" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M11 2l7 3v5c0 4.5-3 8.2-7 9.5C7 18.2 4 14.5 4 10V5l7-3z" />
            <path d="M8.5 10.5l1.8 1.8 3.6-3.8" />
          </g>
          <text
            x="741"
            y="108"
            textAnchor="middle"
            fontFamily="Inter, system-ui, sans-serif"
            className="fill-landing-ink dark:fill-gray-100 text-[13px] font-bold"
          >
            {t('tech.arch.diagram.recipientTitle')}
          </text>
          <text
            x="741"
            y="128"
            textAnchor="middle"
            fontFamily="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
            className="fill-landing-body dark:fill-gray-300 text-[10.5px]"
          >
            {t('tech.arch.diagram.recipientSub')}
          </text>
        </g>
      </svg>
    </div>
  )
}

const STANDARD_ROWS: { name: TechnicalKey; desc: TechnicalKey }[] = [
  { name: 'tech.proto.nip01', desc: 'tech.proto.nip01.desc' },
  { name: 'tech.proto.nip05', desc: 'tech.proto.nip05.desc' },
  { name: 'tech.proto.nip07', desc: 'tech.proto.nip07.desc' },
  { name: 'tech.proto.nip09', desc: 'tech.proto.nip09.desc' },
  { name: 'tech.proto.nip17', desc: 'tech.proto.nip17.desc' },
  { name: 'tech.proto.nip19', desc: 'tech.proto.nip19.desc' },
  { name: 'tech.proto.nip40', desc: 'tech.proto.nip40.desc' },
  { name: 'tech.proto.nip42', desc: 'tech.proto.nip42.desc' },
  { name: 'tech.proto.nip46', desc: 'tech.proto.nip46.desc' },
  { name: 'tech.proto.nip51', desc: 'tech.proto.nip51.desc' },
  { name: 'tech.proto.nip55', desc: 'tech.proto.nip55.desc' },
  { name: 'tech.proto.nip65', desc: 'tech.proto.nip65.desc' },
  { name: 'tech.proto.blossom', desc: 'tech.proto.blossom.desc' },
  { name: 'tech.proto.mediaCrypto', desc: 'tech.proto.mediaCrypto.desc' },
  { name: 'tech.proto.passkey', desc: 'tech.proto.passkey.desc' },
  { name: 'tech.proto.safety', desc: 'tech.proto.safety.desc' },
]

const FLECTOS_WIRE_ROWS: { name: TechnicalKey; desc: TechnicalKey }[] = [
  { name: 'tech.proto.groupA', desc: 'tech.proto.groupA.desc' },
  { name: 'tech.proto.groupB', desc: 'tech.proto.groupB.desc' },
  { name: 'tech.proto.ctrl', desc: 'tech.proto.ctrl.desc' },
  { name: 'tech.proto.callsSync', desc: 'tech.proto.callsSync.desc' },
]

const DRAFT_ROWS: { name: TechnicalKey; desc: TechnicalKey; tone: StatusTone; badge: TechnicalKey }[] = [
  { name: 'tech.proto.nipac', desc: 'tech.proto.nipac.desc', tone: 'amber', badge: 'tech.badge.draft' },
  { name: 'tech.proto.desktopSign', desc: 'tech.proto.desktopSign.desc', tone: 'amber', badge: 'tech.badge.pending' },
  { name: 'tech.proto.fdroid', desc: 'tech.proto.fdroid.desc', tone: 'neutral', badge: 'tech.badge.pending' },
]

const CLIENT_ROWS: { label: TechnicalKey; web: TechnicalKey; desktop: TechnicalKey; android: TechnicalKey }[] = [
  { label: 'tech.clients.stack.label', web: 'tech.clients.stack.web', desktop: 'tech.clients.stack.desktop', android: 'tech.clients.stack.android' },
  { label: 'tech.clients.storage.label', web: 'tech.clients.storage.web', desktop: 'tech.clients.storage.desktop', android: 'tech.clients.storage.android' },
  { label: 'tech.clients.auth.label', web: 'tech.clients.auth.web', desktop: 'tech.clients.auth.desktop', android: 'tech.clients.auth.android' },
  { label: 'tech.clients.push.label', web: 'tech.clients.push.web', desktop: 'tech.clients.push.desktop', android: 'tech.clients.push.android' },
  { label: 'tech.clients.hardening.label', web: 'tech.clients.hardening.web', desktop: 'tech.clients.hardening.desktop', android: 'tech.clients.hardening.android' },
  { label: 'tech.clients.gaps.label', web: 'tech.clients.gaps.web', desktop: 'tech.clients.gaps.desktop', android: 'tech.clients.gaps.android' },
]

const LIMIT_ROWS: { name: TechnicalKey; web: TechnicalKey; android: TechnicalKey; server: TechnicalKey }[] = [
  { name: 'tech.limits.chat.name', web: 'tech.limits.chat.web', android: 'tech.limits.chat.android', server: 'tech.limits.chat.server' },
  { name: 'tech.limits.voice.name', web: 'tech.limits.voice.web', android: 'tech.limits.voice.android', server: 'tech.limits.voice.server' },
  { name: 'tech.limits.drive.name', web: 'tech.limits.drive.web', android: 'tech.limits.drive.android', server: 'tech.limits.drive.server' },
  { name: 'tech.limits.backup.name', web: 'tech.limits.backup.web', android: 'tech.limits.backup.android', server: 'tech.limits.backup.server' },
  { name: 'tech.limits.free.name', web: 'tech.limits.free.web', android: 'tech.limits.free.android', server: 'tech.limits.free.server' },
  { name: 'tech.limits.paid.name', web: 'tech.limits.paid.web', android: 'tech.limits.paid.android', server: 'tech.limits.paid.server' },
  { name: 'tech.limits.inbox.name', web: 'tech.limits.inbox.web', android: 'tech.limits.inbox.android', server: 'tech.limits.inbox.server' },
  { name: 'tech.limits.proxy.name', web: 'tech.limits.proxy.web', android: 'tech.limits.proxy.android', server: 'tech.limits.proxy.server' },
]

const THREAT_ITEMS: { title: TechnicalKey; body: TechnicalKey }[] = [
  { title: 'tech.threat.item1.title', body: 'tech.threat.item1.body' },
  { title: 'tech.threat.item2.title', body: 'tech.threat.item2.body' },
  { title: 'tech.threat.item3.title', body: 'tech.threat.item3.body' },
  { title: 'tech.threat.item4.title', body: 'tech.threat.item4.body' },
  { title: 'tech.threat.item5.title', body: 'tech.threat.item5.body' },
  { title: 'tech.threat.item6.title', body: 'tech.threat.item6.body' },
  { title: 'tech.threat.item7.title', body: 'tech.threat.item7.body' },
]

const TOC_ITEMS: { id: string; label: TechnicalKey }[] = [
  { id: 'architecture', label: 'tech.toc.arch' },
  { id: 'protocols', label: 'tech.toc.protocols' },
  { id: 'clients', label: 'tech.toc.clients' },
  { id: 'limits', label: 'tech.toc.limits' },
  { id: 'threat-model', label: 'tech.toc.threat' },
  { id: 'verify', label: 'tech.toc.verify' },
]

const REPOS = [
  {
    name: 'flectos-web',
    href: 'https://github.com/mimmosowlo/flectos-web',
    descKey: 'tech.verify.web.desc' as TechnicalKey,
  },
  {
    name: 'flectos-android',
    href: 'https://github.com/mimmosowlo/flectos-android',
    descKey: 'tech.verify.android.desc' as TechnicalKey,
  },
  {
    name: 'flectos-desktop',
    href: 'https://github.com/mimmosowlo/flectos-desktop',
    descKey: 'tech.verify.desktop.desc' as TechnicalKey,
  },
]

export function TechnicalPage() {
  const { t } = useTechnicalTranslation()

  useEffect(() => {
    const prev = document.title
    document.title = `${t('tech.hero.title')} · FLECTOS`
    window.scrollTo(0, 0)
    return () => {
      document.title = prev
    }
  }, [t])

  return (
    <div className="h-full overflow-y-auto overflow-x-hidden bg-landing-bg dark:bg-[#050507] text-landing-ink dark:text-gray-100">
      <header
        className="sticky top-0 z-30 backdrop-blur-md bg-landing-bg/85 dark:bg-[#050507]/80 border-b border-landing-line dark:border-white/10"
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
      >
        <nav
          className="max-w-6xl mx-auto px-4 sm:px-5 h-16 flex items-center justify-between gap-3"
          aria-label={t('tech.nav.aria')}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Link
              to="/"
              className="flex items-center gap-2 h-11 font-bold text-base sm:text-lg tracking-wide shrink-0"
              aria-label="Flectos"
            >
              <img src={brandIcon} alt="" aria-hidden="true" className="w-8 h-8 rounded-lg ring-1 ring-purple-500/25" />
              <span className="hidden min-[380px]:inline">FLECTOS</span>
            </Link>
            <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border border-primary/25 bg-primary/10 text-primary dark:border-purple-400/30 dark:bg-purple-500/15 dark:text-purple-300">
              {t('tech.nav.beta')}
            </span>
            <Link
              to="/"
              aria-label={t('tech.nav.backHome')}
              className="inline-flex items-center gap-1 ml-1 sm:ml-3 px-2.5 py-1.5 rounded-full text-xs sm:text-sm font-medium text-landing-body dark:text-gray-300 hover:bg-landing-alt dark:hover:bg-[#161124] transition-colors shrink-0"
            >
              <Icon name="back" className="w-4 h-4" />
              <span className="hidden md:inline">{t('tech.nav.backHome')}</span>
            </Link>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <LocaleSwitcher />
            <ThemeToggle className="w-10 h-10 flex items-center justify-center" />
            <Link to="/login" className={`${BTN_PRIMARY} hidden sm:inline-flex h-10 px-4 text-sm`}>
              {t('tech.nav.openApp')}
            </Link>
          </div>
        </nav>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-5 py-12 sm:py-16 space-y-16">
        {/* Hero */}
        <section className="space-y-6 motion-tab-fade">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-mono font-semibold border border-primary/25 bg-primary/10 text-primary dark:border-purple-400/30 dark:bg-purple-500/15 dark:text-purple-300">
            <Icon name="shield" className="w-3.5 h-3.5" />
            {t('tech.hero.eyebrow')}
          </div>
          <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-landing-ink dark:text-gray-50 max-w-[20ch]">
            {t('tech.hero.title')}
          </h1>
          <p className="text-base sm:text-lg leading-relaxed text-landing-body dark:text-gray-300 max-w-[70ch]">
            {t('tech.hero.sub')}
          </p>
          <div className="rounded-2xl border border-amber-500/30 bg-amber-50/80 dark:bg-amber-950/30 px-4 py-3 text-sm text-amber-900 dark:text-amber-200 max-w-[74ch]">
            {t('tech.hero.statusNote')}
          </div>

          <nav aria-label={t('tech.nav.tocAria')} className="flex flex-wrap gap-2 pt-2">
            {TOC_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => scrollToSection(item.id)}
                className="px-3.5 py-2 rounded-full text-xs sm:text-sm font-medium border border-landing-line bg-landing-panel text-landing-body hover:border-primary/40 hover:text-primary hover:-translate-y-0.5 dark:border-purple-400/20 dark:bg-[#0d0a14] dark:text-gray-300 dark:hover:border-purple-400/40 dark:hover:text-purple-300 press-scale transition-all duration-150"
              >
                {t(item.label)}
              </button>
            ))}
          </nav>
        </section>

        {/* 1. Architecture */}
        <section id="architecture" className="scroll-mt-24 space-y-6">
          <div className="space-y-2">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-landing-ink dark:text-gray-50">
              {t('tech.arch.title')}
            </h2>
            <p className="text-sm sm:text-base text-landing-body dark:text-gray-400 max-w-[72ch]">
              {t('tech.arch.sub')}
            </p>
          </div>

          <CryptoFlowDiagram />

          <div className={`${CARD_SURFACE} overflow-x-auto`}>
            <table className="w-full min-w-[680px] text-left text-sm border-collapse">
              <thead>
                <tr className="border-b border-landing-line dark:border-white/10 bg-landing-alt/55 dark:bg-[#130f1e]">
                  <th className="p-4 font-semibold text-landing-ink dark:text-gray-100 w-[26%]">{t('tech.arch.col.layer')}</th>
                  <th className="p-4 font-semibold text-landing-ink dark:text-gray-100 w-[44%]">{t('tech.arch.col.detail')}</th>
                  <th className="p-4 font-semibold text-landing-ink dark:text-gray-100 w-[30%]">{t('tech.arch.col.trust')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-landing-line dark:divide-white/10">
                {(['client', 'relays', 'optional'] as const).map((row) => (
                  <tr key={row} className="align-top transition-colors hover:bg-landing-alt/45 dark:hover:bg-purple-500/[0.04]">
                    <td className="p-4 font-semibold text-landing-ink dark:text-gray-100">
                      {t(`tech.arch.row.${row}.name` as TechnicalKey)}
                    </td>
                    <td className="p-4 text-landing-body dark:text-gray-300 leading-relaxed">
                      {t(`tech.arch.row.${row}.detail` as TechnicalKey)}
                    </td>
                    <td className="p-4 text-landing-body dark:text-gray-300 leading-relaxed">
                      {t(`tech.arch.row.${row}.trust` as TechnicalKey)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid gap-5 lg:grid-cols-12">
            <div className={`${CARD_SURFACE} lg:col-span-6 p-6 space-y-4`}>
              <div className="space-y-1">
                <h3 className="text-lg font-bold text-landing-ink dark:text-gray-100">
                  {t('tech.arch.relays.title')}
                </h3>
                <p className="text-sm text-landing-body dark:text-gray-400 leading-relaxed">
                  {t('tech.arch.relays.sub')}
                </p>
              </div>
              <ul className="rounded-xl border border-landing-line dark:border-white/10 overflow-hidden divide-y divide-landing-line dark:divide-white/10">
                {DEFAULT_RELAYS.map((relayUrl) => (
                  <li key={relayUrl} className="px-3.5 py-2.5 bg-landing-alt/40 dark:bg-[#130f1e] font-mono text-xs sm:text-sm text-landing-ink dark:text-gray-100">
                    {relayUrl}
                  </li>
                ))}
              </ul>
            </div>

            <div className={`${CARD_SURFACE} lg:col-span-6 p-6 flex flex-col justify-center gap-3`}>
              <div className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-primary/10 text-primary dark:bg-purple-500/15 dark:text-purple-300">
                <Icon name="network" className="w-5 h-5" />
              </div>
              <p className="text-sm sm:text-base text-landing-body dark:text-gray-300 leading-relaxed">
                {t('tech.arch.relays.selfhost')}
              </p>
            </div>
          </div>
        </section>

        {/* 2. Protocols & Crypto */}
        <section id="protocols" className="scroll-mt-24 space-y-8">
          <div className="space-y-2">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-landing-ink dark:text-gray-50">
              {t('tech.proto.title')}
            </h2>
            <p className="text-sm sm:text-base text-landing-body dark:text-gray-400 max-w-[72ch]">
              {t('tech.proto.sub')}
            </p>
          </div>

          <div className="space-y-3">
            <h3 className="text-lg font-bold text-landing-ink dark:text-gray-100">
              {t('tech.proto.standard.title')}
            </h3>
            <div className={`${CARD_SURFACE} overflow-x-auto`}>
              <table className="w-full min-w-[680px] text-left text-sm border-collapse">
                <thead>
                  <tr className="border-b border-landing-line dark:border-white/10 bg-landing-alt/55 dark:bg-[#130f1e]">
                    <th className="p-4 font-semibold text-landing-ink dark:text-gray-100 w-[26%]">{t('tech.proto.col.spec')}</th>
                    <th className="p-4 font-semibold text-landing-ink dark:text-gray-100 w-[16%]">{t('tech.proto.col.status')}</th>
                    <th className="p-4 font-semibold text-landing-ink dark:text-gray-100 w-[58%]">{t('tech.proto.col.purpose')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-landing-line dark:divide-white/10">
                  {STANDARD_ROWS.map((row) => (
                    <tr key={row.name} className="align-top transition-colors hover:bg-landing-alt/45 dark:hover:bg-purple-500/[0.04]">
                      <td className="p-4 font-mono text-xs sm:text-sm font-semibold text-landing-ink dark:text-gray-100">
                        {t(row.name)}
                      </td>
                      <td className="p-4">
                        <StatusPill tone="emerald">{t('tech.badge.implemented')}</StatusPill>
                      </td>
                      <td className="p-4 text-landing-body dark:text-gray-300 leading-relaxed">
                        {t(row.desc)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="space-y-3">
            <div className="space-y-1">
              <h3 className="text-lg font-bold text-landing-ink dark:text-gray-100">
                {t('tech.proto.flectos.title')}
              </h3>
              <p className="text-sm text-landing-body dark:text-gray-400">
                {t('tech.proto.flectos.sub')}
              </p>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              {FLECTOS_WIRE_ROWS.map((row) => (
                <article key={row.name} className={`${CARD_SURFACE} bento-card min-w-0 break-words p-5 space-y-2.5`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm sm:text-base font-bold text-landing-ink dark:text-gray-100">
                      {t(row.name)}
                    </h4>
                    <StatusPill tone="purple">{t('tech.badge.flectosV1')}</StatusPill>
                  </div>
                  <p className="text-sm text-landing-body dark:text-gray-300 leading-relaxed">
                    {t(row.desc)}
                  </p>
                </article>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="text-lg font-bold text-landing-ink dark:text-gray-100">
              {t('tech.proto.draft.title')}
            </h3>
            <div className="grid gap-4 md:grid-cols-3">
              {DRAFT_ROWS.map((row) => (
                <article key={row.name} className={`${CARD_SURFACE} bento-card min-w-0 break-words p-5 space-y-2.5 border-amber-500/25 dark:border-amber-400/25`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm sm:text-base font-bold text-landing-ink dark:text-gray-100">
                      {t(row.name)}
                    </h4>
                    <StatusPill tone={row.tone}>{t(row.badge)}</StatusPill>
                  </div>
                  <p className="text-sm text-landing-body dark:text-gray-300 leading-relaxed">
                    {t(row.desc)}
                  </p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* 3. Client Matrix */}
        <section id="clients" className="scroll-mt-24 space-y-6">
          <div className="space-y-2">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-landing-ink dark:text-gray-50">
              {t('tech.clients.title')}
            </h2>
            <p className="text-sm sm:text-base text-landing-body dark:text-gray-400 max-w-[72ch]">
              {t('tech.clients.sub')}
            </p>
          </div>

          <div className={`${CARD_SURFACE} overflow-x-auto`}>
            <table className="w-full min-w-[760px] text-left text-sm border-collapse">
              <thead>
                <tr className="border-b border-landing-line dark:border-white/10 bg-landing-alt/55 dark:bg-[#130f1e]">
                  <th className="p-4 font-semibold text-landing-ink dark:text-gray-100 w-[16%]">{t('tech.clients.col.area')}</th>
                  <th className="p-4 font-semibold text-landing-ink dark:text-gray-100 w-[28%]">{t('tech.clients.col.web')}</th>
                  <th className="p-4 font-semibold text-landing-ink dark:text-gray-100 w-[28%]">{t('tech.clients.col.desktop')}</th>
                  <th className="p-4 font-semibold text-landing-ink dark:text-gray-100 w-[28%]">{t('tech.clients.col.android')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-landing-line dark:divide-white/10">
                {CLIENT_ROWS.map((row) => (
                  <tr key={row.label} className="align-top transition-colors hover:bg-landing-alt/45 dark:hover:bg-purple-500/[0.04]">
                    <td className="p-4 font-semibold text-landing-ink dark:text-gray-100">{t(row.label)}</td>
                    <td className="p-4 text-landing-body dark:text-gray-300 leading-relaxed">{t(row.web)}</td>
                    <td className="p-4 text-landing-body dark:text-gray-300 leading-relaxed">{t(row.desktop)}</td>
                    <td className="p-4 text-landing-body dark:text-gray-300 leading-relaxed">{t(row.android)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* 4. Verified File & Storage Limits */}
        <section id="limits" className="scroll-mt-24 space-y-6">
          <div className="space-y-2">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-landing-ink dark:text-gray-50">
              {t('tech.limits.title')}
            </h2>
            <p className="text-sm sm:text-base text-landing-body dark:text-gray-400 max-w-[74ch]">
              {t('tech.limits.sub')}
            </p>
          </div>

          <div className={`${CARD_SURFACE} overflow-x-auto`}>
            <table className="w-full min-w-[760px] text-left text-sm border-collapse">
              <thead>
                <tr className="border-b border-landing-line dark:border-white/10 bg-landing-alt/55 dark:bg-[#130f1e]">
                  <th className="p-4 font-semibold text-landing-ink dark:text-gray-100 w-[22%]">{t('tech.limits.col.item')}</th>
                  <th className="p-4 font-semibold text-landing-ink dark:text-gray-100 w-[23%]">{t('tech.limits.col.webDesktop')}</th>
                  <th className="p-4 font-semibold text-landing-ink dark:text-gray-100 w-[23%]">{t('tech.limits.col.android')}</th>
                  <th className="p-4 font-semibold text-landing-ink dark:text-gray-100 w-[32%]">{t('tech.limits.col.server')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-landing-line dark:divide-white/10">
                {LIMIT_ROWS.map((row) => (
                  <tr key={row.name} className="align-top transition-colors hover:bg-landing-alt/45 dark:hover:bg-purple-500/[0.04]">
                    <td className="p-4 font-semibold text-landing-ink dark:text-gray-100">{t(row.name)}</td>
                    <td className="p-4 text-landing-body dark:text-gray-300 leading-relaxed">{t(row.web)}</td>
                    <td className="p-4 text-landing-body dark:text-gray-300 leading-relaxed">{t(row.android)}</td>
                    <td className="p-4 text-landing-body dark:text-gray-300 leading-relaxed">{t(row.server)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="rounded-2xl border border-landing-line dark:border-purple-400/20 bg-landing-alt/60 dark:bg-[#130f1e] px-4 py-3 text-sm text-landing-body dark:text-gray-300 leading-relaxed">
            {t('tech.limits.note')}
          </p>
        </section>

        {/* 5. Threat Model */}
        <section id="threat-model" className="scroll-mt-24 space-y-6">
          <div className="space-y-2">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-landing-ink dark:text-gray-50">
              {t('tech.threat.title')}
            </h2>
            <p className="text-sm sm:text-base text-landing-body dark:text-gray-400 max-w-[72ch]">
              {t('tech.threat.sub')}
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {THREAT_ITEMS.map((item) => (
              <article key={item.title} className={`${CARD_SURFACE} bento-card min-w-0 break-words p-5 space-y-2`}>
                <h3 className="flex items-center gap-2 text-base font-bold text-landing-ink dark:text-gray-100">
                  <Icon name="alert" className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0" />
                  {t(item.title)}
                </h3>
                <p className="text-sm text-landing-body dark:text-gray-300 leading-relaxed">
                  {t(item.body)}
                </p>
              </article>
            ))}
          </div>
        </section>

        {/* 6. Verify & Source */}
        <section id="verify" className="scroll-mt-24 space-y-6">
          <div className="space-y-2">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-landing-ink dark:text-gray-50">
              {t('tech.verify.title')}
            </h2>
            <p className="text-sm sm:text-base text-landing-body dark:text-gray-400 max-w-[72ch]">
              {t('tech.verify.sub')}
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            {REPOS.map((repo) => (
              <a
                key={repo.name}
                href={repo.href}
                target="_blank"
                rel="noopener noreferrer"
                className={`${CARD_SURFACE} bento-card p-5 space-y-2.5 block hover:border-primary/40 dark:hover:border-purple-400/40`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold text-primary dark:text-purple-300">
                    {repo.name}
                  </span>
                  <Icon name="link" className="w-4 h-4 text-landing-muted dark:text-gray-400 shrink-0" />
                </div>
                <p className="text-sm text-landing-body dark:text-gray-300 leading-relaxed">
                  {t(repo.descKey)}
                </p>
              </a>
            ))}
          </div>

          <div className={`${CARD_SURFACE} p-6 space-y-4`}>
            <p className="text-sm sm:text-base text-landing-body dark:text-gray-300 leading-relaxed">
              {t('tech.verify.checksums')}
            </p>
            <div className="flex flex-wrap gap-3">
              <Link to="/security" className={`${BTN_GHOST} px-4 py-2 text-sm`}>
                <Icon name="shield" className="w-4 h-4" />
                {t('tech.verify.securityLink')}
              </Link>
              <Link to="/privacy" className={`${BTN_GHOST} px-4 py-2 text-sm`}>
                {t('tech.verify.privacyLink')}
              </Link>
              <Link to="/terms" className={`${BTN_GHOST} px-4 py-2 text-sm`}>
                {t('tech.verify.termsLink')}
              </Link>
              <Link to="/beta" className={`${BTN_GHOST} px-4 py-2 text-sm`}>
                <Icon name="download" className="w-4 h-4" />
                {t('tech.verify.betaLink')}
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-landing-line dark:border-white/10 mt-8">
        <div className="max-w-6xl mx-auto px-4 sm:px-5 py-8 flex flex-col sm:flex-row gap-4 sm:items-center sm:justify-between text-sm text-landing-body dark:text-gray-400">
          <div className="flex items-center gap-2.5">
            <img src={brandIcon} alt="" aria-hidden="true" className="w-6 h-6 rounded" />
            <span>{t('tech.footer.tagline')}</span>
          </div>
          <Link to="/" className="inline-flex items-center gap-1.5 font-medium text-primary dark:text-purple-400 hover:underline">
            <Icon name="back" className="w-4 h-4" />
            {t('tech.nav.backHome')}
          </Link>
        </div>
      </footer>
    </div>
  )
}
