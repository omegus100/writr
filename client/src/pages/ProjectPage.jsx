import React, { useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useProject } from '../api/hooks'
import { errorMessage } from '../api/client'
import ProjectCover from '../components/ProjectCover'
import ItemViewer from '../components/ItemViewer'
import DraftCompare from '../components/DraftCompare'
import { StatusPicker, EditableTitle, DraftEditor, useCurrentDraftActions } from '../components/ProjectEdits'
import { GoBackButton, buttonClass } from '../components/Buttons'
import { DetailSkeleton } from '../components/Skeleton'
import { words, fullDate, monthYear, categoryLabel } from '../utils/format'
import styles from './ProjectPage.module.css'

const FORMAT = { docx: 'Word', epub: 'EPUB', pdf: 'PDF', rtf: 'RTF', txt: 'Text', md: 'Markdown', mixed: 'Mixed files', scrivener2: 'Scrivener 2', scrivener3: 'Scrivener 3' }
// Tabs in the order the spec lists them; any custom categories come after
const FIXED_TABS = ['chapters', 'outlines', 'characters', 'world', 'ideas', 'research']

const readerLink = (slug, draft, chapter) => `/projects/${slug}/read/${draft}${chapter != null ? `?chapter=${encodeURIComponent(chapter)}` : ''}`

export default function ProjectPage() {
    const { slug } = useParams()
    const [params, setParams] = useSearchParams()
    const { data, isLoading, error } = useProject(slug)
    const [openItem, setOpenItem] = useState(null)
    const [comparing, setComparing] = useState(null)
    const [editingDraft, setEditingDraft] = useState(null)
    const currentActions = useCurrentDraftActions(slug)

    if (isLoading) return <DetailSkeleton />
    if (error) {
        return (
            <div className={styles.page}>
                <GoBackButton to="/" label="All projects" />
                <p role="alert">{error.response?.status === 404 ? 'That project doesn’t exist.' : errorMessage(error, 'Couldn’t load this project.')}</p>
            </div>
        )
    }

    const { project, currentDraft: current, drafts, items } = data
    const extraTabs = Object.keys(items).filter((c) => !FIXED_TABS.includes(c) && items[c].length)
    const tabs = [...FIXED_TABS, ...extraTabs, 'wiki']
    const tab = tabs.includes(params.get('tab')) ? params.get('tab') : 'chapters'
    const setTab = (t) => setParams(t === 'chapters' ? {} : { tab: t }, { replace: true })
    const previous = drafts.filter((d) => d.id !== current?.id).reverse()
    const titleOf = (id) => drafts.find((d) => d.id === id)?.title
    const countFor = (t) => (t === 'chapters' ? current?.documents.length || 0 : t === 'wiki' ? null : (items[t] || []).length)

    return (
        <div className={styles.page}>
            <GoBackButton to="/" label="All projects" />

            <header className={styles.header}>
                <div className={styles.cover}><ProjectCover title={project.title} size="lg" /></div>
                <div className={styles.headText}>
                    <StatusPicker project={project} />
                    <EditableTitle project={project} className={styles.title} />
                    {current ? (
                        <div className={styles.current}>
                            <p className={styles.kicker}>
                                Current draft{project.currentDraftPinned ? ' · pinned' : ' · the newest'}
                                {project.currentDraftPinned && (
                                    <button type="button" className={styles.linkButton} disabled={currentActions.pending} onClick={currentActions.unpin}>Unpin</button>
                                )}
                            </p>
                            <div className={styles.draftTitleRow}>
                                <h2 className={styles.draftTitle}>{current.title}</h2>
                                {editingDraft !== current.id && <button type="button" className={styles.linkButton} onClick={() => setEditingDraft(current.id)}>Edit</button>}
                            </div>
                            {current.note && editingDraft !== current.id && <p className={styles.note}>{current.note}</p>}
                            {editingDraft === current.id && <DraftEditor slug={project.slug} draft={current} onDone={() => setEditingDraft(null)} />}
                            <p className={styles.facts}>
                                {words(current.wordCount)} · {current.documents.length} {current.format?.startsWith('scrivener') ? 'binder documents' : 'chapters'}
                                {current.internalDate && <> · last edited {fullDate(current.internalDate)}</>}
                            </p>
                            <div className={styles.actions}>
                                <Link to={readerLink(project.slug, current.slug)} className={buttonClass('primary')}>Read</Link>
                                {current.reader === 'epub'
                                    ? <Link to={`${readerLink(project.slug, current.slug)}?listen=1`} className={buttonClass('secondary')}>Listen</Link>
                                    : <button type="button" className={buttonClass('secondary')} disabled title="Listening works for EPUB drafts; this draft is a PDF">Listen</button>}
                            </div>
                        </div>
                    ) : (
                        <p className={styles.facts}>No draft imported yet.</p>
                    )}
                </div>
            </header>

            <div className={styles.tabs} role="tablist" aria-label="Project">
                {tabs.map((t) => {
                    const n = countFor(t)
                    return (
                        <button key={t} type="button" role="tab" aria-selected={tab === t} className={styles.tab} onClick={() => setTab(t)}>
                            {t === 'outlines' ? 'Outline' : categoryLabel(t)}
                            {n != null && <span className={styles.tabCount}>{n}</span>}
                        </button>
                    )
                })}
            </div>

            <div role="tabpanel" className={styles.panel}>
                {tab === 'chapters' && <Chapters project={project} draft={current} />}
                {tab === 'outlines' && <Outline draft={current} items={items.outlines || []} onOpen={setOpenItem} />}
                {tab === 'wiki' && (
                    <p className={styles.muted}>The wiki (pages for characters and places, where each name appears, a timeline) comes in a later update.</p>
                )}
                {!['chapters', 'outlines', 'wiki'].includes(tab) && <ItemList items={items[tab] || []} onOpen={setOpenItem} empty={`No ${categoryLabel(tab).toLowerCase()} material in this project.`} />}
            </div>

            {previous.length > 0 && (
                <section className={styles.drafts} aria-labelledby="previous-drafts">
                    <h2 id="previous-drafts" className={styles.sectionTitle}>Previous drafts</h2>
                    <ol className={styles.draftList}>
                        {previous.map((d) => (
                            <li key={d.id} className={styles.draftRow}>
                                <div className={styles.draftMain}>
                                    <span className={styles.draftName}>{String(d.position).padStart(2, '0')} · {d.title}</span>
                                    {d.note && <span className={styles.note}>{d.note}</span>}
                                    <span className={styles.muted}>
                                        {d.kind === 'partial' ? `Partial revision${titleOf(d.baseDraftId) ? ` of ${titleOf(d.baseDraftId)}` : ''} · ` : ''}
                                        {words(d.wordCount)} · {FORMAT[d.format] || d.format}
                                        {d.internalDate && <> · {monthYear(d.internalDate)}</>}
                                    </span>
                                </div>
                                <div className={styles.draftActions}>
                                    <Link to={readerLink(project.slug, d.slug)} className={buttonClass('secondary')}>Read</Link>
                                    <button type="button" className={buttonClass('secondary')} onClick={() => setEditingDraft(editingDraft === d.id ? null : d.id)}>Edit</button>
                                    <button type="button" className={buttonClass('secondary')} disabled={currentActions.pending} onClick={() => currentActions.pin(d)}>Make current</button>
                                    {current && (
                                        <button type="button" className={buttonClass('secondary')} aria-expanded={comparing === d.id} onClick={() => setComparing(comparing === d.id ? null : d.id)}>
                                            {comparing === d.id ? 'Hide comparison' : 'Compare to current'}
                                        </button>
                                    )}
                                </div>
                                {editingDraft === d.id && <DraftEditor slug={project.slug} draft={d} onDone={() => setEditingDraft(null)} />}
                                {comparing === d.id && <DraftCompare slug={project.slug} draft={d} current={current} />}
                            </li>
                        ))}
                    </ol>
                </section>
            )}

            <ItemViewer slug={project.slug} itemId={openItem} onClose={() => setOpenItem(null)} />
        </div>
    )
}

