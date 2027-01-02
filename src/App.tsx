import { lazy, Suspense } from 'react'
import { Routes, Route, Navigate } from 'react-router'
import { useAuthStore } from './store/authStore'
import { useDesktopLockStore } from './store/desktopLockStore'
import { LandingPage } from './components/landing/LandingPage'
import { UpdateBanner } from './components/ui/UpdateBanner'
import { GlobalUpgradeModal } from './components/blossom/GlobalUpgradeModal'
import { isDesktop } from './lib/desktop/bridge'

const DesktopRuntime = lazy(() =>
  import('./components/desktop/DesktopRuntime').then(m => ({ default: m.DesktopRuntime }))
)

const DesktopPasskeyPage = lazy(() =>
  import('./components/desktop/DesktopPasskeyPage').then(m => ({ default: m.DesktopPasskeyPage }))
)

const ChatLayout = lazy(() =>
  import('./components/chat/ChatLayout').then(m => ({ default: m.ChatLayout }))
)

// Registration policy/payment code is needed only when opening this route.
const Nip05Page = lazy(() =>
  import('./components/nip05/Nip05Page').then(m => ({ default: m.Nip05Page }))
)

const DrivePage = lazy(() =>
  import('./components/drive/DrivePage').then(m => ({ default: m.DrivePage }))
)

// Pagina pubblica di un file condiviso: nessun login, la chiave è nel link.
const SharePage = lazy(() =>
  import('./components/drive/SharePage').then(m => ({ default: m.SharePage }))
)

// Pagina admin (niche + tira dentro NostrClient per risolvere i nomi): lazy,
// così non pesa sul bundle iniziale di landing/login.
const AdminRemindersPage = lazy(() =>
  import('./components/nip05/AdminRemindersPage').then(m => ({ default: m.AdminRemindersPage }))
)

const PrivacyPage=lazy(()=>import('./components/legal/PrivacyPage').then(m=>({default:m.PrivacyPage})))

const TermsPage=lazy(()=>import('./components/legal/TermsPage').then(m=>({default:m.TermsPage})))

const SecurityPage=lazy(()=>import('./components/legal/SecurityPage').then(m=>({default:m.SecurityPage})))

const TechnicalPage=lazy(()=>import('./components/technical/TechnicalPage').then(m=>({default:m.TechnicalPage})))

const BetaPage=lazy(()=>import('./components/beta/BetaPage').then(m=>({default:m.BetaPage})))

const InvitePage=lazy(()=>import('./components/invite/InvitePage').then(m=>({default:m.InvitePage})))

const LoginScreen=lazy(()=>import('./components/auth/LoginScreen').then(m=>({default:m.LoginScreen})))

const GroupJoinPage=lazy(()=>import('./components/group/GroupJoinPage').then(m=>({default:m.GroupJoinPage})))

const RouteSpinner = (
  <div className="flex h-[100dvh] items-center justify-center bg-gray-50 dark:bg-amoled-bg">
    <div className="w-8 h-8 rounded-full border-2 border-purple-500 border-t-transparent animate-spin" />
  </div>
)

