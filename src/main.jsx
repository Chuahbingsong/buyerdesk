import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import '@/i18n'
import App from './App.jsx'
import { AuthProvider } from '@/lib/auth'
import { supabaseConfigured } from '@/lib/supabase'
import { Toaster } from '@/components/ui/sonner'

function MissingConfig() {
  return (
    <div className="flex min-h-dvh items-center justify-center p-6 text-center">
      <div className="max-w-md space-y-2">
        <p className="font-semibold">Supabase is not configured</p>
        <p className="text-sm text-muted-foreground">
          Copy <code>.env.example</code> to <code>.env.local</code>, set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY,
          then restart the dev server.
        </p>
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {supabaseConfigured ? (
      <AuthProvider>
        <BrowserRouter>
          <App />
          <Toaster />
        </BrowserRouter>
      </AuthProvider>
    ) : (
      <MissingConfig />
    )}
  </StrictMode>,
)
