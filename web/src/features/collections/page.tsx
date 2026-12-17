import { Link } from '@tanstack/react-router'
import { ArrowUpRightIcon, FolderHeartIcon, PlusIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { describeApiError } from '@/api/client'
import { useCollections, useCreateCollection } from '@/api/collections'
import { AppPage } from '@/components/app-page'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { MovieCover } from '@/components/movie/movie-cover'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export function CollectionsPage() {
  const collections = useCollections()
  const create = useCreateCollection()
  const [name, setName] = useState('')

  const submit = () => {
    if (!name.trim()) return
    create.mutate(name, {
      onSuccess: () => {
        setName('')
        toast.success('已新建收藏夹')
      },
      onError: error => toast.error(describeApiError(error))
    })
  }

  return (
    <AppPage>
      <PageHeader
        title="收藏夹"
        description={
          collections.data
            ? `共 ${collections.data.length} 个片单，进入后可按顺序一键连播`
            : '自己整理的片单，也可以按顺序连着播'
        }
      >
        <form
          className="flex w-full items-center gap-2 sm:w-auto"
          onSubmit={event => {
            event.preventDefault()
            submit()
          }}
        >
          <Input
            value={name}
            maxLength={100}
            placeholder="新收藏夹名称…"
            className="h-9 w-48 text-xs sm:w-56"
            onChange={event => setName(event.target.value)}
          />
          <Button type="submit" size="sm" disabled={!name.trim() || create.isPending}>
            <PlusIcon className="size-3.5" />
            新建
          </Button>
        </form>
      </PageHeader>

      {collections.isError ? (
        <ErrorState
          message="收藏夹加载失败"
          onRetry={() => void collections.refetch()}
          retrying={collections.isFetching}
        />
      ) : collections.data?.length === 0 ? (
        <EmptyState className="py-12" title="还没有收藏夹，在影片详情里点「收藏」也能新建" />
      ) : (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {collections.data?.map(item => (
            <Link
              key={item.id}
              to="/collections/$id"
              params={{ id: String(item.id) }}
              className="group relative block rounded-xl outline-ring"
            >
              <div className="pointer-events-none mx-3 -mb-1.5 h-2.5 rounded-t-xl border border-b-0 border-border/70 bg-card/60 transition-transform duration-200 group-hover:-translate-y-0.5" />
              <div className="relative aspect-16/10 overflow-hidden rounded-xl border border-border bg-muted shadow-xs transition-all duration-200 group-hover:border-foreground/25 group-hover:shadow-[0_14px_32px_rgba(0,0,0,0.3)]">
                {item.cover ? (
                  <div className="absolute inset-0 transition-transform duration-300 group-hover:scale-[1.03]">
                    <MovieCover source={item.cover} width={720} />
                  </div>
                ) : (
                  <div className="flex size-full items-center justify-center bg-linear-to-br from-muted to-card">
                    <FolderHeartIcon
                      className="size-10 text-muted-foreground/60"
                      strokeWidth={1.4}
                    />
                  </div>
                )}
                <div className="pointer-events-none absolute inset-0 bg-linear-to-t from-black/85 via-black/25 to-transparent" />
                <span className="absolute top-2.5 right-2.5 rounded-full border border-white/18 bg-black/45 px-2.5 py-0.5 font-mono text-[11px] text-white/95 tabular-nums backdrop-blur-md">
                  {item.count} 部
                </span>
                <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 p-3.5 text-white">
                  <div className="min-w-0">
                    <h3 className="truncate font-serif text-base font-semibold tracking-wide">
                      {item.name}
                    </h3>
                    <p className="mt-0.5 font-mono text-[11px] text-white/65">点击查看并顺序连播</p>
                  </div>
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white backdrop-blur-md transition-all group-hover:bg-white group-hover:text-black">
                    <ArrowUpRightIcon className="size-4" />
                  </span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </AppPage>
  )
}
