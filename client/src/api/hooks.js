// Every server read, as TanStack Query hooks. Pages use these instead of calling axios.
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from './client'

const get = (url, params) => api.get(url, { params }).then((r) => r.data)
const enc = encodeURIComponent

export const keys = {
    projects: ['projects'],
    project: (slug) => ['projects', slug],
    chapters: (slug, draft) => ['projects', slug, 'drafts', draft, 'chapters'],
    compare: (slug, a, b) => ['projects', slug, 'compare', a, b],
    item: (slug, id) => ['projects', slug, 'items', id],
}

export const useProjects = () => useQuery({ queryKey: keys.projects, queryFn: () => get('/projects').then((d) => d.projects) })

export const useProject = (slug) =>
    useQuery({ queryKey: keys.project(slug), queryFn: () => get(`/projects/${enc(slug)}`), enabled: Boolean(slug) })

// Reader content: EPUB chapters (HTML) or, for a PDF draft, the file's URL. Books don't change
// while you read, so this stays cached.
export const useChapters = (slug, draft) =>
    useQuery({ queryKey: keys.chapters(slug, draft), queryFn: () => get(`/projects/${enc(slug)}/drafts/${enc(draft)}/chapters`), enabled: Boolean(slug && draft), staleTime: Infinity })

export const useCompare = (slug, a, b) =>
    useQuery({ queryKey: keys.compare(slug, a, b), queryFn: () => get(`/projects/${enc(slug)}/compare`, { a, b }), enabled: Boolean(slug && a && b), staleTime: Infinity })

export const useItem = (slug, id) =>
    useQuery({ queryKey: keys.item(slug, id), queryFn: () => get(`/projects/${enc(slug)}/items/${enc(id)}`), enabled: Boolean(slug && id) })

// ---------- writes (Phase 4) ----------
// Each returns the updated project page data, which replaces the cached copy.
function useProjectWrite(request) {
    const qc = useQueryClient()
    return useMutation({
        mutationFn: request,
        onSuccess: (detail) => {
            qc.setQueryData(keys.project(detail.project.slug), detail)
            qc.invalidateQueries({ queryKey: keys.projects, exact: true })
        },
    })
}

export const useUpdateProject = (slug) => useProjectWrite((data) => api.patch(`/projects/${enc(slug)}`, data).then((r) => r.data))
export const useSetCurrentDraft = (slug) => useProjectWrite((draft) => api.put(`/projects/${enc(slug)}/current-draft`, { draft }).then((r) => r.data))
export const useUpdateDraft = (slug) => useProjectWrite(({ draft, ...data }) => api.patch(`/projects/${enc(slug)}/drafts/${enc(draft)}`, data).then((r) => r.data))

// ---------- import review ----------
export const useImportDefaults = () => useQuery({ queryKey: ['imports', 'defaults'], queryFn: () => get('/imports/defaults'), staleTime: Infinity })
export const usePlanImport = () => useMutation({ mutationFn: (body) => api.post('/imports/plan', body).then((r) => r.data) })
export function useApplyImport() {
    const qc = useQueryClient()
    return useMutation({
        mutationFn: ({ id, projects }) => api.post(`/imports/${enc(id)}/apply`, { projects }).then((r) => r.data),
        onSettled: () => qc.invalidateQueries({ queryKey: keys.projects }),
    })
}
