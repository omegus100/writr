// Every server read and write, as TanStack Query hooks. Pages use these instead of calling axios.
// Project, draft and reader hooks arrive with the Phase 3 UI.
import { useQuery } from '@tanstack/react-query'
import { api } from './client'

const get = (url, params) => api.get(url, { params }).then((r) => r.data)

export const keys = {
    health: ['health'],
}

export const useHealth = () => useQuery({ queryKey: keys.health, queryFn: () => get('/health') })
