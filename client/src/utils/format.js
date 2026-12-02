import { apiUrl, getToken } from '../api/client'

export const words = (n) => `${Number(n || 0).toLocaleString()} word${n === 1 ? '' : 's'}`

// "Mar 2016"; dates inside old files only matter to the month
export const monthYear = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', year: 'numeric' }) : '')
export const fullDate = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : '')

// A library file URL that works in <img>, <a target=_blank> and pdf.js (which can't send headers)
export function fileUrl(url, { download = false } = {}) {
    if (!url) return ''
    const params = new URLSearchParams({ token: getToken() })
    if (download) params.set('download', '1')
    return `${apiUrl(url)}?${params}`
}

export const STATUS = {
    writing: 'Currently writing',
    shelved: 'Shelved',
    finished: 'Finished',
    idea: 'Ideas',
}

// "characters" -> "Characters"
export const categoryLabel = (c) => (c ? c.charAt(0).toUpperCase() + c.slice(1) : '')

// Same title, same cover color, everywhere
export function coverColor(title) {
    let h = 0
    for (const ch of String(title || '')) h = (h * 31 + ch.codePointAt(0)) >>> 0
    return `var(--cover-${(h % 6) + 1})`
}
