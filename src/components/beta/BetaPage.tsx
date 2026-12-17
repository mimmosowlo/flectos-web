import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { ThemeToggle } from '../ui/ThemeToggle'
import { LocaleSwitcher } from '../ui/LocaleSwitcher'
import { Icon } from '../ui/Icon'
import { useTranslation } from '../../i18n'
import logoSvg from '../../assets/logo.svg'

interface BetaApk {
  filename: string
  sha256: string
  size: number
  url: string
}

interface BetaRelease {
  versionCode: number
  versionName: string
  minVersionCode: number
  publishedAt: string
  notes: { it?: string; en?: string }
  apks: {
    directPlay: BetaApk
    directFoss: BetaApk
  }
}

function formatSizeMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function BetaPage() {
  const { t, locale } = useTranslation()
  const [release, setRelease] = useState<BetaRelease | null>(null)
  const [loading, setLoading] = useState(true)
  const [unavailable, setUnavailable] = useState(false)
  const [copiedSha, setCopiedSha] = useState<string | null>(null)

  // Pagina non indicizzata: imposta `noindex, nofollow` nel <head> finché è montata.
  useEffect(() => {
    const prevTitle = document.title
    document.title = `${t('beta.title')} · FLECTOS`
    let meta = document.querySelector('meta[name="robots"]') as HTMLMetaElement | null
    const created = !meta
    const prevContent = meta?.getAttribute('content') ?? null
    if (!meta) {
      meta = document.createElement('meta')
      meta.name = 'robots'
      document.head.appendChild(meta)
    }
    meta.content = 'noindex, nofollow'
    return () => {
      document.title = prevTitle
      if (!meta) return
      if (created) meta.remove()
      else if (prevContent !== null) meta.setAttribute('content', prevContent)
      else meta.removeAttribute('content')
    }
  }, [t])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setUnavailable(false)
    fetch('/api/android/latest', { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status))
        return (await res.json()) as BetaRelease
      })
      .then((data) => {
        setRelease(data)
        setLoading(false)
      })
      .catch((err) => {
        if ((err as { name?: string })?.name === 'AbortError') return
        setUnavailable(true)
        setLoading(false)
      })
    return () => controller.abort()
  }, [])

  const copySha = async (sha: string) => {
    try {
      await navigator.clipboard.writeText(sha)
      setCopiedSha(sha)
      window.setTimeout(() => setCopiedSha((cur) => (cur === sha ? null : cur)), 2000)
    } catch {
      /* clipboard not available */
    }
  }

  const releaseDate = release
    ? new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }).format(new Date(release.publishedAt))
    : null

  const notes = release
    ? (locale === 'it' ? release.notes.it || release.notes.en : release.notes.en || release.notes.it)
    : undefined

  return (
    <div className="h-full overflow-y-auto bg-surface dark:bg-amoled-bg text-gray-900 dark:text-gray-100">
      <header
        className="sticky top-0 z-30 backdrop-blur bg-surface/80 dark:bg-amoled-bg/80 border-b border-gray-200 dark:border-amoled-border"
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
      >
        <nav className="max-w-3xl mx-auto px-5 h-16 flex items-center justify-between" aria-label={t('legal.nav.main')}>
          <Link to="/" className="flex items-center gap-2 touch:min-h-11 font-semibold text-lg">
            <img src={logoSvg} alt="" aria-hidden="true" className="w-8 h-8 rounded-lg" />
            FLECTOS
          </Link>
          <div className="flex items-center gap-2">
            <LocaleSwitcher />
            <ThemeToggle />
          </div>
        </nav>
      </header>

      <main className="max-w-3xl mx-auto px-5 py-10 space-y-8" style={{ paddingBottom: 'calc(2.5rem + var(--safe-bottom, env(safe-area-inset-bottom, 0px)))' }}>
        <div className="space-y-3">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-primary/10 text-primary dark:bg-purple-500/15 dark:text-purple-300">
            {t('beta.badge')}
          </span>
          <h1 className="text-3xl font-bold tracking-tight">{t('beta.title')}</h1>
          <p className="text-sm sm:text-base text-gray-600 dark:text-gray-400 leading-relaxed">
            {t('beta.subtitle')}
          </p>
        </div>

        {loading && (
          <div className="rounded-2xl border border-gray-200 dark:border-amoled-border bg-white dark:bg-amoled-surface p-8 flex items-center justify-center gap-3 text-sm text-gray-500 dark:text-gray-400">
            <span className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin" />
            {t('ui.loading')}
          </div>
        )}

        {!loading && unavailable && (
          <div
            role="status"
            className="rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 p-5 text-sm text-amber-900 dark:text-amber-200 space-y-1"
          >
            <p className="font-semibold">{t('beta.unavailable.title')}</p>
            <p className="text-amber-800/90 dark:text-amber-200/80">{t('beta.unavailable.body')}</p>
          </div>
        )}

        {!loading && release && (
          <>
            <div className="rounded-2xl border border-gray-200 dark:border-amoled-border bg-white dark:bg-amoled-surface p-5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-base font-semibold">
                  {t('beta.version', { version: `v${release.versionName}` })}
                </span>
                {releaseDate && (
                  <span className="text-xs text-gray-500 dark:text-gray-400">
                    {t('beta.published', { date: releaseDate })}
                  </span>
                )}
              </div>
              {notes && (
                <p className="text-sm text-gray-600 dark:text-gray-300 whitespace-pre-line leading-relaxed pt-1">
                  {notes}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {([
                {
                  key: 'directPlay' as const,
                  apk: release.apks.directPlay,
                  title: t('beta.directPlay.title'),
                  badge: t('beta.recommended'),
                  desc: t('beta.directPlay.desc'),
                  primary: true,
                },
                {
                  key: 'directFoss' as const,
                  apk: release.apks.directFoss,
                  title: t('beta.directFoss.title'),
                  badge: null,
                  desc: t('beta.directFoss.desc'),
                  primary: false,
                },
              ]).map((variant) => (
                <div
                  key={variant.key}
                  className="rounded-2xl border border-gray-200 dark:border-amoled-border bg-white dark:bg-amoled-surface p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-base font-semibold">{variant.title}</h2>
                      {variant.badge && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                          {variant.badge}
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-gray-600 dark:text-gray-400 leading-relaxed">
                      {variant.desc}
                    </p>
                  </div>

                  <div className="space-y-2.5">
                    <a
                      href={variant.apk.url}
                      download={variant.apk.filename}
                      className={`w-full min-h-[44px] px-4 py-2.5 rounded-xl text-sm font-semibold flex items-center justify-center gap-2 transition ${
                        variant.primary
                          ? 'bg-primary hover:bg-primary-light text-white'
                          : 'bg-gray-100 hover:bg-gray-200 dark:bg-amoled-elevated dark:hover:bg-amoled-muted text-gray-900 dark:text-gray-100'
                      }`}
                    >
                      <Icon name="download" className="w-4 h-4 shrink-0" />
                      <span>{t('beta.downloadApk', { size: formatSizeMb(variant.apk.size) })}</span>
                    </a>

                    <button
                      type="button"
                      onClick={() => void copySha(variant.apk.sha256)}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg bg-gray-50 dark:bg-amoled-bg border border-gray-200/80 dark:border-amoled-border text-[11px] font-mono text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200 transition truncate"
                      title={variant.apk.sha256}
                    >
                      {copiedSha === variant.apk.sha256
                        ? t('beta.shaCopied')
                        : `SHA-256: ${variant.apk.sha256.slice(0, 20)}…`}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        <section className="rounded-2xl border border-gray-200 dark:border-amoled-border bg-white dark:bg-amoled-surface p-5 space-y-3">
          <h2 className="text-base font-semibold">{t('beta.steps.title')}</h2>
          <ol className="list-decimal pl-5 space-y-2 text-sm text-gray-600 dark:text-gray-300 leading-relaxed">
            <li>{t('beta.steps.one')}</li>
            <li>{t('beta.steps.two')}</li>
            <li>{t('beta.steps.three')}</li>
          </ol>
          <p className="text-xs text-gray-500 dark:text-gray-400 pt-1">
            {t('beta.requirements')}
          </p>
        </section>

        <section className="rounded-2xl border border-gray-200 dark:border-amoled-border bg-white dark:bg-amoled-surface p-5 space-y-3">
          <h2 className="text-base font-semibold">{t('beta.ios.title')}</h2>
          <p className="text-sm text-gray-600 dark:text-gray-300 leading-relaxed">
            {t('beta.ios.body')}
          </p>
          <p className="text-sm font-medium text-gray-800 dark:text-gray-200 leading-relaxed">
            {t('beta.ios.step')}
          </p>
          <div className="pt-1">
            <Link
              to="/login"
              className="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-xl text-sm font-semibold bg-gray-100 hover:bg-gray-200 dark:bg-amoled-elevated dark:hover:bg-amoled-muted text-gray-900 dark:text-gray-100 transition"
            >
              {t('beta.ios.openWeb')}
            </Link>
          </div>
        </section>

        <div className="pt-2">
          <Link to="/" className="inline-flex items-center touch:min-h-11 text-sm text-primary dark:text-purple-400 hover:underline">
            {t('legal.backHome')}
          </Link>
        </div>
      </main>
    </div>
  )
}
