import { Link } from '@tanstack/react-router'
import {
  CalendarIcon,
  ClockIcon,
  DicesIcon,
  ExternalLinkIcon,
  LoaderCircleIcon,
  PlayIcon,
  StarIcon
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

import { useLite } from '@/api/auth'
import { describeApiError } from '@/api/client'
import { useCollections } from '@/api/collections'
import { type LibraryMovie, useLibraryFacets, usePickRandomMovie } from '@/api/library'
import { MovieCover } from '@/components/movie/movie-cover'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { CollectionButton } from '@/features/collections/collection-button'

export function RandomPickerDialog({
  open,
  onOpenChange
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const lite = useLite()
  const collections = useCollections()
  const facets = useLibraryFacets()
  const picker = usePickRandomMovie()

  const [unwatched, setUnwatched] = useState(true)
  const [chinese, setChinese] = useState(false)
  const [collection, setCollection] = useState('all')
  const [actor, setActor] = useState('all')
  const [minRating, setMinRating] = useState('0')
  const [movie, setMovie] = useState<LibraryMovie | null>(null)
  const [poolSize, setPoolSize] = useState<number | null>(null)
  const seenRef = useRef<number[]>([])

  const topActors = (facets.data?.actors ?? []).slice(0, 60)

  function roll(resetSeen = false) {
    if (resetSeen) seenRef.current = []
    picker.mutate(
      {
        unwatched,
        chinese,
        collection: collection === 'all' ? undefined : Number(collection),
        actor: actor === 'all' ? undefined : actor,
        minRating: Number(minRating) || undefined,
        exclude: seenRef.current
      },
      {
        onSuccess: res => {
          setPoolSize(res.pool_size)
          if (res.movie) {
            setMovie(res.movie)
            seenRef.current = [...seenRef.current.slice(-40), res.movie.id]
          } else if (seenRef.current.length > 0 && !resetSeen) {
            seenRef.current = []
            roll(true)
          } else {
            setMovie(null)
          }
        },
        onError: err => toast.error(describeApiError(err))
      }
    )
  }

  useEffect(() => {
    if (open) {
      roll(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, unwatched, chinese, collection, actor, minRating])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(94vw,780px)] gap-5 p-5 sm:max-w-3xl">
        <DialogHeader>
          <div className="flex items-center justify-between gap-3 pr-8">
            <div className="space-y-1">
              <DialogTitle className="flex items-center gap-2">
                <DicesIcon className="size-4 text-gold" />
                今天看什么
              </DialogTitle>
              <DialogDescription>
                按条件从片库随机抽取一部影片，不满意随时换一部。
              </DialogDescription>
            </div>
            {poolSize !== null ? (
              <span className="shrink-0 rounded-full border border-border bg-muted/40 px-2.5 py-1 font-mono text-[11px] text-muted-foreground tabular-nums">
                候选池 {poolSize} 部
              </span>
            ) : null}
          </div>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-border bg-muted/25 px-3.5 py-2.5 text-xs">
          <label className="flex cursor-pointer items-center gap-2 pr-1">
            <Switch checked={unwatched} onCheckedChange={setUnwatched} />
            <span>仅未看</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2 pr-1">
            <Switch checked={chinese} onCheckedChange={setChinese} />
            <span>仅中字</span>
          </label>
          <Select value={minRating} onValueChange={setMinRating}>
            <SelectTrigger className="h-8 w-28 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="0">评分不限</SelectItem>
              <SelectItem value="3.5">3.5 分以上</SelectItem>
              <SelectItem value="4.0">4.0 分以上</SelectItem>
              <SelectItem value="4.3">4.3 分以上</SelectItem>
              <SelectItem value="4.5">4.5 分以上</SelectItem>
            </SelectContent>
          </Select>
          {topActors.length > 0 ? (
            <Select value={actor} onValueChange={setActor}>
              <SelectTrigger className="h-8 w-36 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部演员</SelectItem>
                {topActors.map(item => (
                  <SelectItem key={item.name} value={item.name}>
                    {item.name} ({item.count})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          {collections.data?.length ? (
            <Select value={collection} onValueChange={setCollection}>
              <SelectTrigger className="h-8 w-32 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部收藏夹</SelectItem>
                {collections.data.map(item => (
                  <SelectItem key={item.id} value={String(item.id)}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
        </div>

        <div className="min-h-[240px]">
          {picker.isPending && !movie ? (
            <div className="flex h-[240px] items-center justify-center text-xs text-muted-foreground">
              <LoaderCircleIcon className="mr-2 size-4 animate-spin" />
              正在为你抽选…
            </div>
          ) : !movie ? (
            <div className="flex h-[240px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border text-xs text-muted-foreground">
              <p>当前筛选条件下没有可抽取的影片</p>
              <p>试试放宽评分、取消「仅中字」或切换演员/收藏夹</p>
            </div>
          ) : (
            <div className="grid gap-4 rounded-xl border border-border bg-card/55 p-3.5 sm:grid-cols-[1.25fr_1fr] sm:items-stretch">
              <div className="relative aspect-video overflow-hidden rounded-lg bg-muted/40">
                {movie.cover || movie.poster ? (
                  <MovieCover
                    source={movie.cover ?? movie.poster ?? ''}
                    width={720}
                    alt={movie.title || movie.code}
                  />
                ) : null}
                <div className="pointer-events-none absolute top-2 left-2 flex flex-wrap gap-1.5">
                  <Badge variant="frosted" className="bg-black/45 font-mono text-[11px] text-white">
                    {movie.code}
                  </Badge>
                  {movie.chinese ? <Badge variant="success">中字</Badge> : null}
                </div>
              </div>

              <div className="flex min-w-0 flex-col justify-between gap-3">
                <div className="space-y-2.5">
                  <h3 className="line-clamp-3 font-serif text-base leading-6 font-semibold">
                    {movie.title || movie.code}
                  </h3>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-muted-foreground tabular-nums">
                    {movie.rating > 0 ? (
                      <span className="inline-flex items-center gap-1 text-gold">
                        <StarIcon className="size-3.5 fill-current" />
                        {movie.rating.toFixed(2)}
                      </span>
                    ) : null}
                    {movie.duration > 0 ? (
                      <span className="inline-flex items-center gap-1">
                        <ClockIcon className="size-3.5" />
                        {movie.duration} 分钟
                      </span>
                    ) : null}
                    {movie.release_date ? (
                      <span className="inline-flex items-center gap-1">
                        <CalendarIcon className="size-3.5" />
                        {movie.release_date.slice(0, 10)}
                      </span>
                    ) : null}
                  </div>
                  {movie.actors.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {movie.actors.slice(0, 5).map(item => (
                        <Badge key={item.name} variant="outline" className="text-[11px]">
                          {item.name}
                        </Badge>
                      ))}
                    </div>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2">
                  {!lite ? (
                    <Button
                      asChild
                      size="sm"
                      className="flex-1"
                      onClick={() => onOpenChange(false)}
                    >
                      <Link to="/play/$id" params={{ id: String(movie.id) }}>
                        <PlayIcon className="size-3.5 fill-current" />
                        立即播放
                      </Link>
                    </Button>
                  ) : null}
                  <Button asChild size="sm" variant="outline" onClick={() => onOpenChange(false)}>
                    <Link to="/movie/$id" params={{ id: String(movie.id) }}>
                      <ExternalLinkIcon className="size-3.5" />
                      详情
                    </Link>
                  </Button>
                  <CollectionButton movieId={movie.id} look="icon" />
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
          <span className="text-[11px] text-muted-foreground">
            已自动记住本轮看过的候选，不会连续抽重
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={picker.isPending}
            onClick={() => roll()}
          >
            {picker.isPending ? (
              <LoaderCircleIcon className="size-3.5 animate-spin" />
            ) : (
              <DicesIcon className="size-3.5" />
            )}
            换一部
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