// ── Navigazioni DINAMICHE ───────────────────────────────────────────────────
//
// React Router 6.x aveva due open redirect noti (GHSA-wrjc-x8rr-h8h6 e il
// CVE-2025-68470 che quello aggira): una destinazione controllata da un
// attaccante, passata a `<Link to>` o a `navigate()`, poteva portare fuori
// dall'origine. Dal 2026-11-21 il progetto e' su React Router 7.18.5, che li
// corregge (migrazione verificata: rotte, redirect, back/forward, reload, menu
// e deep link dalle notifiche identici alla 6.30.4 nel browser).
//
// La regola resta comunque buona igiene: oggi TUTTE le destinazioni sono
// stringhe letterali. Una destinazione che arriva da un URL, da un evento Nostr
// o da un input va validata contro un elenco chiuso di percorsi.
export default function App() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const desktopPhase = useDesktopLockStore((s) => s.phase)
  const desktop = isDesktop()
  const blockedByDesktopLock = desktop && desktopPhase !== 'unlocked'
  const hasIncomingShare =
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('share') === '1'

  return (
    <>
    {!blockedByDesktopLock && <UpdateBanner />}
    {desktop && <Suspense fallback={RouteSpinner}><DesktopRuntime /></Suspense>}
    {!blockedByDesktopLock && <GlobalUpgradeModal />}
    {blockedByDesktopLock ? (
      desktopPhase === 'locked' ? null : RouteSpinner
    ) : (
    <Routes>
      <Route
        path="/drive"
        element={
          isAuthenticated ? (
            <Suspense fallback={RouteSpinner}><DrivePage /></Suspense>
          ) : (
            <Navigate to="/login" replace />
          )
        }
      />
      <Route path="/login" element={isAuthenticated ? <Navigate to="/" replace /> : <Suspense fallback={RouteSpinner}><LoginScreen /></Suspense>} />
      <Route path="/desktop-passkey" element={<Suspense fallback={RouteSpinner}><DesktopPasskeyPage /></Suspense>} />
      <Route path="/s/:sha" element={<Suspense fallback={RouteSpinner}><SharePage /></Suspense>} />
      <Route path="/group/join" element={<Suspense fallback={RouteSpinner}><GroupJoinPage /></Suspense>} />
      {/* Registrazione NIP-05 @flectos.com: pubblica, gestisce da sé lo stato di login */}
      <Route path="/nip05" element={<Suspense fallback={RouteSpinner}><Nip05Page /></Suspense>} />
      {/* Audit operatore dei reminder inviati: il gate admin è lato server (403) */}
      <Route
        path="/admin/reminders"
        element={<Suspense fallback={RouteSpinner}><AdminRemindersPage /></Suspense>}
      />
      {/* Pagine pubbliche, accessibili anche senza login */}
      <Route path="/privacy" element={<Suspense fallback={RouteSpinner}><PrivacyPage /></Suspense>} />
      <Route path="/terms" element={<Suspense fallback={RouteSpinner}><TermsPage /></Suspense>} />
      {/* Politica di divulgazione: e' il bersaglio del campo `Policy` di
          security.txt (RFC 9116), che prima non c'era. */}
      <Route path="/security" element={<Suspense fallback={RouteSpinner}><SecurityPage /></Suspense>} />
      {/* Pagina tecnica pubblica (IT/EN, lazy-loaded con dizionario dedicato) */}
      <Route path="/how-it-works" element={<Suspense fallback={RouteSpinner}><TechnicalPage /></Suspense>} />
      {/* Download diretto beta Android (non indicizzato): directPlay / directFoss */}
      <Route path="/beta" element={<Suspense fallback={RouteSpinner}><BetaPage /></Suspense>} />
      <Route path="/repo" element={<Navigate to="/beta" replace />} />
      <Route path="/repo/*" element={<Navigate to="/beta" replace />} />
      {/* Link personale di invito chat (non indicizzato): apre chat o onboarding */}
      <Route path="/c/:npub" element={<Suspense fallback={RouteSpinner}><InvitePage /></Suspense>} />
      <Route
        path="/*"
        element={
          isAuthenticated ? (
            <Suspense fallback={
              <div className="flex h-[100dvh] items-center justify-center bg-gray-50 dark:bg-amoled-bg">
                <div className="w-8 h-8 rounded-full border-2 border-purple-500 border-t-transparent animate-spin" />
              </div>
            }>
              <ChatLayout />
            </Suspense>
          ) : hasIncomingShare ? (
            <Navigate to="/login" replace />
          ) : isDesktop() ? (
            <Suspense fallback={RouteSpinner}><LoginScreen /></Suspense>
          ) : (
            // Visitatore non autenticato: la landing pubblica spiega Flectos
            // prima di mandarlo al login (il CTA della landing porta a /login).
            <LandingPage />
          )
        }
      />
    </Routes>
    )}
    </>
  )
}
