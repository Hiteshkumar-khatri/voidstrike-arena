import { lazy, Suspense } from 'react'
import { Routes, Route, Navigate } from 'react-router'
import Landing from './pages/Landing'
import Privacy from './pages/Privacy'

// The game (three.js, physics, netcode) is code-split: visitors of the landing page never download it.
const Home = lazy(() => import('./pages/Home'))

function PlayFallback() {
  return (
    <div className="play-loading" role="status">
      <span>LOADING ARENA…</span>
    </div>
  )
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route
        path="/play"
        element={
          <Suspense fallback={<PlayFallback />}>
            <Home />
          </Suspense>
        }
      />
      <Route path="/privacy" element={<Privacy />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
