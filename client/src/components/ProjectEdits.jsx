import React, { useState } from 'react'
import { useUpdateProject, useUpdateDraft, useSetCurrentDraft } from '../api/hooks'
import { errorMessage } from '../api/client'
import { useToast } from './Toast'
import { buttonClass } from './Buttons'
import { STATUS } from '../utils/format'
import styles from './ProjectEdits.module.css'

// Status is metadata: changing it never moves files
export function StatusPicker({ project }) {
    const toast = useToast()
    const update = useUpdateProject(project.slug)
    return (
        <label className={styles.status}>
            <span className="sr-only">Status</span>
            <select
                value={project.status}
                disabled={update.isPending}
                onChange={(e) => update.mutate({ status: e.target.value }, {
                    onSuccess: () => toast.success(`Moved to ${STATUS[e.target.value]}`),
                    onError: (err) => toast.error(errorMessage(err)),
                })}
            >
                {Object.entries(STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
        </label>
    )
}

// The project title, with a small Rename control
export function EditableTitle({ project, className }) {
    const toast = useToast()
    const update = useUpdateProject(project.slug)
    const [editing, setEditing] = useState(false)
    const [value, setValue] = useState(project.title)

    if (!editing) {
        return (
            <div className={styles.titleRow}>
                <h1 className={className}>{project.title}</h1>
                <button type="button" className={styles.textButton} onClick={() => { setValue(project.title); setEditing(true) }}>Rename</button>
            </div>
        )
    }
    const save = (e) => {
        e.preventDefault()
        update.mutate({ title: value }, {
            onSuccess: () => { setEditing(false); toast.success('Renamed') },
            onError: (err) => toast.error(errorMessage(err)),
        })
    }
    return (
        <form className={styles.inline} onSubmit={save}>
            <label className="sr-only" htmlFor="project-title">Project title</label>
            <input id="project-title" className={styles.input} value={value} onChange={(e) => setValue(e.target.value)} autoFocus maxLength={200} />
            <button type="submit" className={buttonClass('primary')} disabled={update.isPending || !value.trim()}>Save</button>
            <button type="button" className={buttonClass('secondary')} onClick={() => setEditing(false)}>Cancel</button>
        </form>
    )
}

// Rename a draft and give it a note ("Camp NaNoWriMo 2013: just the words")
export function DraftEditor({ slug, draft, onDone }) {
    const toast = useToast()
    const update = useUpdateDraft(slug)
    const [title, setTitle] = useState(draft.title)
    const [note, setNote] = useState(draft.note || '')
    const save = (e) => {
        e.preventDefault()
        update.mutate({ draft: draft.slug, title, note }, {
            onSuccess: () => { toast.success('Draft saved'); onDone() },
            onError: (err) => toast.error(errorMessage(err)),
        })
    }
    return (
        <form className={styles.draftForm} onSubmit={save}>
            <label className={styles.field}>
                <span>Name</span>
                <input className={styles.input} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} autoFocus />
            </label>
            <label className={styles.field}>
                <span>Note</span>
                <textarea className={styles.input} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={2}
                    placeholder="e.g. Camp NaNoWriMo 2013: just getting the words down" />
            </label>
            <div className={styles.row}>
                <button type="submit" className={buttonClass('primary')} disabled={update.isPending || !title.trim()}>Save</button>
                <button type="button" className={buttonClass('secondary')} onClick={onDone}>Cancel</button>
            </div>
            <p className={styles.hint}>Renaming doesn’t move any files.</p>
        </form>
    )
}

// "Make current" (pins the draft) and "Unpin" (back to the newest full draft)
export function useCurrentDraftActions(slug) {
    const toast = useToast()
    const set = useSetCurrentDraft(slug)
    return {
        pending: set.isPending,
        pin: (draft) => set.mutate(draft.slug, { onSuccess: () => toast.success(`“${draft.title}” is now the current draft`), onError: (err) => toast.error(errorMessage(err)) }),
        unpin: () => set.mutate(null, { onSuccess: (d) => toast.success(`Current draft: ${d.currentDraft?.title || 'none'} (the newest)`), onError: (err) => toast.error(errorMessage(err)) }),
    }
}
