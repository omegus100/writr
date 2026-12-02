import React, { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useImportDefaults, usePlanImport, useApplyImport } from '../api/hooks'
import { errorMessage } from '../api/client'
import { useToast } from '../components/Toast'
import { buttonClass } from '../components/Buttons'
import { STATUS, words, monthYear, categoryLabel } from '../utils/format'
import styles from './Import.module.css'

const FORMAT = { docx: 'Word', epub: 'EPUB', pdf: 'PDF', rtf: 'RTF', txt: 'Text', md: 'Markdown', mixed: 'Mixed', scrivener2: 'Scrivener 2', scrivener3: 'Scrivener 3' }
const DATE_SOURCE = { docx: 'in file', epub: 'in file', pdf: 'in file', rtf: 'in file', scrivener: 'Scrivener', file: 'file date' }
const readPref = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } }
const writePref = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* private mode */ } }

// Import review: scan a folder (nothing is written), change any decision, then import
export default function Import() {
    const toast = useToast()
    const { data: defaults } = useImportDefaults()
    const planner = usePlanImport()
    const applier = useApplyImport()
    const [form, setForm] = useState(() => readPref('import.form', { source: '', single: false, includeSeen: false }))
    const [projects, setProjects] = useState(null) // editable copies of the plan's projects
    const [outcomes, setOutcomes] = useState(null)
    const plan = planner.data

    useEffect(() => {
        if (plan) setProjects(plan.projects.map((p) => ({ ...structuredClone(p), include: true, currentChanged: false })))
    }, [plan])

    const scan = (e) => {
        e.preventDefault()
        setOutcomes(null)
        writePref('import.form', form)
        planner.mutate({ source: form.source || undefined, single: form.single, includeSeen: form.includeSeen }, {
            onError: (err) => toast.error(errorMessage(err, 'Couldn’t scan that folder.')),
        })
    }

    const change = (key, fn) => setProjects((list) => list.map((p) => (p.key === key ? fn(structuredClone(p)) : p)))

    const totals = useMemo(() => {
        const live = (projects || []).filter((p) => p.include)
        return {
            projects: live.length,
            drafts: live.reduce((n, p) => n + p.drafts.filter((d) => d.action === 'import').length, 0),
            items: live.reduce((n, p) => n + p.items.filter((i) => i.action === 'import').length, 0),
        }
    }, [projects])

    const apply = () => {
        const edits = projects.map((p) => ({
            key: p.key,
            skip: !p.include,
            title: p.title,
            status: p.status,
            ...(p.currentChanged ? { currentDraft: p.currentDraft || null } : {}),
            drafts: Object.fromEntries(p.drafts.map((d) => [d.id, { action: d.action, title: d.title, kind: d.kind, baseDraft: d.baseDraft || null }])),
            items: Object.fromEntries(p.items.map((i) => [i.id, { action: i.action, title: i.title, category: i.category }])),
        }))
        applier.mutate({ id: plan.id, projects: edits }, {
            onSuccess: (data) => { setOutcomes(data.outcomes); setProjects(null); planner.reset(); toast.success('Imported') },
            onError: (err) => toast.error(errorMessage(err, 'The import failed.')),
        })
    }

    return (
        <div className={styles.page}>
            <h1 className={styles.title}>Import</h1>
            <p className={styles.lead}>
                Scan a folder to see what would be imported. Nothing is written until you press Import, and your files are only ever copied,
                never changed.
            </p>

            <form className={styles.scan} onSubmit={scan}>
                <label className={styles.field}>
                    <span>Folder</span>
                    <input className={styles.input} aria-label="Folder" value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })}
                        placeholder={defaults?.defaultSource || 'Folder with your manuscripts'} spellCheck={false} />
                    <small>Each folder inside is one project. Leave empty for {defaults?.manuscriptsDir ? 'your manuscripts folder' : 'the drop zone'}{defaults ? ` (${defaults.defaultSource})` : ''}.</small>
                </label>
                <div className={styles.checks}>
                    <label><input type="checkbox" checked={form.single} onChange={(e) => setForm({ ...form, single: e.target.checked })} /> This folder is one book</label>
                    <label><input type="checkbox" checked={form.includeSeen} onChange={(e) => setForm({ ...form, includeSeen: e.target.checked })} /> Offer files skipped in earlier imports again</label>
                </div>
                <button type="submit" className={buttonClass('primary')} disabled={planner.isPending}>{planner.isPending ? 'Scanning…' : 'Scan'}</button>
            </form>

            {outcomes && (
                <section className={styles.result} aria-live="polite">
                    <h2>Imported</h2>
                    <ul>
                        {outcomes.map((o) => (
                            <li key={o.key}>
                                {o.error ? <span className={styles.error}>{o.title}: failed ({o.error})</span>
                                    : o.changed ? <><Link to={`/projects/${o.slug}`}>{o.title}</Link>: {o.drafts} draft{o.drafts === 1 ? '' : 's'}, {o.items} item{o.items === 1 ? '' : 's'}</>
                                        : <>{o.title}: nothing new</>}
                            </li>
                        ))}
                    </ul>
                </section>
            )}

            {plan?.hint && <p className={styles.hint}>{plan.hint.replace('add --project', 'tick “This folder is one book”')}</p>}
            {projects && !projects.length && <p className={styles.muted}>That folder is empty.</p>}

            {projects?.map((p) => <ProjectPlan key={p.key} project={p} onChange={(fn) => change(p.key, fn)} />)}

            {projects?.length > 0 && (
                <div className={styles.applyBar}>
                    <span>{totals.projects} project{totals.projects === 1 ? '' : 's'} · {totals.drafts} draft{totals.drafts === 1 ? '' : 's'} · {totals.items} item{totals.items === 1 ? '' : 's'}</span>
                    <button type="button" className={buttonClass('primary')} onClick={apply} disabled={applier.isPending || !totals.projects}>
                        {applier.isPending ? 'Importing…' : 'Import'}
                    </button>
                </div>
            )}
        </div>
    )
}