// The current draft's chapters (or Scrivener binder documents) with synopses, notes and labels
function Chapters({ project, draft }) {
    if (!draft) return <p className={styles.muted}>No draft yet.</p>
    if (!draft.documents.length) return <p className={styles.muted}>This draft has no chapters.</p>
    let topLevel = -1
    return (
        <ol className={styles.chapters}>
            {draft.documents.map((d) => {
                if (d.depth === 0) topLevel++
                const chapter = topLevel
                const meta = [d.meta?.label, d.meta?.status, ...(d.meta?.keywords || [])].filter(Boolean)
                return (
                    <li key={d.id} className={styles.chapter} style={{ '--depth': d.depth }}>
                        <div className={styles.chapterHead}>
                            <Link to={readerLink(project.slug, draft.slug, chapter)} className={styles.chapterTitle}>{d.title || 'Untitled'}</Link>
                            {d.wordCount > 0 && <span className={styles.muted}>{words(d.wordCount)}</span>}
                        </div>
                        {d.synopsis && <p className={styles.synopsis}>{d.synopsis}</p>}
                        {(meta.length > 0 || d.snapshotCount > 0) && (
                            <div className={styles.chips}>
                                {meta.map((m) => <span key={m} className={styles.chip}>{m}</span>)}
                                {d.snapshotCount > 0 && <span className={styles.chip}>{d.snapshotCount} snapshot{d.snapshotCount === 1 ? '' : 's'}</span>}
                            </div>
                        )}
                        {d.notes && (
                            <details className={styles.notes}>
                                <summary>Notes</summary>
                                <p>{d.notes}</p>
                            </details>
                        )}
                    </li>
                )
            })}
        </ol>
    )
}

// Outline: the current draft's synopses in order, then outline documents
function Outline({ draft, items, onOpen }) {
    const cards = (draft?.documents || []).filter((d) => d.synopsis)
    return (
        <div className={styles.outline}>
            {cards.length > 0 && (
                <section>
                    <h3 className={styles.subTitle}>Synopses in {draft.title}</h3>
                    <ol className={styles.cards}>
                        {cards.map((d) => (
                            <li key={d.id} className={styles.card} style={{ '--depth': d.depth }}>
                                <strong>{d.title}</strong>
                                <span>{d.synopsis}</span>
                            </li>
                        ))}
                    </ol>
                </section>
            )}
            <section>
                {cards.length > 0 && <h3 className={styles.subTitle}>Outline documents</h3>}
                <ItemList items={items} onOpen={onOpen} empty={cards.length ? 'No other outline documents.' : 'No outline in this project yet.'} />
            </section>
        </div>
    )
}

function ItemList({ items, onOpen, empty }) {
    if (!items.length) return <p className={styles.muted}>{empty}</p>
    return (
        <ul className={styles.items}>
            {items.map((it) => (
                <li key={it.id}>
                    <button type="button" className={styles.item} onClick={() => onOpen(it.id)}>
                        <span className={styles.itemTitle}>{it.title}</span>
                        <span className={styles.itemMeta}>
                            {it.type.toUpperCase()}
                            {it.flagged && <span className={styles.review} title={it.note || ''}>to review</span>}
                        </span>
                    </button>
                </li>
            ))}
        </ul>
    )
}
