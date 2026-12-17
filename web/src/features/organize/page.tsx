import { Link } from '@tanstack/react-router'
import {
  CloudDownloadIcon,
  LinkIcon,
  LoaderCircleIcon,
  PlayIcon,
  RotateCcwIcon,
  SettingsIcon,
  SkipForwardIcon,
  Trash2Icon,
  XIcon
} from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { describeApiError } from '@/api/client'
import {
  type FailedItem,
  type OrganizeEntry,
  useDeleteFailedItem,
  useFailedItems,
  useOrganizeConfig,
  useOrganizeLog,
  useRetryOrganize,
  useRunOrganize,
  useSubmitManualOffline
} from '@/api/organize'
import {
  isOfflineTaskActive,
  type OfflineSubmission,
  useClearOfflineBlacklist,
  useOfflineActivity,
  useOfflineBlacklist,
  useOfflineControl,
  useRemoveOfflineBlacklist
} from '@/api/offline'
import { AppPage } from '@/components/app-page'
import { EmptyState } from '@/components/empty-state'
import { InlineError } from '@/components/error-state'
import { PageHeader } from '@/components/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { downloadStatus } from '@/features/tasks/download-status'
import { cn } from 'cn'
import { OrganizeLogList, statusLabels } from './log-list'

type LogFilter = 'all' | OrganizeEntry['status']

export function OrganizePage() {
  const config = useOrganizeConfig()
  const failed = useFailedItems()
  const offline = useOfflineActivity()
  const blacklist = useOfflineBlacklist()
  const run = useRunOrganize()
  const [manualOpen, setManualOpen] = useState(false)
  const enabled = config.data?.rules?.some(rule => rule.enabled) ?? false
  const hasFailedFolder = config.data?.rules?.some(rule => rule.failed.id) ?? false
  const activeOfflineCount = (offline.data?.tasks ?? []).filter(isOfflineTaskActive).length

  return (
    <AppPage contentClassName="gap-5">
      <PageHeader
        title="下载与整理"
        description="统一查看 115 离线任务、失败目录、手动提交离线、整理日志与磁力黑名单。"
      >
        <Button type="button" variant="outline" size="sm" onClick={() => setManualOpen(true)}>
          <LinkIcon className="size-3.5" />
          提交链接离线
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!enabled || run.isPending}
          onClick={() =>
            run.mutate(undefined, {
              onSuccess: () => toast.success('已开始整理，大约半分钟后在日志里看到结果'),
              onError: error => toast.error(describeApiError(error))
            })
          }
        >
          {run.isPending ? (
            <LoaderCircleIcon className="size-3.5 animate-spin" />
          ) : (
            <PlayIcon className="size-3.5" />
          )}
          立即整理
        </Button>
        <Button asChild variant="outline" size="sm">
          <Link to="/settings" search={{ tab: 'organize' }}>
            <SettingsIcon className="size-3.5" />
            整理设置
          </Link>
        </Button>
      </PageHeader>

      <ManualOfflineDialog open={manualOpen} onOpenChange={setManualOpen} />

      {config.isSuccess && !enabled ? (
        <InlineError className="rounded-lg border border-border px-4 py-3">
          还没有启用整理，先在整理设置里选择整理前目录并打开自动整理。
        </InlineError>
      ) : null}

      <Tabs defaultValue="offline" className="gap-0">
        <div className="border-b border-border">
          <TabsList variant="line" className="h-11">
            <TabsTrigger value="offline">
              离线任务
              {activeOfflineCount > 0 ? (
                <span className="rounded-full bg-gold/15 px-1.5 py-0.5 font-mono text-[10px] leading-none text-gold tabular-nums">
                  {activeOfflineCount}
                </span>
              ) : null}
            </TabsTrigger>
            <TabsTrigger value="failed">
              失败的片子
              {failed.data?.length ? (
                <span className="rounded-full bg-warning/15 px-1.5 py-0.5 font-mono text-[10px] leading-none text-warning tabular-nums">
                  {failed.data.length}
                </span>
              ) : null}
            </TabsTrigger>
            <TabsTrigger value="log">整理日志</TabsTrigger>
            <TabsTrigger value="blacklist">
              磁力黑名单
              {blacklist.data?.length ? (
                <span className="font-mono text-[10px] tabular-nums">{blacklist.data.length}</span>
              ) : null}
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="offline" className="pt-5">
          <OfflineTasksPanel />
        </TabsContent>
        <TabsContent value="failed" className="pt-5">
          {!hasFailedFolder && config.isSuccess ? (
            <EmptyState
              className="min-h-64 py-12"
              title="没有设置失败目录，整理失败的片子会留在整理前目录里"
              actions={
                <Button asChild variant="outline" size="sm">
                  <Link to="/settings" search={{ tab: 'organize' }}>
                    <SettingsIcon className="size-3.5" />
                    前往配置失败目录
                  </Link>
                </Button>
              }
            />
          ) : failed.isPending ? (
            <p className="py-8 text-xs text-muted-foreground">正在读取失败目录…</p>
          ) : failed.isError ? (
            <InlineError className="py-6" onRetry={() => void failed.refetch()}>
              {describeApiError(failed.error)}
            </InlineError>
          ) : failed.data.length === 0 ? (
            <EmptyState className="min-h-64 py-12" title="失败目录是空的" />
          ) : (
            <ul className="border-t border-border">
              {failed.data.map(item => (
                <FailedRow key={`${item.folder}/${item.name}`} item={item} />
              ))}
            </ul>
          )}
        </TabsContent>
        <TabsContent value="log" className="pt-5">
          <LogPanel />
        </TabsContent>
        <TabsContent value="blacklist" className="pt-5">
          <BlacklistPanel />
        </TabsContent>
      </Tabs>
    </AppPage>
  )
}

