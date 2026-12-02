import React, { Suspense, lazy } from 'react'
import { BrowserRouter as Router, Routes, Route, Link } from 'react-router-dom'
import Layout from './components/Layout'
import RequireOwner from './auth/RequireOwner'
import Home from './pages/Home'
import { ListSkeleton } from './components/Skeleton'

// Less-used pages load on demand (keeps the first load small; the reader pulls in pdf.js only for PDFs)
const ProjectPage = lazy(() => import('./pages/ProjectPage'))
const Reader = lazy(() => import('./pages/Reader'))
const Import = lazy(() => import('./pages/Import'))
const Settings = lazy(() => import('./pages/Settings'))
const Login = lazy(() => import('./pages/Login'))

// Manuscripts are private: every library page needs the owner signed in
const owner = (element) => <RequireOwner>{element}</RequireOwner>

function NotFound() {
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <h1 style={{ margin: 0 }}>Page not found</h1>
            <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>That page doesn’t exist.</p>
            <Link to="/">Go to your projects</Link>
        </div>
    )
}

export default function App() {
    return (
        <Router>
            <Suspense fallback={<div style={{ maxWidth: 1200, margin: '40px auto', padding: '0 32px' }}><ListSkeleton rows={4} /></div>}>
            <Routes>
                <Route path="/" element={<Layout />}>
                    <Route index element={owner(<Home />)} />
                    <Route path="projects/:slug" element={owner(<ProjectPage />)} />
                    <Route path="projects/:slug/read/:draft" element={owner(<Reader />)} />
                    <Route path="import" element={owner(<Import />)} />
                    <Route path="login" element={<Login />} />
                    <Route path="settings" element={<Settings />} />
                    <Route path="*" element={<NotFound />} />
                </Route>
            </Routes>
            </Suspense>
        </Router>
    )
}