function ProjectPlan({ project: p, onChange }) {
    const imported = p.drafts.filter((d) => d.action === 'import')
    const baseChoices = [...p.existingDrafts.map((d) => ({ id: d.id, title: `${d.title} (in library)` })), ...imported.map((d) => ({ id: d.id, title: d.title }))]
    // a partial revision can't be the current draft: it's only some chapters
    const currentChoices = [...p.existingDrafts.filter((d) => d.kind !== 'partial'), ...imported.filter((d) => d.kind !== 'partial')]
    const byCategory = {}
    for (const it of p.items) (byCategory[it.category] ||= []).push(it)
    const categories = [...new Set([...p.categories, ...Object.keys(byCategory)])]
    const nothingNew = !p.drafts.length && !p.items.length

    return (
        <section className={`${styles.project} ${p.include ? '' : styles.excluded}`} aria-label={p.title}>
            <header className={styles.projectHead}>
                <label className={styles.include}>
                    <input type="checkbox" checked={p.include} onChange={(e) => onChange((x) => ({ ...x, include: e.target.checked }))} />
                    <span className="sr-only">Import this project</span>
                </label>
                <input className={`${styles.input} ${styles.projectTitle}`} value={p.title} aria-label="Project title"
                    onChange={(e) => onChange((x) => ({ ...x, title: e.target.value }))} />
                <select className={styles.select} value={p.status} aria-label="Status" onChange={(e) => onChange((x) => ({ ...x, status: e.target.value }))}>
                    {Object.entries(STATUS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
                <span className={styles.badge}>{p.existingProjectId ? 'In the library' : 'New'}</span>
            </header>

            {nothingNew && <p className={styles.muted}>Nothing new: {p.alreadyImported} file{p.alreadyImported === 1 ? '' : 's'} already imported.</p>}

            {p.include && p.drafts.length > 0 && (
                <>
                    <h3 className={styles.sub}>Drafts</h3>
                    <ol className={styles.drafts}>
                        {p.drafts.map((d) => (
                            <li key={d.id} className={`${styles.draft} ${d.action === 'skip' ? styles.skipped : ''}`}>
                                <label className={styles.include}>
                                    <input type="checkbox" checked={d.action === 'import'} aria-label={`Import ${d.title}`}
                                        onChange={(e) => onChange((x) => { x.drafts.find((y) => y.id === d.id).action = e.target.checked ? 'import' : 'skip'; return x })} />
                                </label>
                                <div className={styles.draftBody}>
                                    <input className={styles.input} value={d.title} aria-label="Draft name"
                                        onChange={(e) => onChange((x) => { x.drafts.find((y) => y.id === d.id).title = e.target.value; return x })} />
                                    <span className={styles.facts}>
                                        {FORMAT[d.format] || d.format} · {words(d.words)} · {d.chapters} chapter{d.chapters === 1 ? '' : 's'}
                                        {d.date && <> · {monthYear(d.date)} ({DATE_SOURCE[d.dateSource] || 'no date'})</>}
                                    </span>
                                    {d.suggestion && <span className={styles.suggestion}>{d.suggestion}</span>}
                                    {(d.warnings || []).map((w) => <span key={w} className={styles.warning}>{w}</span>)}
                                    {d.action === 'import' && (
                                        <span className={styles.kind}>
                                            <select className={styles.select} value={d.kind === 'partial' ? d.baseDraft || '' : ''} aria-label="Full draft or partial revision"
                                                onChange={(e) => onChange((x) => { const y = x.drafts.find((z) => z.id === d.id); y.kind = e.target.value ? 'partial' : 'full'; y.baseDraft = e.target.value || null; return x })}>
                                                <option value="">Full draft</option>
                                                {baseChoices.filter((b) => b.id !== d.id).map((b) => <option key={b.id} value={b.id}>Partial revision of {b.title}</option>)}
                                            </select>
                                        </span>
                                    )}
                                </div>
                            </li>
                        ))}
                    </ol>
                    {currentChoices.length > 0 && (
                        <label className={styles.currentPick}>
                            <span>Current draft</span>
                            <select className={styles.select} value={p.currentChanged ? p.currentDraft || '' : ''}
                                onChange={(e) => onChange((x) => ({ ...x, currentDraft: e.target.value || null, currentChanged: Boolean(e.target.value) }))}>
                                <option value="">Newest full draft (automatic)</option>
                                {currentChoices.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
                            </select>
                        </label>
                    )}
                </>
            )}

            {p.include && p.items.length > 0 && (
                <>
                    <h3 className={styles.sub}>Material</h3>
                    {categories.filter((c) => byCategory[c]?.length).map((c) => {
                        const list = byCategory[c]
                        const review = list.filter((i) => i.flagged && i.action === 'import').length
                        return (
                            <details key={c} className={styles.category} open={review > 0}>
                                <summary>
                                    {categoryLabel(c)} <span className={styles.count}>{list.filter((i) => i.action === 'import').length} of {list.length}</span>
                                    {review > 0 && <span className={styles.reviewBadge}>{review} to review</span>}
                                </summary>
                                <ul className={styles.items}>
                                    {list.map((it) => (
                                        <li key={it.id} className={`${styles.item} ${it.action === 'skip' ? styles.skipped : ''}`}>
                                            <input type="checkbox" checked={it.action === 'import'} aria-label={`Import ${it.title}`}
                                                onChange={(e) => onChange((x) => { x.items.find((y) => y.id === it.id).action = e.target.checked ? 'import' : 'skip'; return x })} />
                                            <span className={styles.itemTitle}>{it.title}</span>
                                            <select className={styles.select} value={it.category} aria-label={`Category of ${it.title}`}
                                                onChange={(e) => {
                                                    let value = e.target.value
                                                    if (value === '__new') {
                                                        value = (window.prompt('New category name (e.g. magic, maps):') || '').trim().toLowerCase()
                                                        if (!value) return
                                                    }
                                                    onChange((x) => { x.items.find((y) => y.id === it.id).category = value; if (!x.categories.includes(value)) x.categories.push(value); return x })
                                                }}>
                                                {categories.map((cat) => <option key={cat} value={cat}>{categoryLabel(cat)}</option>)}
                                                <option value="__new">New category…</option>
                                            </select>
                                            <span className={styles.itemWhy}>
                                                {it.note || it.reason}
                                                {it.flagged && it.action === 'import' && <strong> · review</strong>}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            </details>
                        )
                    })}
                </>
            )}

            {p.include && p.warnings.length > 0 && (
                <details className={styles.warnings}>
                    <summary>{p.warnings.length} warning{p.warnings.length === 1 ? '' : 's'}</summary>
                    <ul>{p.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
                </details>
            )}
        </section>
    )
}
