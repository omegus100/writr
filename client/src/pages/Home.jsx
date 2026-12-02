import React, { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useProjects } from '../api/hooks'
import { errorMessage } from '../api/client'
import ProjectCover from '../components/ProjectCover'
import { Skeleton } from '../components/Skeleton'
import { STATUS, words, monthYear } from '../utils/format'
import styles from './Home.module.css'

const SORTS = {
    edited: { label: 'Last edited' },
    title: { label: 'Title' },
    words: { label: 'Word count' },
}

// Default "last edited" order per row: finished books by when they were finished (the last
// writing date, until there's a completion date), ideas by when they were created.
function sortProjects(list, sort, status) {
    const by = {
        title: (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true }),
        words: (a, b) => b.wordCount - a.wordCount,
        edited: status === 'idea'
            ? (a, b) => String(b.createdAt).localeCompare(String(a.createdAt))
            : (a, b) => String(b.lastEdited).localeCompare(String(a.lastEdited)),
    }
    return [...list].sort(by[sort])
}

export default function Home() {
    const { data: projects, isLoading, error } = useProjects()
    const [sort, setSort] = useState(() => { try { return localStorage.getItem('home.sort') || 'edited' } catch { return 'edited' } })
    const rows = useMemo(() => Object.keys(STATUS).map((status) => ({
        status,
        projects: sortProjects((projects || []).filter((p) => p.status === status), sort, status),
    })).filter((r) => r.projects.length), [projects, sort])

    const changeSort = (e) => {
        setSort(e.target.value)
        try { localStorage.setItem('home.sort', e.target.value) } catch { /* private mode */ }
    }

    if (error) return <p role="alert">{errorMessage(error, 'Couldn’t load your projects.')}</p>

    return (
        <div className={styles.page}>
            <div className={styles.header}>
                <h1 className={styles.title}>Your projects</h1>
                {projects?.length > 1 && (
                    <label className={styles.sort}>
                        <span>Sort</span>
                        <select value={sort} onChange={changeSort}>
                            {Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                        </select>
                    </label>
                )}
            </div>

            {isLoading && (
                <div className={styles.strip} aria-busy="true" aria-label="Loading projects">
                    {[1, 2, 3, 4].map((k) => <div key={k} className={styles.card}><Skeleton height={210} /><Skeleton width="70%" height={14} /></div>)}
                </div>
            )}

            {projects && !projects.length && (
                <div className={styles.empty}>
                    <h2>No projects yet</h2>
                    <p>
                        <Link to="/import">Import your writing</Link>: scan the folder your books are in (one folder per book).
                        You see everything before anything is imported, and your files are only ever copied.
                    </p>
                </div>
            )}

            {rows.map((row) => (
                <section key={row.status} className={styles.row} aria-labelledby={`row-${row.status}`}>
                    <h2 id={`row-${row.status}`} className={styles.rowTitle}>
                        {STATUS[row.status]} <span className={styles.count}>{row.projects.length}</span>
                    </h2>
                    <ul className={styles.strip}>
                        {row.projects.map((p) => (
                            <li key={p.id} className={styles.card}>
                                <Link to={`/projects/${p.slug}`} className={styles.cardLink}>
                                    <ProjectCover title={p.title} />
                                    <span className={styles.cardTitle}>{p.title}</span>
                                    <span className={styles.meta}>
                                        {words(p.wordCount)}
                                        {p.lastEdited && <> · {monthYear(p.lastEdited)}</>}
                                    </span>
                                    <span className={styles.meta}>{p.draftCount} draft{p.draftCount === 1 ? '' : 's'}</span>
                                </Link>
                            </li>
                        ))}
                    </ul>
                </section>
            ))}
        </div>
    )
}
