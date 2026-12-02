// The import plan as readable text for the terminal.

const n = (x) => Number(x || 0).toLocaleString('en-US')
const day = (iso) => (iso ? iso.slice(0, 10) : '—')
const DATE_SOURCE = { docx: 'in file', epub: 'in file', pdf: 'in file', rtf: 'in file', scrivener: 'Scrivener', file: 'file date' }
const pad = (s, w) => { s = String(s ?? ''); return s.length > w ? `${s.slice(0, w - 1)}…` : s.padEnd(w) }

function formatProject({ plan }, lines) {
    const target = plan.existingProjectId ? `existing project → library/${plan.existingSlug}` : 'new project'
    lines.push('', `━━ ${plan.title}   [${target}]`)

    const draftTitle = (id) => plan.drafts.find((d) => d.id === id)?.title || plan.existingDrafts.find((d) => d.id === id)?.title || id
    if (plan.existingDrafts.length) {
        lines.push('  Already in the library')
        for (const d of plan.existingDrafts) lines.push(`    ${String(d.position).padStart(2, '0')}  ${pad(d.title, 32)} ${n(d.words).padStart(9)} words  ${day(d.date)}${d.kind === 'partial' ? '  (partial)' : ''}`)
    }
    if (plan.drafts.length) {
        lines.push(plan.existingDrafts.length ? '  New drafts (in date order)' : '  Drafts (in date order)')
        for (const d of plan.drafts) {
            const pos = d.position ? String(d.position).padStart(2, '0') : '--'
            const kind = d.kind === 'partial' ? `partial of “${d.baseTitle}”` : d.action === 'skip' ? 'SKIP' : 'import'
            lines.push(`    ${pos}  ${pad(d.title, 32)} ${pad(d.format, 10)} ${n(d.words).padStart(9)} words  ${day(d.date)} (${DATE_SOURCE[d.dateSource] || 'no date'})  ${kind}`)
            const details = [`${d.chapters} chapter${d.chapters === 1 ? '' : 's'}`]
            if (d.documents) details.push(`${d.documents} binder documents`)
            if (d.snapshots) details.push(`${d.snapshots} snapshots`)
            if (d.closest) details.push(`closest: “${d.closest.title}” ${d.similarity}%`)
            lines.push(`        ${details.join(' · ')}`)
            if (d.suggestion) lines.push(`        → ${d.suggestion}`)
            if (d.changes && d.changes.changed.length && d.changes.changed.length <= 8) {
                lines.push(`        changed: ${d.changes.changed.map((c) => `${c.title} (${c.similarity}%)`).join(', ')}`)
            }
            for (const w of d.warnings || []) lines.push(`        ! ${w}`)
        }
    } else if (!plan.existingDrafts.length) {
        lines.push('  Drafts: none found')
    }
    if (plan.currentDraft) lines.push(`  Current draft: ${draftTitle(plan.currentDraft)}`)

    const toImport = plan.items.filter((i) => i.action === 'import')
    if (toImport.length) {
        lines.push('  Items')
        const byCat = new Map()
        for (const it of toImport) byCat.set(it.category, [...(byCat.get(it.category) || []), it])
        for (const cat of [...plan.categories, ...byCat.keys()].filter((c, i, a) => a.indexOf(c) === i && byCat.has(c))) {
            const list = byCat.get(cat)
            const names = list.slice(0, 6).map((i) => i.title).join(', ')
            lines.push(`    ${pad(cat, 11)} ${String(list.length).padStart(3)}  ${names}${list.length > 6 ? `, … +${list.length - 6}` : ''}`)
        }
    }
    const review = toImport.filter((i) => i.flagged)
    if (review.length) {
        lines.push(`  To review (${review.length})`)
        for (const it of review.slice(0, 25)) lines.push(`    ${pad(it.category, 11)} ${pad(it.source, 50)} ${it.reason || ''}`)
        if (review.length > 25) lines.push(`    … +${review.length - 25} more`)
    }
    const dupes = plan.items.filter((i) => i.action === 'skip')
    if (dupes.length) lines.push(`  Skipped duplicates: ${dupes.length} (${dupes.slice(0, 3).map((d) => d.source).join(', ')}${dupes.length > 3 ? ', …' : ''})`)
    if (plan.alreadyImported) lines.push(`  Already imported: ${plan.alreadyImported} file${plan.alreadyImported === 1 ? '' : 's'} (unchanged, skipped)`)
    if (plan.ignored) lines.push(`  Ignored: ${plan.ignored} system file${plan.ignored === 1 ? '' : 's'}`)
    if (plan.warnings.length) {
        lines.push('  Warnings')
        for (const w of plan.warnings) lines.push(`    ! ${w}`)
    }
}

function formatPlan(result, { apply = false } = {}) {
    const lines = [`Import plan for ${result.source}${result.single ? ' (one project)' : ''}`]
    lines.push(apply ? 'Applying…' : 'Dry run: nothing has been written. Add --apply to import.')
    if (result.hint) lines.push('', `Hint: ${result.hint}`)
    for (const p of result.projects) formatProject(p, lines)

    const plans = result.projects.map((p) => p.plan)
    const drafts = plans.flatMap((p) => p.drafts)
    const items = plans.flatMap((p) => p.items)
    const nothing = (p) => !p.drafts.some((d) => d.action === 'import') && !p.items.some((i) => i.action === 'import')
    lines.push('', 'Summary', [
        `${plans.length} project${plans.length === 1 ? '' : 's'} (${plans.filter((p) => !p.existingProjectId).length} new, ${plans.filter((p) => p.existingProjectId && !nothing(p)).length} with additions, ${plans.filter((p) => p.existingProjectId && nothing(p)).length} unchanged)`,
        `${drafts.filter((d) => d.action === 'import').length} drafts to import (${drafts.filter((d) => d.kind === 'partial' && d.action === 'import').length} partial), ${drafts.filter((d) => d.action === 'skip').length} to skip`,
        `${items.filter((i) => i.action === 'import').length} items (${items.filter((i) => i.action === 'import' && i.flagged).length} to review)`,
        `${plans.reduce((s, p) => s + p.warnings.length, 0)} warnings`,
    ].map((s) => `  ${s}`).join('\n'))
    return lines.join('\n')
}

module.exports = { formatPlan }
