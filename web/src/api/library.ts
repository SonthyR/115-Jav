import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient
} from '@tanstack/react-query'

import { apiDelete, apiGet, apiPost } from '@/api/client'
import type { DiscoverMovieDetail } from '@/api/discover'
import { movieStateKeys } from '@/api/movie-states'
import { refreshQueries } from '@/api/query-refresh'
import { panKeys, type PanAccountStatus } from '@/api/pan'
import { taskKeys, type LibrarySource, type ScanTask, type Task } from '@/api/tasks'

export const LIBRARY_PAGE_SIZE = 20
// The watch poster grid shows 3, 4 or 6 per row, so 24 always fills its rows.
export const WATCH_PAGE_SIZE = 24

export type LibraryEntity = { provider?: string; id?: string; name: string }

export type LibraryMovie = {
  id: number
  code: string
  title: string
  javdb_id?: string
  cover?: string
  poster?: string
  fanart?: string
  release_date?: string
  duration: number
  rating: number
  maker?: LibraryEntity
  series?: LibraryEntity
  director?: LibraryEntity
  actors: LibraryEntity[]
  tags: Array<{ id: number; provider: string; source_id: string; name: string }>
  scrape_status: 'pending' | 'done' | 'failed'
  // Versions or parts of the movie in the library.
  file_count: number
  // A video's name marks Chinese subtitles.
  chinese?: boolean
  // A video's name marks an LTX / Jasna decensored release.
  ltx?: boolean
  // Watched to the end, here or in an Emby client.
  played?: boolean
}

type LibraryPage = {
  source?: LibrarySource
  movies: LibraryMovie[]
  total: number
  page: number
  has_more: boolean
}

export const libraryKeys = {
  all: ['library'] as const,
  detail: (id: number) => ['library', 'detail', id] as const,
  movies: (page: number, filter: LibraryFilter = {}, limit = LIBRARY_PAGE_SIZE) =>
    ['library', 'movies', page, filter, limit] as const
}

export type LibraryMovieDetail = Omit<DiscoverMovieDetail, 'release_status'> & {
  library_id: number
  scrape_status: LibraryMovie['scrape_status']
}

export function useLibraryMovie(id: number) {
  return useQuery({
    queryKey: libraryKeys.detail(id),
    queryFn: ({ signal }) =>
      apiGet<LibraryMovieDetail>(`/api/library/movies/${id}`, undefined, signal)
  })
}

export type LibrarySort = 'added' | 'release' | 'code' | 'rating'

export type LibraryFilter = {
  q?: string
  chinese?: boolean
  sort?: LibrarySort
  actor?: string
  maker?: string
  series?: string
  tag?: string
  year?: number
  collection?: number
  watched?: LibraryWatched
  problem?: LibraryProblem
  subtitle?: LibrarySubtitle
  ltx?: LibraryLTX
}

export type LibraryWatched = 'yes' | 'no'
// Movies needing attention: failed scrapes, no artwork, or several videos.
export type LibraryProblem = 'failed' | 'nocover' | 'versions'
export type LibrarySubtitle = 'has' | 'external' | 'missing'
export type LibraryLTX = 'only' | 'none'

export type LibraryFacetKind = 'actor' | 'maker' | 'series' | 'tag' | 'year'

// alias is the catalogue's Japanese name when the library uses a translated one;
// javdb_id is the actor's JavDB ID when the library knows it; names lists the
// spellings merged into one actor, such as a Chinese and a Japanese name.
export type LibraryFacet = {
  name: string
  count: number
  avatar?: string
  alias?: string
  javdb_id?: string
  names?: string[]
}

// findFacet finds a facet by its name or one merged into it, so links made
// before a merge still land on the actor.
export function findFacet(list: LibraryFacet[] | undefined, name: string) {
  return list?.find(item => item.name === name) ?? list?.find(item => item.names?.includes(name))
}

