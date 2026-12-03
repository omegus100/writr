import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { api, errorMessage } from '../api/client'
import { useToast } from '../components/Toast'
import { TextInput } from '../components/FormOptions'
import { buttonClass } from '../components/Buttons'
import styles from './Settings.module.css'

const readTheme = () => { try { return localStorage.getItem('theme') || 'system' } catch { return 'system' } }

function applyTheme(value) {
    try {
        if (value === 'system') {
            localStorage.removeItem('theme')
            document.documentElement.removeAttribute('data-theme')
        } else {
            localStorage.setItem('theme', value)
            document.documentElement.setAttribute('data-theme', value)
        }
    } catch { document.documentElement.setAttribute('data-theme', value === 'system' ? '' : value) }
}

export default function Settings() {
    const { user, isOwner, isLocal, logout, replaceToken } = useAuth()
    const toast = useToast()
    const [theme, setTheme] = useState(readTheme)

    return (
        <div className={styles.page}>
            <h1 className={styles.title}>Settings</h1>

            <section className={styles.card} aria-labelledby="appearance">
                <h2 id="appearance" className={styles.h2}>Appearance</h2>
                <div className={styles.segment} role="radiogroup" aria-label="Theme">
                    {[['system', 'Match system'], ['light', 'Light'], ['dark', 'Dark']].map(([value, label]) => (
                        <button key={value} type="button" role="radio" aria-checked={theme === value} className={styles.segmentButton}
                            onClick={() => { applyTheme(value); setTheme(value) }}>
                            {label}
                        </button>
                    ))}
                </div>
            </section>

            <section className={styles.card} aria-labelledby="account">
                <h2 id="account" className={styles.h2}>Account</h2>
                {user?.homeNetwork ? (
                    <p className={styles.muted}>
                        <strong>Home network:</strong> no account needed. Anyone opening Writr from your home network can use it;
                        access from outside (through a reverse proxy) needs sign-in. To always require sign-in, set{' '}
                        <code>TRUST_HOME_NETWORK=off</code> in the stack’s settings.
                    </p>
                ) : isLocal ? (
                    <p className={styles.muted}>
                        <strong>Local mode:</strong> no account yet, so this computer is trusted and nothing else can get in.
                        To use Writr from another device, create an account: open Writr on that device and enter the setup code
                        printed in the server’s window, or in the <code>server</code> folder run <code>node scripts/create-owner.js you@example.com</code>.
                        Then sign in everywhere, this computer included.
                    </p>
                ) : isOwner ? (
                    <>
                        <p className={styles.muted}>Signed in as <strong>{user.email}</strong></p>
                        <div className={styles.row}>
                            <button type="button" className={buttonClass('secondary')} onClick={() => { logout(); toast.show('Signed out') }}>Sign out</button>
                            <button type="button" className={buttonClass('secondary')} onClick={async () => {
                                if (!window.confirm('Sign out on every device, including this one?')) return
                                try { await api.post('/auth/logout-everywhere'); logout(); toast.show('Signed out everywhere') } catch (err) { toast.error(errorMessage(err)) }
                            }}>Sign out everywhere</button>
                        </div>
                        <ChangePassword onDone={(token) => { replaceToken(token); toast.success('Password changed. Other devices were signed out.') }} />
                    </>
                ) : (
                    <p className={styles.muted}>You’re browsing as a visitor. <Link to="/login?next=/settings">Sign in</Link> to make changes.</p>
                )}
            </section>

        </div>
    )
}

function ChangePassword({ onDone }) {
    const toast = useToast()
    const [open, setOpen] = useState(false)
    const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' })
    const [busy, setBusy] = useState(false)
    const set = (e) => setForm((p) => ({ ...p, [e.target.name]: e.target.value }))

    if (!open) return <button type="button" className={styles.textButton} onClick={() => setOpen(true)}>Change password</button>

    const submit = async (e) => {
        e.preventDefault()
        if (form.newPassword !== form.confirm) { toast.error('The new passwords don’t match.'); return }
        setBusy(true)
        try {
            const { data } = await api.post('/auth/password', { currentPassword: form.currentPassword, newPassword: form.newPassword })
            onDone(data.token)
            setOpen(false)
            setForm({ currentPassword: '', newPassword: '', confirm: '' })
        } catch (err) {
            toast.error(errorMessage(err))
        } finally {
            setBusy(false)
        }
    }

    return (
        <form className={styles.form} onSubmit={submit}>
            <TextInput label="Current password" name="currentPassword" type="password" autoComplete="current-password" value={form.currentPassword} onChange={set} />
            <TextInput label="New password" name="newPassword" type="password" autoComplete="new-password" value={form.newPassword} onChange={set} hint="At least 10 characters" />
            <TextInput label="New password again" name="confirm" type="password" autoComplete="new-password" value={form.confirm} onChange={set} />
            <div className={styles.row}>
                <button type="submit" className={buttonClass('primary')} disabled={busy || form.newPassword.length < 10}>Change password</button>
                <button type="button" className={buttonClass('secondary')} onClick={() => setOpen(false)}>Cancel</button>
            </div>
        </form>
    )
}
