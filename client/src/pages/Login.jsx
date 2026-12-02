import React, { useEffect, useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { api, errorMessage } from '../api/client'
import { TextInput } from '../components/FormOptions'
import { buttonClass } from '../components/Buttons'
import styles from '../components/FormPage.module.css'

const muted = { margin: 0, color: 'var(--color-text-muted)' }

export default function Login() {
    const { login, setupOwner, isOwner } = useAuth()
    const navigate = useNavigate()
    const [params] = useSearchParams()
    const next = params.get('next') || '/'
    const [code, setCode] = useState('')
    const [email, setEmail] = useState('')
    const [password, setPassword] = useState('')
    const [again, setAgain] = useState('')
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const [setupNeeded, setSetupNeeded] = useState(false)

    useEffect(() => {
        api.get('/auth/status').then(({ data }) => setSetupNeeded(data.setupNeeded)).catch(() => {})
    }, [])

    if (isOwner) return <Navigate to={next} replace />

    const run = async (e, action, fallback) => {
        e.preventDefault()
        setBusy(true)
        setError('')
        try {
            await action()
            navigate(next.startsWith('/') ? next : '/', { replace: true })
        } catch (err) {
            setError(errorMessage(err, fallback))
        } finally {
            setBusy(false)
        }
    }

    const errorLine = error && <p role="alert" style={{ margin: 0, color: 'var(--color-danger)' }}>{error}</p>

    if (setupNeeded) {
        const mismatch = again && password !== again
        const short = password && password.length < 10
        return (
            <div className={styles.page}>
                <h1 className={styles.title}>Create your account</h1>
                <p style={muted}>
                    First start: there’s no account yet. The server printed a <strong>setup code</strong> in its
                    log (on a NAS: the container’s Log tab, or <code>docker logs writer</code>).
                </p>
                <form onSubmit={(e) => run(e, () => setupOwner(code, email, password), 'Couldn’t create the account.')} className={styles.card}>
                    <TextInput label="Setup code" name="code" autoComplete="off" placeholder="XXXX-XXXX-XXXX" value={code} onChange={(e) => setCode(e.target.value)} />
                    <TextInput label="Email" name="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
                    <TextInput label="Password (at least 10 characters)" name="password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                    <TextInput label="Same password again" name="again" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
                    {mismatch && <p style={muted}>The passwords don’t match yet.</p>}
                    {errorLine}
                    <div className={styles.actions}>
                        <button type="submit" className={buttonClass('primary')} disabled={busy || !code || !email || !password || short || mismatch || password !== again}>
                            {busy ? 'Creating…' : 'Create account'}
                        </button>
                    </div>
                </form>
            </div>
        )
    }

    return (
        <div className={styles.page}>
            <h1 className={styles.title}>Sign in</h1>
            <p style={muted}>Sign in to manage your projects.</p>
            <form onSubmit={(e) => run(e, () => login(email, password), 'Sign-in failed. Try again.')} className={styles.card}>
                <TextInput label="Email" name="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
                <TextInput label="Password" name="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                {errorLine}
                <div className={styles.actions}>
                    <button type="submit" className={buttonClass('primary')} disabled={busy || !email || !password}>
                        {busy ? 'Signing in…' : 'Sign in'}
                    </button>
                </div>
            </form>
        </div>
    )
}
