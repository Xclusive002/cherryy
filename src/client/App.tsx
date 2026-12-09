import { Navigate, Route, Routes } from 'react-router-dom'
import Attributions from './Attributions'
import { hasAgeConfirmation } from './age-confirmation'
import { LandingPage, OnboardingPage } from './AuthScreens'
import { AuthProvider, useAuth } from './AuthProvider'
import DesignShowcase from './design/DesignShowcase'
import LegalPage, { type LegalPageKind } from './LegalPage'
import { DiscoveryExperience, MatchesScreen } from './Discovery'
import ChatScreen from './ChatScreen'
import AdminConsole from './AdminConsole'
import SettingsPage from './Settings'

function HomeRoute() {
  const { isLoading, user, profileComplete, error } = useAuth()
  if (isLoading) return <p className="auth-loading">Checking your sign-in...</p>
  if (user) return <Navigate to={profileComplete ? '/chat' : '/onboarding'} replace />
  if (error) return <LandingPage />
  return <LandingPage />
}

function AppRoute() {
  const { isLoading, user, profileComplete } = useAuth()
  if (isLoading) return <p className="auth-loading">Checking your sign-in...</p>
  if (!user || !hasAgeConfirmation()) return <Navigate to="/" replace />
  if (!profileComplete) return <Navigate to="/onboarding" replace />
  return <DiscoveryExperience />
}

function MatchesRoute() {
  const { isLoading, user, profileComplete } = useAuth()
  if (isLoading) return <p className="auth-loading">Checking your sign-in...</p>
  if (!user || !hasAgeConfirmation()) return <Navigate to="/" replace />
  if (!profileComplete) return <Navigate to="/onboarding" replace />
  return <MatchesScreen />
}

function ChatRoute() {
  const { isLoading, user, profileComplete } = useAuth()
  if (isLoading) return <p className="auth-loading">Checking your sign-in...</p>
  if (!user || !hasAgeConfirmation()) return <Navigate to="/" replace />
  if (!profileComplete) return <Navigate to="/onboarding" replace />
  return <ChatScreen />
}

function LegalRoute({ kind }: { kind: LegalPageKind }) {
  return <LegalPage kind={kind} />
}

function DevelopmentDesignRoute() {
  if (!import.meta.env.DEV) return <Navigate to="/" replace />
  return <DesignShowcase />
}

function AdminRoute() {
  return <AdminConsole />
}

function CherryRoutes() {
  return (
    <Routes>
      <Route path="/" element={<HomeRoute />} />
      <Route path="/onboarding" element={<OnboardingPage />} />
      <Route path="/app" element={<AppRoute />} />
      <Route path="/chat" element={<MatchesRoute />} />
      <Route path="/matches" element={<MatchesRoute />} />
      <Route path="/chat/:matchId" element={<ChatRoute />} />
      <Route path="/settings" element={<SettingsPage />} />
      <Route path="/admin" element={<AdminRoute />} />
      <Route path="/legal/terms" element={<LegalRoute kind="terms" />} />
      <Route path="/legal/privacy" element={<LegalRoute kind="privacy" />} />
      <Route path="/legal/community" element={<LegalRoute kind="community" />} />
      <Route path="/legal/safety" element={<LegalRoute kind="safety" />} />
      <Route path="/legal/attributions" element={<Attributions />} />
      <Route path="/design" element={<DevelopmentDesignRoute />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <CherryRoutes />
    </AuthProvider>
  )
}
