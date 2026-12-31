import { useEffect } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useAuthStore } from '../../store/authStore'
import { parseInviteNpub, setPendingInvitePubkey } from '../../lib/invite/pendingInvite'
import { ThemeToggle } from '../ui/ThemeToggle'
import { LocaleSwitcher } from '../ui/LocaleSwitcher'
import { Icon } from '../ui/Icon'
import { useTranslation } from '../../i18n'
import brandIcon from '../../assets/brand-icon.webp'

export function InvitePage() {
  const { npub } = useParams<{ npub: string }>()
  const navigate = useNavigate()
  const { t } = useTranslation()
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const pubkey = parseInviteNpub(npub)

  useEffect(() => {
    const prevTitle = document.title
    document.title = `${t('invite.page.title')} · FLECTOS`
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

  // If already logged in on Web, jump straight into the chat with this contact.
  useEffect(() => {
    if (isAuthenticated && pubkey) {
      setPendingInvitePubkey(pubkey)
      navigate('/', { replace: true })
    }
  }, [isAuthenticated, pubkey, navigate])

  const openWebLogin = () => {
    if (pubkey) setPendingInvitePubkey(pubkey)
    navigate('/login')
  }

  const shortNpub = npub && npub.length > 24 ? `${npub.slice(0, 14)}…${npub.slice(-8)}` : npub
  const isIos =
    typeof navigator !== 'undefined' &&
    (/iP(hone|ad|od)/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))

  return (
    <div className="h-full overflow-y-auto bg-surface dark:bg-amoled-bg text-gray-900 dark:text-gray-100">
      <header
        className="sticky top-0 z-30 backdrop-blur bg-surface/80 dark:bg-amoled-bg/80 border-b border-gray-200 dark:border-amoled-border"
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
      >
        <nav className="max-w-2xl mx-auto px-5 h-16 flex items-center justify-between" aria-label={t('legal.nav.main')}>
          <Link to="/" className="flex items-center gap-2 font-semibold text-lg">
            <img src={brandIcon} alt="" aria-hidden="true" className="w-8 h-8 rounded-lg ring-1 ring-purple-500/25" />
            FLECTOS
          </Link>
          <div className="flex items-center gap-2">
            <LocaleSwitcher />
            <ThemeToggle />
          </div>
        </nav>
      </header>

      <main
        className="max-w-lg mx-auto px-5 py-12"
        style={{ paddingBottom: 'calc(3rem + var(--safe-bottom, env(safe-area-inset-bottom, 0px)))' }}
      >
        {!pubkey ? (
          <div className="rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 p-6 text-center space-y-3">
            <h1 className="text-lg font-bold text-amber-900 dark:text-amber-100">
              {t('invite.page.invalidTitle')}
            </h1>
            <p className="text-sm text-amber-800/90 dark:text-amber-200/80">
              {t('invite.page.invalidBody')}
            </p>
            <Link
              to="/"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-primary text-white text-sm font-medium hover:brightness-110 transition"
            >
              {t('invite.page.goHome')}
            </Link>
          </div>
        ) : (
          <div className="rounded-2xl border border-gray-200 dark:border-amoled-border bg-white dark:bg-amoled-surface p-6 sm:p-8 shadow-sm space-y-6 text-center">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-primary to-primary-light text-white flex items-center justify-center shadow-md">
              <Icon name="chat" className="w-7 h-7" />
            </div>

            <div className="space-y-2">
              <h1 className="text-2xl font-bold tracking-tight">
                {t('invite.page.title')}
              </h1>
              <p className="text-sm text-gray-600 dark:text-gray-400 leading-relaxed">
                {t('invite.page.subtitle')}
              </p>
            </div>

            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-gray-100 dark:bg-amoled-elevated text-xs font-mono text-gray-700 dark:text-gray-300">
              <Icon name="key" className="w-3.5 h-3.5 text-primary shrink-0" />
              <span>{shortNpub}</span>
            </div>

            <div className="space-y-2.5 pt-2">
              <button
                type="button"
                onClick={openWebLogin}
                className="w-full py-3 px-4 rounded-xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-sm font-semibold hover:brightness-110 transition flex items-center justify-center gap-2"
              >
                <Icon name="chat" className="w-4 h-4" />
                {t('invite.page.openWeb')}
              </button>

              {!isIos && (
                <Link
                  to="/beta"
                  className="w-full py-3 px-4 rounded-xl border border-gray-200 dark:border-amoled-border text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-amoled-elevated text-sm font-medium transition flex items-center justify-center gap-2"
                >
                  {t('invite.page.downloadAndroid')}
                </Link>
              )}
            </div>

            <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
              {t('invite.page.privacyNote')}
            </p>
          </div>
        )}
      </main>
    </div>
  )
}
