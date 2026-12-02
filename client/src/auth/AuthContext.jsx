import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { api, getToken, setToken } from '../api/client'

const AuthContext = createContext(null)

// Who is signed in. On the server's own computer, before any account exists, the server says
// "local" owner (local mode): no sign-in needed.
export function AuthProvider({ children }) {
    const qc = useQueryClient()
    const [user, setUser] = useState(null)
    const [checking, setChecking] = useState(true)

    // On load: ask the server who we are (a stored token's owner, or the local-mode owner)
    useEffect(() => {
        api.get('/auth/me')
            .then(({ data }) => setUser(data.user))
            .catch(() => { if (getToken()) setToken(''); setUser(null) })
            .finally(() => setChecking(false))
    }, [])

    // A request came back 401 with a stored token: it expired
    useEffect(() => {
        const onExpired = () => setUser(null)
        window.addEventListener('auth:expired', onExpired)
        return () => window.removeEventListener('auth:expired', onExpired)
    }, [])

    const login = useCallback(async (email, password) => {
        const { data } = await api.post('/auth/login', { email, password })
        setToken(data.token)
        setUser(data.user)
        qc.invalidateQueries() // private fields (notes, loans) now visible
        return data.user
    }, [qc])

    // First-run setup: create the owner account with the setup code from the server log
    const setupOwner = useCallback(async (code, email, password) => {
        const { data } = await api.post('/auth/setup', { code, email, password })
        setToken(data.token)
        setUser(data.user)
        qc.invalidateQueries()
        return data.user
    }, [qc])

    const logout = useCallback(() => {
        setToken('')
        setUser(null)
        qc.invalidateQueries()
    }, [qc])

    const value = useMemo(() => ({
        user,
        checking,
        isOwner: user?.role === 'owner',
        isLocal: Boolean(user?.local),
        login,
        setupOwner,
        logout,
        replaceToken: (token) => setToken(token),
    }), [user, checking, login, setupOwner, logout])

    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export const useAuth = () => useContext(AuthContext)
