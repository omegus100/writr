import React from 'react'

// Placeholder until Phase 3 (home shelf with rows by status).
export default function Home() {
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 640 }}>
            <h1 style={{ margin: 0 }}>Your projects</h1>
            <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>
                The project shelf is coming. For now, import manuscripts with the command line:
            </p>
            <pre style={{ margin: 0, padding: 12, borderRadius: 8, background: 'var(--color-surface-2, rgba(127,127,127,.12))', overflowX: 'auto' }}>
                node scripts/import.js /data/ingest --apply
            </pre>
        </div>
    )
}
