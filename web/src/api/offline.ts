import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { apiDelete, apiGet, apiPost } from '@/api/client'
import { movieStateKeys } from '@/api/movie-states'
import { refreshQueries } from '@/api/query-refresh'
import { panKeys, type PanAccountStatus } from '@/api/pan'
import type { LibrarySource } from '@/api/tasks'
import { useTaskConnection } from '@/features/tasks/task-events'
import { sameSource } from '@/lib/source'

export function isOfflineTaskActive(task: OfflineSubmission) {
  return task.phase === 'downloading' || task.processing
}

export type OfflineSubmission = {
  task_id: number
  code: string
  javdb_id: string
  library_id?: number
  account_id: string
  directory_id: string
  scan_task_id?: number
  hash: string
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled'
  phase: 'available' | 'downloading' | 'processing' | 'in_library' | 'downloaded'
  processing: boolean
  progress: number
  error?: string
  download_state?:
    | 'queued'
    | 'stalled'
    | 'exhausted'
    | 'switching'
    | 'submitting'
    | 'cancelling'
    | 'waiting'
  attempt_count?: number
  switch_reason?: string
  can_cancel?: boolean
  can_switch?: boolean
  retry_at?: string
}

export type OfflineActivity = { source?: LibrarySource; tasks: OfflineSubmission[] }

export const offlineKeys = {
  all: ['offline'] as const,
  activity: ['offline', 'activity'] as const,
  blacklist: ['offline', 'blacklist'] as const
}

export type BlacklistedMagnet = {
  hash: string
  code?: string
  reason?: string
  created_at: string
}

export function useOfflineBlacklist() {
  return useQuery({
    queryKey: offlineKeys.blacklist,
    queryFn: ({ signal }) =>
      apiGet<BlacklistedMagnet[]>('/api/offline/blacklist', undefined, signal),
    staleTime: 10_000
  })
}

export function useRemoveOfflineBlacklist() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (hash: string) =>
      apiDelete<{ removed: boolean }>(`/api/offline/blacklist/${encodeURIComponent(hash)}`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: offlineKeys.blacklist })
  })
}

export function useClearOfflineBlacklist() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => apiDelete<{ cleared: boolean }>('/api/offline/blacklist'),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: offlineKeys.blacklist })
  })
}

const activityOptions = queryOptions({
  queryKey: offlineKeys.activity,
  queryFn: ({ signal }) => apiGet<OfflineActivity>('/api/offline/tasks', undefined, signal),
  staleTime: Infinity,
  refetchOnMount: 'always'
})

// Progress arrives with the task event stream; polling covers an outage.
export function useOfflineActivity() {
  const live = useTaskConnection().status === 'connected'
  return useQuery({
    ...activityOptions,
    refetchInterval: query =>
      !live && query.state.data?.tasks.some(isOfflineTaskActive) ? 5000 : false
  })
}

export function useOfflineTasks(movieID: string, accountID: string, directoryID: string) {
  return useQuery({
    ...activityOptions,
    enabled: accountID !== '' && directoryID !== '',
    select: activity =>
      activity.source?.account_id === accountID && activity.source.directory.id === directoryID
        ? activity.tasks.filter(task => task.javdb_id === movieID)
        : []
  })
}

export function useAddOffline(movieID: string) {
  const queryClient = useQueryClient()
  return useMutation({
    // Without a hash the server picks a magnet by the subscription preferences.
    mutationFn: (hash?: string) =>
      apiPost<OfflineSubmission>(`/api/discover/movies/${encodeURIComponent(movieID)}/offline`, {
        hash
      }),
    onMutate: () => queryClient.getQueryData<OfflineActivity>(offlineKeys.activity),
    onSuccess: (submission, _hash, previous) => {
      const account = queryClient.getQueryData<PanAccountStatus>(panKeys.account)
      if (
        account &&
        (!account.connected ||
          account.account?.id !== submission.account_id ||
          account.directory?.id !== submission.directory_id)
      ) {
        void refreshQueries(queryClient, offlineKeys.all)
        return
      }
      const state = queryClient.getQueryState(offlineKeys.activity)
      // A read or SSE-triggered refresh may already contain a newer task state.
      if ((state?.fetchStatus ?? 'idle') === 'idle' && state?.data === previous) {
        queryClient.setQueryData<OfflineActivity>(offlineKeys.activity, activity =>
          activity && sameSource(activity.source, submission)
            ? {
                ...activity,
                tasks: [
                  submission,
                  ...activity.tasks.filter(
                    task => task.task_id !== submission.task_id && task.hash !== submission.hash
                  )
                ]
              }
            : activity
        )
      }
      void refreshQueries(queryClient, movieStateKeys.all, offlineKeys.all)
    }
  })
}

export function useOfflineControl(action: 'cancel' | 'next') {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (taskID: number) =>
      apiPost<OfflineSubmission>(`/api/offline/tasks/${taskID}/${action}`),
    onMutate: () => queryClient.getQueryData<OfflineActivity>(offlineKeys.activity),
    onSuccess: (submission, _taskID, previous) => {
      const state = queryClient.getQueryState(offlineKeys.activity)
      if ((state?.fetchStatus ?? 'idle') === 'idle' && state?.data === previous) {
        queryClient.setQueryData<OfflineActivity>(offlineKeys.activity, activity =>
          activity && sameSource(activity.source, submission)
            ? {
                ...activity,
                tasks: activity.tasks.map(task =>
                  task.task_id === submission.task_id ? submission : task
                )
              }
            : activity
        )
      }
      void refreshQueries(queryClient, movieStateKeys.all)
    },
    onSettled: () => refreshQueries(queryClient, offlineKeys.all),
    meta: { errorTitle: action === 'cancel' ? '取消下载失败' : '切换磁力失败' }
  })
}