export type LibraryFacets = Record<
  'actors' | 'makers' | 'series' | 'tags' | 'years',
  LibraryFacet[]
>

export function useLibraryFacets() {
  return useQuery({
    queryKey: [...libraryKeys.all, 'facets'],
    queryFn: ({ signal }) => apiGet<LibraryFacets>('/api/library/facets', undefined, signal),
    staleTime: 60_000
  })
}

export function useLibraryMovies(
  page: number,
  filter: LibraryFilter = {},
  limit = LIBRARY_PAGE_SIZE
) {
  return useQuery({
    queryKey: libraryKeys.movies(page, filter, limit),
    queryFn: ({ signal }) =>
      apiGet<LibraryPage>(
        '/api/library/movies',
        {
          page,
          limit,
          q: filter.q,
          chinese: filter.chinese ? 'true' : undefined,
          sort: filter.sort,
          actor: filter.actor,
          maker: filter.maker,
          series: filter.series,
          tag: filter.tag,
          year: filter.year,
          collection: filter.collection,
          watched: filter.watched,
          problem: filter.problem,
          subtitle: filter.subtitle,
          ltx: filter.ltx
        },
        signal
      ),
    placeholderData: keepPreviousData
  })
}

export function useStartLibraryScan() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (rebuild: boolean) =>
      apiPost<ScanTask>(rebuild ? '/api/library/rebuild' : '/api/library/scan'),
    onMutate: () => queryClient.getQueryData<Task[]>(taskKeys.all),
    onSuccess: (task, _rebuild, previous) => {
      cacheScanTask(queryClient, task, previous)
      return refreshQueries(queryClient, taskKeys.all)
    }
  })
}

export function useRescrapeLibraryMovie(id: number) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (code?: string) => apiPost<ScanTask>(`/api/library/movies/${id}/scrape`, { code }),
    onMutate: () => queryClient.getQueryData<Task[]>(taskKeys.all),
    onSuccess: (task, _code, previous) => {
      cacheScanTask(queryClient, task, previous)
      return refreshQueries(queryClient, libraryKeys.all, taskKeys.all, movieStateKeys.all)
    }
  })
}

export function useDeleteLibraryMovie() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, deleteCloud }: { id: number; deleteCloud: boolean }) =>
      apiDelete<{ deleted: boolean }>(
        `/api/library/movies/${id}${deleteCloud ? '?delete_cloud=true' : ''}`
      ),
    onSuccess: () => refreshQueries(queryClient, libraryKeys.all, movieStateKeys.all)
  })
}

function cacheScanTask(queryClient: QueryClient, task: ScanTask, previous: Task[] | undefined) {
  const account = queryClient.getQueryData<PanAccountStatus>(panKeys.account)
  if (
    account &&
    (!account.connected ||
      account.account?.id !== task.source.account_id ||
      account.directory?.id !== task.source.directory.id)
  )
    return
  const state = queryClient.getQueryState(taskKeys.all)
  if ((state?.fetchStatus ?? 'idle') !== 'idle' || state?.data !== previous) return
  queryClient.setQueryData<Task[]>(taskKeys.all, tasks => [
    task,
    ...(tasks ?? []).filter(item => item.id !== task.id)
  ])
}

// The GFriends portrait, cached by the backend; it answers 404 when there is none.
export function actorAvatarURL(name: string) {
  return `/api/actors/avatar?name=${encodeURIComponent(name)}`
}

export type AuditFile = {
  id: number
  name: string
  size: number
  chinese: boolean
  uncensored: boolean
  ltx: boolean
  is_4k: boolean
  score: number
  recommended_keep: boolean
  cloud_backed: boolean
}

export type AuditDuplicateMovie = {
  id: number
  code: string
  title: string
  cover?: string
  poster?: string
  files: AuditFile[]
  can_save_bytes: number
}

export type AuditLowQualityMovie = {
  id: number
  code: string
  title: string
  cover?: string
  poster?: string
  file_name: string
  size: number
}

