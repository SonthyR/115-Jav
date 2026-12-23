import { Link } from '@tanstack/react-router'
import { TvIcon } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'

import { useLite } from '@/api/auth'
import { useRecordMovieView } from '@/api/browse-history'
import { useDiscoverMagnets, useDiscoverMovie, useResolveDiscoverMovie } from '@/api/discover'
import { useLibraryMovie } from '@/api/library'
import { ErrorState, InlineError } from '@/components/error-state'
import { Button } from '@/components/ui/button'
import type { MovieDetailTarget } from './dialog-context'
import { MovieHero } from './hero'
import { MovieMagnets } from './magnets'
import { MoviePreviews } from './previews'
import { MovieRecommendations } from './recommendations'
import { MovieDetailSkeleton } from './skeleton'

const MoviePlayer = lazy(() =>
  import('@/features/player/player').then(module => ({ default: module.MoviePlayer }))
)

export function MovieDetailContent({ movie }: { movie: MovieDetailTarget }) {
  if ('libraryId' in movie)
    return <LibraryMovieDetail movieId={movie.libraryId} play={movie.play} />
  return 'id' in movie ? (
    <IdentifiedMovieDetail movieId={movie.id} />
  ) : (
    <MovieDetailByCode code={movie.code} />
  )
}

function LibraryMovieDetail({ movieId, play = false }: { movieId: number; play?: boolean }) {
  const detail = useLibraryMovie(movieId)
  const lite = useLite()
  const [playing, setPlaying] = useState(play && !lite)
  if (detail.isPending) return <MovieDetailSkeleton />
  if (!detail.data) {
    return (
      <ErrorState
        message="媒体库详情加载失败"
        onRetry={() => void detail.refetch()}
        retrying={detail.isFetching}
      />
    )
  }
  return (
    <div className="space-y-10">
      {detail.isRefetchError ? (
        <InlineError onRetry={() => void detail.refetch()} retrying={detail.isFetching}>
          刷新失败，请重试。
        </InlineError>
      ) : null}
      {/* The watch side plays full screen and keeps progress and versions. */}
      <div className="-mb-6 flex flex-wrap gap-2">
        <Button asChild size="sm" variant="ghost" className="ml-auto rounded-full">
          <Link to="/movie/$id" params={{ id: String(movieId) }}>
            <TvIcon data-icon="inline-start" />
            打开影片页
          </Link>
        </Button>
      </div>
      <MovieHero
        movie={detail.data}
        libraryStatus={detail.data.scrape_status}
        onPlay={lite ? undefined : () => setPlaying(true)}
        player={
          playing ? (
            <Suspense fallback={<div className="aspect-video rounded-lg bg-black" />}>
              <MoviePlayer movieId={movieId} />
            </Suspense>
          ) : undefined
        }
      />
      <MoviePreviews images={detail.data.preview_images} />
      {detail.data.id ? (
        <LibraryCatalogueExtras movieId={detail.data.id} libraryMovieId={movieId} />
      ) : null}
    </div>
  )
}

// Catalogue extras remain available for linked films, but cannot block or
// replace the saved library metadata when JavDB is unavailable.
function LibraryCatalogueExtras({
  movieId,
  libraryMovieId
}: {
  movieId: string
  libraryMovieId: number
}) {
  const detail = useDiscoverMovie(movieId)
  const magnets = useDiscoverMagnets(movieId)
  useRecordMovieView(movieId)
  return (
    <>
      <MovieMagnets
        movieID={movieId}
        code={detail.data?.code}
        libraryMovieId={libraryMovieId}
        query={magnets}
        showSubscription={false}
      />
      {detail.data ? (
        <>
          <MovieRecommendations title="TA（们）还出演过" movies={detail.data.actor_movies} />
          <MovieRecommendations title="你可能也喜欢" movies={detail.data.related_movies} />
        </>
      ) : null}
    </>
  )
}

function MovieDetailByCode({ code }: { code: string }) {
  const identity = useResolveDiscoverMovie(code)
  if (identity.isPending) return <MovieDetailSkeleton />
  if (!identity.data) {
    return (
      <ErrorState
        message={`未能从 JavDB 确认 ${code} 的影片详情`}
        onRetry={() => void identity.refetch()}
        retrying={identity.isFetching}
      />
    )
  }
  return <IdentifiedMovieDetail key={identity.data.id} movieId={identity.data.id} />
}

function IdentifiedMovieDetail({ movieId }: { movieId: string }) {
  const detail = useDiscoverMovie(movieId)
  const magnets = useDiscoverMagnets(movieId)
  useRecordMovieView(movieId)

  if (detail.isPending) return <MovieDetailSkeleton />
  if (!detail.data) {
    return (
      <ErrorState
        message="影片详情加载失败"
        onRetry={() => void detail.refetch()}
        retrying={detail.isFetching}
      />
    )
  }

  return (
    <div className="space-y-10">
      {detail.isRefetchError ? (
        <InlineError onRetry={() => void detail.refetch()} retrying={detail.isFetching}>
          刷新失败，请重试。
        </InlineError>
      ) : null}
      <MovieHero movie={detail.data} />
      <MoviePreviews images={detail.data.preview_images} />
      <MovieMagnets
        movieID={movieId}
        code={detail.data.code}
        query={magnets}
        showSubscription={false}
      />
      <MovieRecommendations title="TA（们）还出演过" movies={detail.data.actor_movies} />
      <MovieRecommendations title="你可能也喜欢" movies={detail.data.related_movies} />
    </div>
  )
}
