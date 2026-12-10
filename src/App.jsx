import { Navigate, Route, Routes } from 'react-router-dom'
import ProtectedRoute from '@/components/ProtectedRoute'
import LoginPage from '@/pages/LoginPage'
import InboxPage from '@/pages/InboxPage'
import DeepLinkPage from '@/pages/DeepLinkPage'
import SettingsPage from '@/pages/SettingsPage'

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<ProtectedRoute />}>
        {/* InboxPage stays mounted while switching chats; it reads the id via useMatch. */}
        <Route path="/" element={<InboxPage />}>
          <Route path="chat/:conversationId" element={null} />
        </Route>
        <Route path="/c" element={<DeepLinkPage />} />
        <Route path="/settings" element={<SettingsPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
