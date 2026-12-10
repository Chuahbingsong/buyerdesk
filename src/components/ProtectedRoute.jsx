import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '@/lib/auth'
import FullScreenSpinner from '@/components/FullScreenSpinner'

export default function ProtectedRoute() {
  const { session, loading } = useAuth()
  const location = useLocation()

  if (loading) return <FullScreenSpinner />
  // Keep the full target (incl. ?query for /c deep links) so login can return to it.
  if (!session) return <Navigate to="/login" replace state={{ from: location }} />
  return <Outlet />
}