export type AuditJunkFile = {
  file_id: number
  movie_id: number
  code: string
  title: string
  cover?: string
  poster?: string
  name: string
  size: number
  reason: 'promo_duplicate' | 'strm_leftover' | string
  reason_label: string
  cloud_backed: boolean
}

export type AuditReport = {
  total_movies: number
  duplicates: AuditDuplicateMovie[]
  low_quality: AuditLowQualityMovie[]
  junk_files: AuditJunkFile[]
  missing_subtitle_count: number
  scrape_failed_count: number
}

export function useLibraryAudit(enabled: boolean) {
  return useQuery({
    queryKey: [...libraryKeys.all, 'audit'],
    queryFn: ({ signal }) => apiGet<AuditReport>('/api/library/audit', undefined, signal),
    enabled,
    staleTime: 0
  })
}

export function useKeepLibraryFile() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      movieID,
      keepFileID,
      deleteCloud
    }: {
      movieID: number
      keepFileID: number
      deleteCloud: boolean
    }) =>
      apiPost<{ removed: number }>(`/api/library/movies/${movieID}/files/keep`, {
        keep_file_id: keepFileID,
        delete_cloud: deleteCloud
      }),
    onSuccess: () => refreshQueries(queryClient, libraryKeys.all)
  })
}

export function useDeleteAuditFiles() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ fileIDs, deleteCloud }: { fileIDs: number[]; deleteCloud: boolean }) =>
      apiPost<{ removed: number }>('/api/library/audit/files/delete', {
        file_ids: fileIDs,
        delete_cloud: deleteCloud
      }),
    onSuccess: () => refreshQueries(queryClient, libraryKeys.all)
  })
}

export type SubtitleBatchMode = 'missing' | 'fix_invalid' | 'upgrade_online'

export type SubtitleBatchStatus = {
  running: boolean
  mode?: SubtitleBatchMode
  total: number
  processed: number
  attached: number
  skipped: number
  failed: number
  current_code?: string
  missing_count: number
  online_movie_count: number
  last_error?: string
}

export function useSubtitleBatchState(enabled: boolean) {
  return useQuery({
    queryKey: [...libraryKeys.all, 'subtitle-batch'],
    queryFn: ({ signal }) =>
      apiGet<SubtitleBatchStatus>('/api/library/subtitles/batch', undefined, signal),
    enabled,
    refetchInterval: query => (query.state.data?.running ? 1500 : false)
  })
}

export function useStartSubtitleBatch() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ limit, mode }: { limit: number; mode: SubtitleBatchMode }) =>
      apiPost<SubtitleBatchStatus>('/api/library/subtitles/batch', { limit, mode }),
    onSuccess: status => {
      queryClient.setQueryData([...libraryKeys.all, 'subtitle-batch'], status)
    }
  })
}

export function useCancelSubtitleBatch() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => apiDelete<SubtitleBatchStatus>('/api/library/subtitles/batch'),
    onSuccess: status => {
      queryClient.setQueryData([...libraryKeys.all, 'subtitle-batch'], status)
    }
  })
}

export type RandomOptions = {
  unwatched?: boolean
  chinese?: boolean
  collection?: number
  actor?: string
  minRating?: number
  exclude?: number[]
}

export type RandomResult = {
  movie?: LibraryMovie
  pool_size: number
}

export function usePickRandomMovie() {
  return useMutation({
    mutationFn: (opts: RandomOptions) =>
      apiGet<RandomResult>('/api/library/random', {
        unwatched: opts.unwatched ? 'true' : undefined,
        chinese: opts.chinese ? 'true' : undefined,
        collection: opts.collection || undefined,
        actor: opts.actor || undefined,
        min_rating: opts.minRating || undefined,
        exclude: opts.exclude?.length ? opts.exclude.join(',') : undefined
      })
  })
}

