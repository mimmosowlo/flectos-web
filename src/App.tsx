import { Routes, Route, Navigate } from 'react-router-dom'
import { useAuthStore } from './store/authStore'
import { LoginScreen } from './components/auth/LoginScreen'
import { ChatLayout } from './components/chat/ChatLayout'

export default function App() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)

  return (
    <Routes>
      <Route
        path="/login"
        element={isAuthenticated ? <Navigate to="/" replace /> : <LoginScreen />}
      />
      <Route
        path="/*"
        element={isAuthenticated ? <ChatLayout /> : <Navigate to="/login" replace />}
      />
    </Routes>
  )
}
