import { Ellipsis, PencilIcon, RefreshCwIcon, Trash2Icon } from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'
import { toast } from 'sonner'

import { describeApiError } from '@/api/client'
import { useDeleteLibraryMovie, useRescrapeLibraryMovie, type LibraryMovie } from '@/api/library'
import { InlineError } from '@/components/error-state'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { notifyTaskError, useNotifyScanTask } from '@/features/tasks/task-toast'

export function LibraryMovieActions({
  movie,
  disabled = false,
  trigger: triggerButton,
  onSubmitted,
  onDeleted
}: {
  movie: Pick<LibraryMovie, 'id' | 'code'> & Partial<LibraryMovie>
  disabled?: boolean
  // Replaces the default icon button, as on the watch side's movie page.
  trigger?: ReactNode
  onSubmitted?: () => void
  onDeleted?: () => void
}) {
  const [correcting, setCorrecting] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteCloud, setDeleteCloud] = useState(false)
  const [code, setCode] = useState(movie.code)
  const trigger = useRef<HTMLButtonElement>(null)
  const scrape = useRescrapeLibraryMovie(movie.id)
  const remove = useDeleteLibraryMovie()
  const notifyTask = useNotifyScanTask()
  const notifyScan: typeof notifyTask = task => {
    onSubmitted?.()
    notifyTask(task)
  }
  const busy = disabled || scrape.isPending || remove.isPending

  return (
    <>
      <Dialog
        open={correcting}
        onOpenChange={open => {
          if (!scrape.isPending) setCorrecting(open)
        }}
      >
        <DropdownMenu>
          <DropdownMenuTrigger ref={trigger} asChild disabled={busy}>
            {triggerButton ?? (
              <Button type="button" variant="ghost" size="icon-sm">
                <Ellipsis />
              </Button>
            )}
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            onCloseAutoFocus={event => {
              if (correcting || deleting) event.preventDefault()
            }}
          >
            <DropdownMenuItem
              disabled={busy}
              onSelect={() =>
                scrape.mutate(undefined, {
                  onSuccess: notifyScan,
                  onError: error =>
                    notifyTaskError(
                      `movie:${movie.id}:submit-error`,
                      '无法创建刮削任务',
                      describeApiError(error)
                    )
                })
              }
            >
              <RefreshCwIcon />
              重新刮削
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={busy}
              onSelect={() => {
                scrape.reset()
                setCode(movie.code)
                setCorrecting(true)
              }}
            >
              <PencilIcon />
              纠正番号
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              disabled={busy}
              onSelect={() => {
                remove.reset()
                setDeleteCloud(false)
                setDeleting(true)
              }}
            >
              <Trash2Icon />
              删除影片
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <DialogContent
          onCloseAutoFocus={event => {
            event.preventDefault()
            trigger.current?.focus()
          }}
        >
          <DialogHeader>
            <DialogTitle>纠正番号</DialogTitle>
            <DialogDescription>
              当前番号：{movie.code}。保存后会重新刮削，并在后续同步与重建时沿用纠正结果。
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-6"
            onSubmit={event => {
              event.preventDefault()
              if (busy || !code.trim() || code.trim() === movie.code) return
              scrape.mutate(code.trim(), {
                onSuccess: task => {
                  setCorrecting(false)
                  notifyScan(task)
                }
              })
            }}
          >
            <Input
              value={code}
              onChange={event => setCode(event.target.value)}
              maxLength={120}
              disabled={scrape.isPending}
              autoFocus
            />
            {scrape.error ? <InlineError>{describeApiError(scrape.error)}</InlineError> : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={scrape.isPending}
                onClick={() => setCorrecting(false)}
              >
                取消
              </Button>
              <Button type="submit" disabled={busy || !code.trim() || code.trim() === movie.code}>
                {scrape.isPending ? '提交中…' : '保存并重新刮削'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={deleting}
        onOpenChange={open => {
          if (!remove.isPending) setDeleting(open)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>删除影片 {movie.code}</DialogTitle>
            <DialogDescription>
              会从媒体库移除该影片索引并清理本地导出的 STRM、NFO 与字幕文件。
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3.5 py-3">
            <div className="space-y-0.5">
              <p className="text-sm font-medium">同步删除 115 网盘视频</p>
              <p className="text-xs text-muted-foreground">
                开启后将影片对应的 115 视频文件移入 115 回收站，避免下次同步时重新入库
              </p>
            </div>
            <Switch
              checked={deleteCloud}
              disabled={remove.isPending}
              onCheckedChange={setDeleteCloud}
            />
          </div>
          {remove.error ? <InlineError>{describeApiError(remove.error)}</InlineError> : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={remove.isPending}
              onClick={() => setDeleting(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(
                  { id: movie.id, deleteCloud },
                  {
                    onSuccess: () => {
                      setDeleting(false)
                      toast.success(`已删除 ${movie.code}`, {
                        description: deleteCloud
                          ? '已清理本地索引并移入 115 回收站'
                          : '已清理本地索引与 STRM 文件'
                      })
                      onDeleted?.()
                    }
                  }
                )
              }
            >
              {remove.isPending ? '删除中…' : '确认删除'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
