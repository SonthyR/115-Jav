import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { apiGet, apiPut } from './client'

export type ScrapingSource = { id: string; enabled: boolean }
const sourcesKey = ['settings', 'scraping'] as const

export const sourceNames: Record<string, string> = {
  fanza: 'FANZA',
  fc2: 'FC2 官方',
  heyzo: 'HEYZO 官方',
  pacopacomama: 'Pacopacomama 官方',
  javbus: 'JavBus 备用源'
}

export function useScrapingSources() {
  return useQuery({
    queryKey: sourcesKey,
    queryFn: ({ signal }) => apiGet<ScrapingSource[]>('/api/settings/scraping', undefined, signal)
  })
}

export function useUpdateScrapingSources() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (sources: ScrapingSource[]) =>
      apiPut<ScrapingSource[]>('/api/settings/scraping', sources),
    onSuccess: sources => {
      client.setQueryData(sourcesKey, sources)
    }
  })
}

export type SubtitleSettings = { auto_fetch: boolean }
const subtitleSettingsKey = ['settings', 'subtitles'] as const

export function useSubtitleSettings() {
  return useQuery({
    queryKey: subtitleSettingsKey,
    queryFn: ({ signal }) => apiGet<SubtitleSettings>('/api/settings/subtitles', undefined, signal)
  })
}

export function useUpdateSubtitleSettings() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (cfg: SubtitleSettings) => apiPut<SubtitleSettings>('/api/settings/subtitles', cfg),
    onSuccess: cfg => {
      client.setQueryData(subtitleSettingsKey, cfg)
    }
  })
}
