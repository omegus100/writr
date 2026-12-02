import React from 'react'
import { useCompare } from '../api/hooks'
import { errorMessage } from '../api/client'
import { words } from '../utils/format'
import { Skeleton } from './Skeleton'
import styles from './DraftCompare.module.css'

// How a previous draft differs from the current one, chapter by chapter
export default function DraftCompare({ slug, draft, current }) {
    const { data, isLoading, error } = useCompare(slug, current.slug, draft.slug)
    if (isLoading) return <div className={styles.box}><Skeleton height={14} width="50%" /><Skeleton height={14} width="70%" /></div>
    if (error) return <div className={styles.box} role="alert">{errorMessage(error, 'Couldn’t compare these drafts.')}</div>

    const c = data.changes
    const diff = data.a.wordCount - data.b.wordCount
    return (
        <div className={styles.box}>
            <p className={styles.summary}>
                <strong>{data.similarity}% similar.</strong>{' '}
                {diff === 0 ? 'Both are the same length' : `The current draft is ${words(Math.abs(diff))} ${diff > 0 ? 'longer' : 'shorter'}`}
                {data.a.chapters === data.b.chapters ? `, and both have ${data.a.chapters} chapter${data.a.chapters === 1 ? '' : 's'}.` : ` (${data.a.chapters} chapters; this one has ${data.b.chapters}).`}
            </p>
            <ul className={styles.stats}>
                <li><span className={styles.n}>{c.same}</span> unchanged</li>
                <li><span className={styles.n}>{c.changed.length}</span> rewritten</li>
                <li><span className={styles.n}>{c.added.length}</span> new in current</li>
                <li><span className={styles.n}>{c.removed.length}</span> only in this draft</li>
            </ul>
            {c.changed.length > 0 && (
                <details className={styles.details}>
                    <summary>Rewritten chapters</summary>
                    <ul>{c.changed.map((ch) => <li key={ch.title}>{ch.title}{ch.matches && ch.matches !== ch.title ? ` (was “${ch.matches}”)` : ''}: {ch.similarity}% the same</li>)}</ul>
                </details>
            )}
            {c.added.length > 0 && (
                <details className={styles.details}>
                    <summary>New in the current draft</summary>
                    <ul>{c.added.map((t) => <li key={t}>{t}</li>)}</ul>
                </details>
            )}
            {c.removed.length > 0 && (
                <details className={styles.details}>
                    <summary>Only in this draft</summary>
                    <ul>{c.removed.map((t) => <li key={t}>{t}</li>)}</ul>
                </details>
            )}
        </div>
    )
}