type OfflineFilter = 'all' | 'active' | 'failed' | 'done'

function OfflineTasksPanel() {
  const [filter, setFilter] = useState<OfflineFilter>('all')
  const offline = useOfflineActivity()
  const cancel = useOfflineControl('cancel')
  const next = useOfflineControl('next')

  const allTasks = offline.data?.tasks ?? []
  const filtered = allTasks.filter(task => {
    if (filter === 'active') return isOfflineTaskActive(task)
    if (filter === 'failed') return task.status === 'failed'
    if (filter === 'done') return !isOfflineTaskActive(task) && task.status !== 'failed'
    return true
  })

  if (offline.isPending) {
    return <p className="py-8 text-xs text-muted-foreground">正在读取 115 离线任务…</p>
  }
  if (offline.isError) {
    return (
      <InlineError className="py-6" onRetry={() => void offline.refetch()}>
        {describeApiError(offline.error)}
      </InlineError>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ['all', `全部 (${allTasks.length})`],
              ['active', `进行中 (${allTasks.filter(isOfflineTaskActive).length})`],
              ['failed', `失败 (${allTasks.filter(t => t.status === 'failed').length})`],
              [
                'done',
                `已完成 (${allTasks.filter(t => !isOfflineTaskActive(t) && t.status !== 'failed').length})`
              ]
            ] as const
          ).map(([key, label]) => (
            <Button
              key={key}
              type="button"
              size="sm"
              variant={filter === key ? 'default' : 'outline'}
              className="h-7 px-2.5 text-xs"
              onClick={() => setFilter(key)}
            >
              {label}
            </Button>
          ))}
        </div>
        <span className="font-mono text-[11px] text-muted-foreground">
          支持自动换源并写入磁力黑名单
        </span>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          className="min-h-56 py-10"
          title={filter === 'active' ? '当前没有进行中的 115 离线任务' : '暂无离线任务记录'}
        />
      ) : (
        <div className="divide-y divide-border rounded-xl border border-border bg-card/45">
          {filtered.slice(0, 60).map((task: OfflineSubmission, idx) => {
            const active = isOfflineTaskActive(task)
            const failed = task.status === 'failed'
            const statusText =
              downloadStatus(task) || (failed ? '失败' : active ? '下载中' : '已完成')
            return (
              <div
                key={`${task.task_id}-${idx}`}
                className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <CloudDownloadIcon
                      className={cn(
                        'size-3.5 shrink-0',
                        active ? 'text-gold' : failed ? 'text-destructive' : 'text-emerald-500'
                      )}
                    />
                    {task.library_id ? (
                      <Link
                        to="/movie/$id"
                        params={{ id: String(task.library_id) }}
                        className="font-mono text-xs font-semibold hover:text-gold"
                      >
                        {task.code}
                      </Link>
                    ) : (
                      <span className="font-mono text-xs font-semibold">{task.code}</span>
                    )}
                    <Badge
                      variant={failed ? 'destructive' : active ? 'outline' : 'success'}
                      className="text-[10px]"
                    >
                      {statusText}
                    </Badge>
                    {(task.attempt_count ?? 0) > 1 ? (
                      <span className="font-mono text-[11px] text-muted-foreground">
                        第 {task.attempt_count} 条磁力
                      </span>
                    ) : null}
                  </div>
                  {active && task.phase === 'downloading' ? (
                    <div className="flex max-w-sm items-center gap-2">
                      <Progress value={task.progress ?? 0} className="h-1.5" />
                      <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                        {task.progress ?? 0}%
                      </span>
                    </div>
                  ) : null}
                  {task.error ? (
                    <p className="text-[11px] break-all text-muted-foreground">{task.error}</p>
                  ) : task.switch_reason ? (
                    <p className="text-[11px] text-muted-foreground">{task.switch_reason}</p>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {task.can_switch ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2.5 text-xs"
                      disabled={next.isPending}
                      onClick={() => next.mutate(task.task_id)}
                    >
                      <SkipForwardIcon className="size-3.5" />
                      换源
                    </Button>
                  ) : null}
                  {active && task.can_cancel ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2.5 text-xs text-muted-foreground hover:text-destructive"
                      disabled={cancel.isPending}
                      onClick={() => cancel.mutate(task.task_id)}
                    >
                      <XIcon className="size-3.5" />
                      取消
                    </Button>
                  ) : null}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export function ManualOfflineDialog({
  open,
  onOpenChange
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [text, setText] = useState('')
  const submit = useSubmitManualOffline()

  const lines = text
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
  const magnetCount = lines.filter(line => line.toLowerCase().startsWith('magnet:')).length
  const ed2kCount = lines.filter(line => line.toLowerCase().startsWith('ed2k://')).length

  function handleSubmit() {
    if (lines.length === 0 || submit.isPending) return
    submit.mutate(lines, {
      onSuccess: data => {
        const results = data.results ?? []
        const okCount = results.filter(r => r.ok).length
        const failCount = results.length - okCount
        if (okCount > 0 && failCount === 0) {
          toast.success(`已提交 ${okCount} 条离线任务到 115`, {
            description: '下载完成后将自动进入整理入库流程'
          })
          setText('')
          onOpenChange(false)
        } else if (okCount > 0) {
          const failedLines = results.filter(r => !r.ok).map(r => r.url)
          setText(failedLines.join('\n'))
          toast.warning(`成功 ${okCount} 条，失败 ${failCount} 条`, {
            description: results.find(r => !r.ok)?.error
          })
        } else {
          toast.error('未能提交离线任务', {
            description: results[0]?.error ?? '请检查链接格式是否正确'
          })
        }
      },
      onError: error => toast.error(describeApiError(error))
    })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={next => {
        if (!submit.isPending) onOpenChange(next)
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>手动提交磁力 / ED2K 离线</DialogTitle>
          <DialogDescription>
            每行粘贴一条 magnet:? 或 ed2k:// 链接（单次最多 50 条），将直接离线到 115
            整理前目录并在完成后自动整理入库。
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <textarea
            value={text}
            onChange={event => setText(event.target.value)}
            disabled={submit.isPending}
            rows={7}
            placeholder={'magnet:?xt=urn:btih:...\ned2k://|file|...|/'}
            className="w-full rounded-lg border border-input bg-transparent px-3 py-2.5 font-mono text-xs leading-5 outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
          />
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>
              {lines.length > 0
                ? `已输入 ${lines.length} 行（磁力 ${magnetCount} · ED2K ${ed2kCount}）`
                : '支持多行批量粘贴'}
            </span>
            {text ? (
              <button type="button" className="hover:text-foreground" onClick={() => setText('')}>
                清空
              </button>
            ) : null}
          </div>
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={submit.isPending}
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
          <Button
            type="button"
            disabled={lines.length === 0 || submit.isPending}
            onClick={handleSubmit}
          >
            {submit.isPending ? <LoaderCircleIcon className="animate-spin" /> : null}
            提交 {lines.length > 0 ? `${lines.length} 条` : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function FailedRow({ item }: { item: FailedItem }) {
  const [code, setCode] = useState(item.code ?? '')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const retry = useRetryOrganize()
  const remove = useDeleteFailedItem()
  const busy = retry.isPending || remove.isPending

  function submit() {
    retry.mutate(
      { name: item.name, code },
      {
        onSuccess: entry => {
          if (entry.status === 'done') toast.success(`已整理到 ${entry.target ?? ''}`)
          else if (entry.status === 'dry_run')
            toast.info(`演练模式：会整理到 ${entry.target ?? ''}`)
          else toast.error(entry.detail ?? '整理失败')
        },
        onError: error => toast.error(describeApiError(error))
      }
    )
  }

  function handleDelete() {
    remove.mutate(item.name, {
      onSuccess: () => {
        setConfirmDelete(false)
        toast.success(`已将「${item.name}」移入 115 回收站`)
      },
      onError: error => toast.error(describeApiError(error))
    })
  }

  return (
    <li className="grid gap-3 border-b border-border py-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-start">
      <div className="min-w-0">
        <p className="text-[12px] font-medium break-all">{item.name}</p>
        <p className="mt-1 font-mono text-[10px] leading-5 break-all text-muted-foreground">
          {item.reason ?? '没有找到失败原因'} · {item.folder}
        </p>
      </div>
      <form
        className="flex flex-col gap-2 sm:flex-row md:justify-end"
        onSubmit={event => {
          event.preventDefault()
          submit()
        }}
      >
        <Input
          value={code}
          placeholder="番号，如 SSIS-123"
          className="h-10 w-full font-mono text-xs md:h-8 md:w-44"
          disabled={busy}
          onChange={event => setCode(event.target.value)}
        />
        <Button
          type="submit"
          variant="outline"
          className="h-10 md:h-8"
          disabled={!code.trim() || busy}
        >
          {retry.isPending ? (
            <LoaderCircleIcon className="size-4 animate-spin" />
          ) : (
            <RotateCcwIcon className="size-4" />
          )}
          重新整理
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-10 text-destructive hover:bg-destructive/10 hover:text-destructive md:h-8"
          disabled={busy}
          title="移入 115 回收站"
          onClick={() => setConfirmDelete(true)}
        >
          {remove.isPending ? (
            <LoaderCircleIcon className="size-4 animate-spin" />
          ) : (
            <Trash2Icon className="size-4" />
          )}
          删除
        </Button>
      </form>

      <Dialog
        open={confirmDelete}
        onOpenChange={open => {
          if (!remove.isPending) setConfirmDelete(open)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>移入 115 回收站</DialogTitle>
            <DialogDescription className="break-all">
              确定将失败目录中的「{item.name}」移入 115 回收站吗？可在 115 客户端回收站中找回。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={remove.isPending}
              onClick={() => setConfirmDelete(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={remove.isPending}
              onClick={handleDelete}
            >
              {remove.isPending ? '删除中…' : '确认移入回收站'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </li>
  )
}

function LogPanel() {
  const log = useOrganizeLog(true)
  const [filter, setFilter] = useState<LogFilter>('all')
  const entries = log.data?.filter(entry => filter === 'all' || entry.status === filter) ?? []

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
          筛选
          <Select value={filter} onValueChange={value => setFilter(value as LogFilter)}>
            <SelectTrigger className="h-10 w-32 font-mono text-xs md:h-8">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部</SelectItem>
              {Object.entries(statusLabels).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
        {log.isSuccess ? (
          <span className="font-mono text-[10px] text-muted-foreground/70 tabular-nums">
            {entries.length} 条记录
          </span>
        ) : null}
      </div>
      {log.isPending ? (
        <p className="py-8 text-xs text-muted-foreground">正在读取…</p>
      ) : log.isError ? (
        <InlineError className="py-6" onRetry={() => void log.refetch()}>
          整理日志读取失败。
        </InlineError>
      ) : entries.length === 0 ? (
        <EmptyState className="min-h-64 py-12" title="没有符合条件的整理记录" />
      ) : (
        <OrganizeLogList entries={entries} />
      )}
    </div>
  )
}

function BlacklistPanel() {
  const blacklist = useOfflineBlacklist()
  const remove = useRemoveOfflineBlacklist()
  const clear = useClearOfflineBlacklist()
  const items = blacklist.data ?? []

  if (blacklist.isPending) {
    return <p className="py-8 text-xs text-muted-foreground">正在读取磁力黑名单…</p>
  }
  if (blacklist.isError) {
    return (
      <InlineError className="py-6" onRetry={() => void blacklist.refetch()}>
        {describeApiError(blacklist.error)}
      </InlineError>
    )
  }
  if (items.length === 0) {
    return (
      <EmptyState
        className="min-h-64 py-12"
        title="磁力黑名单是空的（离线失败或卡死换源的磁力会自动记录并跳过）"
      />
    )
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>共 {items.length} 条失败/死链磁力，后续智能离线与自动换源将自动跳过。</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={clear.isPending}
          onClick={() =>
            clear.mutate(undefined, {
              onSuccess: () => toast.success('已清空磁力黑名单'),
              onError: err => toast.error(describeApiError(err))
            })
          }
        >
          <Trash2Icon className="size-3.5" />
          清空黑名单
        </Button>
      </div>
      <ul className="divide-y divide-border border-y border-border">
        {items.map(item => (
          <li key={item.hash} className="flex items-center justify-between gap-3 py-2.5 text-xs">
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                {item.code ? <span className="font-mono font-semibold">{item.code}</span> : null}
                <span className="truncate font-mono text-[11px] text-muted-foreground">
                  {item.hash}
                </span>
              </div>
              <div className="text-[11px] text-muted-foreground">
                {item.reason || '离线失败'} · {new Date(item.created_at).toLocaleString()}
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(item.hash, {
                  onSuccess: () => toast.success('已移出黑名单'),
                  onError: err => toast.error(describeApiError(err))
                })
              }
            >
              移出
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}
