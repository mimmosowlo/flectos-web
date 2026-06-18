import { lazy, Suspense } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { useAuthStore } from './store/authStore'
import { LoginScreen } from './components/auth/LoginScreen'
import { GroupJoinPage } from './components/group/GroupJoinPage'

const ChatLayout = lazy(() =>
  import('./components/chat/ChatLayout').then(m => ({ default: m.ChatLayout }))
)

export default function App() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)

  return (
    <Routes>
      <Route
        path="/login"
        element={isAuthenticated ? <Navigate to="/" replace /> : <LoginScreen />}
      />
      <Route path="/group/join" element={<GroupJoinPage />} />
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
          ) : (
            <Navigate to="/login" replace />
          )
        }
      />
    </Routes>
  )
}
