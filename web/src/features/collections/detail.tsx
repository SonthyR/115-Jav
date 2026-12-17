import { useNavigate } from '@tanstack/react-router'
import { LoaderCircleIcon, PencilIcon, PlayIcon, Trash2Icon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { useLite } from '@/api/auth'
import { apiGet, describeApiError } from '@/api/client'
import { useCollections, useDeleteCollection, useRenameCollection } from '@/api/collections'
import type { LibraryFilter, LibraryMovie } from '@/api/library'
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
import type { LibrarySearch } from '@/features/library/search'
import { usePlaylist } from '@/features/player/playlist'
import { WatchBrowse } from '@/features/watch/browse'

export function CollectionDetail({ id, search }: { id: number; search: LibrarySearch }) {
  const navigate = useNavigate()
  const lite = useLite()
  const collections = useCollections()
  const rename = useRenameCollection()
  const remove = useDeleteCollection()
  const startPlaylist = usePlaylist(state => state.start)
  const collection = collections.data?.find(item => item.id === id)
  const { page, ...filter } = search

  const [renameOpen, setRenameOpen] = useState(false)
  const [draftName, setDraftName] = useState('')
  const [deleteOpen, setDeleteOpen] = useState(false)

  const playAll = async () => {
    try {
      // The whole collection plays in the order shown, one movie after another.
      const result = await apiGet<{ movies: LibraryMovie[] }>('/api/library/movies', {
        collection: id,
        sort: filter.sort,
        limit: 100
      })
      const ids = result.movies.map(movie => movie.id)
      if (ids.length === 0) return
      startPlaylist(ids)
      void navigate({ to: '/play/$id', params: { id: String(ids[0]) }, search: { list: true } })
    } catch (error) {
      toast.error(describeApiError(error))
    }
  }

  function submitRename() {
    const trimmed = draftName.trim()
    if (!trimmed || rename.isPending) return
    rename.mutate(
      { id, name: trimmed },
      {
        onSuccess: () => {
          setRenameOpen(false)
          toast.success('已重命名收藏夹')
        },
        onError: error => toast.error(describeApiError(error))
      }
    )
  }

  function submitDelete() {
    if (remove.isPending) return
    remove.mutate(id, {
      onSuccess: () => {
        setDeleteOpen(false)
        toast.success('已删除收藏夹')
        void navigate({ to: '/collections' })
      },
      onError: error => toast.error(describeApiError(error))
    })
  }

  return (
    <>
      <WatchBrowse
        pages={page ?? 1}
        filter={{ ...filter, collection: id }}
        title={collection?.name ?? '收藏夹'}
        description={collection ? `${collection.count} 部影片` : '收藏夹'}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {lite ? null : (
              <Button size="sm" disabled={!collection?.count} onClick={() => void playAll()}>
                <PlayIcon className="size-3.5 fill-current" />
                顺序播放
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setDraftName(collection?.name ?? '')
                setRenameOpen(true)
              }}
            >
              <PencilIcon className="size-3.5" />
              重命名
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={() => setDeleteOpen(true)}
            >
              <Trash2Icon className="size-3.5" />
              删除
            </Button>
          </div>
        }
        onPagesChange={next =>
          void navigate({
            to: '/collections/$id',
            params: { id: String(id) },
            search: { ...search, page: next },
            replace: true,
            resetScroll: false
          })
        }
        onFilterChange={(next: LibraryFilter) => {
          const { collection: _, ...rest } = next
          void navigate({
            to: '/collections/$id',
            params: { id: String(id) },
            search: rest,
            replace: true,
            resetScroll: false
          })
        }}
      />

      <Dialog
        open={renameOpen}
        onOpenChange={open => {
          if (!rename.isPending) setRenameOpen(open)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>重命名收藏夹</DialogTitle>
            <DialogDescription>修改当前片单的显示名称。</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={event => {
              event.preventDefault()
              submitRename()
            }}
          >
            <Input
              autoFocus
              value={draftName}
              maxLength={100}
              placeholder="输入新名称"
              disabled={rename.isPending}
              onChange={event => setDraftName(event.target.value)}
            />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={rename.isPending}
                onClick={() => setRenameOpen(false)}
              >
                取消
              </Button>
              <Button type="submit" disabled={!draftName.trim() || rename.isPending}>
                {rename.isPending ? <LoaderCircleIcon className="animate-spin" /> : null}
                保存
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={deleteOpen}
        onOpenChange={open => {
          if (!remove.isPending) setDeleteOpen(open)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>删除收藏夹</DialogTitle>
            <DialogDescription>
              确定删除收藏夹「{collection?.name ?? ''}」吗？片库里的影片和 115 文件不会被删除。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={remove.isPending}
              onClick={() => setDeleteOpen(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={remove.isPending}
              onClick={submitDelete}
            >
              {remove.isPending ? <LoaderCircleIcon className="animate-spin" /> : null}
              确认删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
