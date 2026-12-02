import React, { Suspense, lazy } from 'react'
import { BrowserRouter as Router, Routes, Route, Link } from 'react-router-dom'
import Layout from './components/Layout'
import Home from './pages/Home'
import { ListSkeleton } from './components/Skeleton'

// Less-used pages load on demand (keeps the first load small)
const Settings = lazy(() => import('./pages/Settings'))
const Login = lazy(() => import('./pages/Login'))

function NotFound() {
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <h1 style={{ margin: 0 }}>Page not found</h1>
            <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>That page doesn’t exist.</p>
            <Link to="/">Go to your projects</Link>
        </div>
    )
}

// Phase 1 is the importer CLI; the project shelf, project page and reader arrive in Phase 3.
export default function App() {
    return (
        <Router>
            <Suspense fallback={<div style={{ maxWidth: 1200, margin: '40px auto', padding: '0 32px' }}><ListSkeleton rows={4} /></div>}>
            <Routes>
                <Route path="/" element={<Layout />}>
                    <Route index element={<Home />} />
                    <Route path="login" element={<Login />} />
                    <Route path="settings" element={<Settings />} />
                    <Route path="*" element={<NotFound />} />
                </Route>
            </Routes>
            </Suspense>
        </Router>
    )
}