export type InsightsOverview = {
  total_movies: number
  total_files: number
  total_bytes: number
  avg_bytes_per_movie: number
  total_duration_min: number
  watched_count: number
  unwatched_count: number
  chinese_count: number
  external_sub_count: number
  uncensored_count: number
  ltx_count: number
  four_k_count: number
  small_video_count: number
  scrape_failed_count: number
  avg_rating: number
}

export type InsightBucket = {
  label: string
  count: number
  bytes: number
}

export type InsightYear = {
  year: string
  count: number
  bytes: number
}

export type InsightRank = {
  name: string
  count: number
  bytes: number
  watched: number
}

export type InsightMovie = {
  id: number
  code: string
  title: string
  cover?: string
  poster?: string
  size_bytes: number
  file_count: number
  chinese: boolean
  uncensored: boolean
  ltx: boolean
  is_4k: boolean
}

export type LibraryInsights = {
  overview: InsightsOverview
  size_buckets: InsightBucket[]
  year_trend: InsightYear[]
  top_actors: InsightRank[]
  top_actors_by_size: InsightRank[]
  top_makers: InsightRank[]
  top_makers_by_size: InsightRank[]
  top_series: InsightRank[]
  top_tags: InsightRank[]
  largest_movies: InsightMovie[]
}

export function useLibraryInsights(enabled = true) {
  return useQuery({
    queryKey: [...libraryKeys.all, 'insights'],
    queryFn: ({ signal }) => apiGet<LibraryInsights>('/api/library/insights', undefined, signal),
    enabled,
    staleTime: 30_000
  })
}

export type UpgradeFilter = 'all' | 'small' | 'no_sub' | 'censored' | 'non_ltx'

export type UpgradeCandidate = {
  id: number
  code: string
  title: string
  javdb_id?: string
  cover?: string
  poster?: string
  rating: number
  release_date?: string
  size_bytes: number
  file_count: number
  chinese: boolean
  uncensored: boolean
  ltx: boolean
  is_4k: boolean
  reasons: string[]
  pending: boolean
}

export type UpgradeRecord = {
  id: string
  movie_id: number
  code: string
  javdb_id?: string
  title: string
  cover?: string
  poster?: string
  status: 'pending' | 'done' | 'cancelled'
  old_summary: string
  old_size_bytes: number
  new_summary?: string
  new_size_bytes?: number
  note?: string
  created_at: string
  completed_at?: string
}

export type UpgradeOverview = {
  candidates: UpgradeCandidate[]
  upgrades: UpgradeRecord[]
  pending_count: number
  done_count: number
  small_count: number
  no_sub_count: number
  censored_count: number
  non_ltx_count: number
}

export function useLibraryUpgrades(filter: UpgradeFilter, enabled = true) {
  return useQuery({
    queryKey: [...libraryKeys.all, 'upgrades', filter],
    queryFn: ({ signal }) =>
      apiGet<UpgradeOverview>('/api/library/upgrades', { filter, limit: 80 }, signal),
    enabled,
    staleTime: 0
  })
}

export function useStartMovieUpgrade() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      movieID,
      hash,
      url,
      note
    }: {
      movieID: number
      hash?: string
      url?: string
      note?: string
    }) =>
      apiPost<{ upgrade: UpgradeRecord }>(`/api/library/movies/${movieID}/upgrade`, {
        hash,
        url,
        note
      }),
    onSuccess: () => refreshQueries(queryClient, libraryKeys.all, taskKeys.all)
  })
}

export function useCancelUpgrade() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => apiDelete<{ removed: boolean }>(`/api/library/upgrades/${id}`),
    onSuccess: () => refreshQueries(queryClient, libraryKeys.all)
  })
}

export function useClearFinishedUpgrades() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => apiDelete<{ cleared: boolean }>('/api/library/upgrades'),
    onSuccess: () => refreshQueries(queryClient, libraryKeys.all)
  })
}
