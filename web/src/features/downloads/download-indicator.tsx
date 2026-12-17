import { Link } from '@tanstack/react-router'
import {
  ArrowDownToLineIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  Link2Icon,
  LoaderCircleIcon,
  RefreshCwIcon,
  SendIcon,
  XIcon
} from 'lucide-react'
import { useContext, useState } from 'react'
import { toast } from 'sonner'

import { useLibraryUpgrades } from '@/api/library'
import {
  isOfflineTaskActive,
  type OfflineSubmission,
  useOfflineActivity,
  useOfflineControl
} from '@/api/offline'
import { useSubmitManualOffline } from '@/api/organize'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Progress } from '@/components/ui/progress'
import { MovieDetailDialogContext } from '@/features/movie-detail/dialog-context'
import { downloadStatus } from '@/features/tasks/download-status'
import { formatSize } from '@/lib/format'

// How many recent downloads the panel lists.
const shown = 12

// Offline downloads & active upgrades at a glance from any page, plus a quick
// magnet/ED2K push input.
export function DownloadIndicator() {
  const [open, setOpen] = useState(false)
  const [showPush, setShowPush] = useState(false)
  const [quickLink, setQuickLink] = useState('')
  const activity = useOfflineActivity()
  const upgrades = useLibraryUpgrades('all', true)
  const submitManual = useSubmitManualOffline()

  const tasks = activity.data?.tasks ?? []
  const activeDownloads = tasks.filter(isOfflineTaskActive).length
  const activeUpgrades = (upgrades.data?.upgrades ?? []).filter(r => r.status === 'pending')
  const totalActive = activeDownloads + activeUpgrades.length
  const failed = tasks.some(task => task.status === 'failed')

  function handleQuickPush(event: React.FormEvent) {
    event.preventDefault()
    const links = quickLink
      .split(/\r?\n/)
      .map(item => item.trim())
      .filter(Boolean)
    if (links.length === 0) return
    submitManual.mutate(links, {
      onSuccess: res => {
        const okCount = res.results.filter(item => item.ok).length
        const failCount = res.results.length - okCount
        if (okCount > 0) {
          toast.success(
            failCount > 0
              ? `已提交 ${okCount} 条链接，${failCount} 条失败`
              : `已提交 ${okCount} 条离线链接`
          )
          setQuickLink('')
          setShowPush(false)
        } else {
          toast.error(res.results[0]?.error || '提交离线失败')
        }
      }
    })
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative shrink-0 rounded-full"
          title="离线与洗版"
        >
          <ArrowDownToLineIcon className="size-[18px]" strokeWidth={1.5} />
          {totalActive > 0 ? (
            <span className="absolute -top-0.5 -right-0.5 flex min-w-4 items-center justify-center rounded-full bg-gold px-1 text-[11px] leading-4 font-semibold text-background">
              {totalActive}
            </span>
          ) : failed ? (
            <span className="absolute top-1 right-1 size-2 rounded-full bg-destructive" />
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(25rem,calc(100vw-1.5rem))] p-0">
        <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
          <div className="flex items-center gap-2">
            <p className="font-medium">离线与洗版</p>
            {activeUpgrades.length > 0 ? (
              <Badge variant="outline" className="border-amber-500/40 text-amber-500">
                洗版 {activeUpgrades.length}
              </Badge>
            ) : null}
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              variant={showPush ? 'secondary' : 'ghost'}
              onClick={() => setShowPush(prev => !prev)}
            >
              <Link2Icon className="size-3.5" />
              粘贴推链
            </Button>
            <Link
              to="/organize"
              onClick={() => setOpen(false)}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              整理记录
            </Link>
          </div>
        </div>

        {showPush ? (
          <form
            onSubmit={handleQuickPush}
            className="flex items-center gap-2 border-b bg-muted/30 px-3 py-2.5"
          >
            <Input
              value={quickLink}
              onChange={event => setQuickLink(event.target.value)}
              placeholder="粘贴 magnet:? 或 ed2k:// 链接…"
              className="h-8 text-xs"
              autoFocus
            />
            <Button
              type="submit"
              size="sm"
              className="h-8 shrink-0"
              disabled={!quickLink.trim() || submitManual.isPending}
            >
              {submitManual.isPending ? (
                <LoaderCircleIcon className="size-3.5 animate-spin" />
              ) : (
                <SendIcon className="size-3.5" />
              )}
              推送
            </Button>
          </form>
        ) : null}

        {activeUpgrades.length > 0 ? (
          <div className="border-b bg-amber-500/5 px-4 py-2.5">
            <div className="mb-1.5 flex items-center justify-between text-xs text-amber-500">
              <span className="flex items-center gap-1.5 font-medium">
                <RefreshCwIcon className="size-3.5 animate-spin" />
                正在全自动洗版 ({activeUpgrades.length})
              </span>
              <Link
                to="/library"
                onClick={() => setOpen(false)}
                className="text-muted-foreground hover:text-foreground"
              >
                去片库查看
              </Link>
            </div>
            <ul className="space-y-1.5">
              {activeUpgrades.slice(0, 4).map(item => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-2 text-xs text-muted-foreground"
                >
                  <Link
                    to="/movie/$id"
                    params={{ id: String(item.movie_id) }}
                    onClick={() => setOpen(false)}
                    className="truncate font-medium text-foreground hover:underline"
                  >
                    {item.code}
                  </Link>
                  <span className="shrink-0">
                    旧版 {formatSize(item.old_size_bytes)} · 等新版入库
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {tasks.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">
            {activity.isPending ? '读取中…' : '还没有离线下载，去「发现」挑一部或点上方粘贴推链'}
          </p>
        ) : (
          <ul className="max-h-[55vh] divide-y overflow-y-auto">
            {tasks.slice(0, shown).map(task => (
              <DownloadRow key={task.task_id} task={task} onNavigate={() => setOpen(false)} />
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  )
}

function DownloadRow({ task, onNavigate }: { task: OfflineSubmission; onNavigate: () => void }) {
  const openMovie = useContext(MovieDetailDialogContext)
  const cancel = useOfflineControl('cancel')
  const [confirmCancel, setConfirmCancel] = useState(false)
  const active = isOfflineTaskActive(task)
  const body = (
    <>
      <div className="flex items-center gap-2">
        <StateIcon task={task} />
        <span className="font-medium">{task.code}</span>
        <span className="ml-auto text-xs text-muted-foreground">{stateLabel(task)}</span>
      </div>
      {task.phase === 'downloading' ? (
        <Progress value={task.progress} variant="info" className="mt-2 h-1.5" />
      ) : null}
      {task.error && !active ? (
        <p className="mt-1 line-clamp-2 text-xs text-destructive">{task.error}</p>
      ) : null}
    </>
  )
  const rowClass =
    'block min-w-0 flex-1 px-4 py-3 text-left text-sm transition-colors hover:bg-muted/60'
  return (
    <li className="flex items-stretch">
      {task.library_id ? (
        <Link
          to="/movie/$id"
          params={{ id: String(task.library_id) }}
          onClick={onNavigate}
          className={rowClass}
        >
          {body}
        </Link>
      ) : (
        <div
          role="button"
          tabIndex={0}
          className={rowClass}
          onClick={event => {
            onNavigate()
            openMovie?.({ id: task.javdb_id }, event.currentTarget)
          }}
          onKeyDown={event => {
            if (event.key === 'Enter') {
              onNavigate()
              openMovie?.({ id: task.javdb_id }, event.currentTarget)
            }
          }}
        >
          {body}
        </div>
      )}
      {active && task.can_cancel ? (
        confirmCancel ? (
          <div className="my-auto mr-2 flex shrink-0 items-center gap-1">
            <Button
              variant="destructive"
              size="xs"
              disabled={cancel.isPending}
              onClick={() => {
                cancel.mutate(task.task_id)
                setConfirmCancel(false)
              }}
            >
              确认
            </Button>
            <Button variant="ghost" size="xs" onClick={() => setConfirmCancel(false)}>
              算了
            </Button>
          </div>
        ) : (
          <Button
            variant="ghost"
            size="icon"
            className="my-auto mr-2 shrink-0 rounded-full"
            title="取消下载"
            disabled={cancel.isPending}
            onClick={() => setConfirmCancel(true)}
          >
            <XIcon />
          </Button>
        )
      ) : null}
    </li>
  )
}

function StateIcon({ task }: { task: OfflineSubmission }) {
  if (task.status === 'failed' || task.status === 'cancelled')
    return <CircleAlertIcon className="size-4 text-destructive" />
  if (isOfflineTaskActive(task))
    return <LoaderCircleIcon className="size-4 animate-spin text-sky-500" />
  return <CircleCheckIcon className="size-4 text-success" />
}

function stateLabel(task: OfflineSubmission) {
  if (task.status === 'cancelled') return '已取消'
  if (task.status === 'failed') return '失败'
  if (task.processing || task.phase === 'processing') return '整理入库中'
  if (task.phase === 'downloading') return `${downloadStatus(task)} ${Math.round(task.progress)}%`
  if (task.phase === 'in_library') return '已入库'
  return '已下载'
}
