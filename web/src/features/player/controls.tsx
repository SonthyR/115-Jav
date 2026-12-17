import {
  BookmarkPlusIcon,
  FastForwardIcon,
  MaximizeIcon,
  MinimizeIcon,
  PauseIcon,
  PlayIcon,
  RewindIcon,
  SkipForwardIcon,
  Volume1Icon,
  Volume2Icon,
  VolumeXIcon
} from 'lucide-react'
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import type { PlayerBookmark } from '@/stores/player-bookmarks'
import { cn } from 'cn'
import { formatTime } from './player'
import { controlButton } from './toolbar'

export type VideoState = {
  paused: boolean
  time: number
  duration: number
  // Where the buffered stretch around the current time ends.
  buffered: number
  volume: number
  muted: boolean
}

// Mirrors the parts of the video element the controls draw.
export function useVideoState(video: RefObject<HTMLVideoElement | null>, source: unknown) {
  const [state, setState] = useState<VideoState>({
    paused: true,
    time: 0,
    duration: 0,
    buffered: 0,
    volume: 1,
    muted: false
  })
  useEffect(() => {
    const element = video.current
    if (!element) return
    const update = () => {
      let buffered = 0
      for (let i = 0; i < element.buffered.length; i++) {
        if (element.buffered.start(i) <= element.currentTime + 1)
          buffered = Math.max(buffered, element.buffered.end(i))
      }
      setState({
        paused: element.paused,
        time: element.currentTime,
        duration: Number.isFinite(element.duration) ? element.duration : 0,
        buffered,
        volume: element.volume,
        muted: element.muted
      })
    }
    const events = [
      'play',
      'pause',
      'timeupdate',
      'durationchange',
      'progress',
      'volumechange',
      'seeking',
      'emptied',
      'loadedmetadata'
    ]
    for (const name of events) element.addEventListener(name, update)
    update()
    return () => {
      for (const name of events) element.removeEventListener(name, update)
    }
  }, [video, source])
  return state
}

// What the controls may do to the video, kept with the player that owns it.
export type VideoApi = {
  element: () => HTMLVideoElement | null
  togglePlay: () => void
  seekTo: (seconds: number) => void
  seekBy: (seconds: number) => void
  setVolume: (volume: number) => void
  toggleMute: () => void
  togglePictureInPicture: () => void
}

export function togglePlay(video: HTMLVideoElement | null) {
  if (!video) return
  if (video.paused) void video.play().catch(() => undefined)
  else video.pause()
}

// Floating Liquid Glass cinema dock: sleek timeline row with timestamps on both
// ends, and balanced minimalist transport + utility icons below.
export function ControlBar({
  api,
  state,
  resumeAt,
  bookmarks = [],
  fullscreen,
  onNext,
  onAddBookmark,
  onFullscreen,
  menus
}: {
  api: VideoApi
  state: VideoState
  // The saved position this file was resumed from, marked on the timeline.
  resumeAt?: number
  bookmarks?: PlayerBookmark[]
  fullscreen: boolean
  onNext?: () => void
  onAddBookmark?: () => void
  onFullscreen: () => void
  menus: ReactNode
}) {
  const [previewTime, setPreviewTime] = useState<number>()
  const shownTime = previewTime ?? state.time

  return (
    <div className="mx-auto w-[min(92vw,720px)] rounded-[20px] border border-white/18 bg-black/38 px-4 py-2.5 text-white shadow-[0_16px_48px_rgba(0,0,0,0.48)] backdrop-blur-2xl sm:px-5 sm:py-3">
      <div className="flex items-center gap-3">
        <span className="w-12 shrink-0 font-mono text-[11px] text-white/75 tabular-nums">
          {formatTime(shownTime)}
        </span>
        <Timeline
          api={api}
          state={state}
          resumeAt={resumeAt}
          bookmarks={bookmarks}
          onPreviewChange={setPreviewTime}
        />
        <span className="w-12 shrink-0 text-right font-mono text-[11px] text-white/75 tabular-nums">
          {formatTime(state.duration)}
        </span>
      </div>

      <div className="mt-1.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            className={controlButton}
            aria-label="后退 10 秒"
            title="后退 10 秒 (←)"
            onClick={() => api.seekBy(-10)}
          >
            <RewindIcon className="size-4 fill-current" />
          </Button>
          <Button
            variant="ghost"
            className={cn(controlButton, 'h-9 min-w-9 hover:scale-105')}
            aria-label={state.paused ? '播放' : '暂停'}
            title={state.paused ? '播放 (空格)' : '暂停 (空格)'}
            onClick={api.togglePlay}
          >
            {state.paused ? (
              <PlayIcon className="size-5 translate-x-0.5 fill-current" />
            ) : (
              <PauseIcon className="size-5 fill-current" />
            )}
          </Button>
          <Button
            variant="ghost"
            className={controlButton}
            aria-label="前进 10 秒"
            title="前进 10 秒 (→)"
            onClick={() => api.seekBy(10)}
          >
            <FastForwardIcon className="size-4 fill-current" />
          </Button>
          {onNext ? (
            <Button
              variant="ghost"
              className={controlButton}
              aria-label="下一部"
              title="下一部 (N)"
              onClick={onNext}
            >
              <SkipForwardIcon className="size-4 fill-current" />
            </Button>
          ) : null}
        </div>

        <div className="flex items-center gap-0.5 sm:gap-1">
          {onAddBookmark ? (
            <Button
              variant="ghost"
              className={controlButton}
              title="标记高能时刻 (B)"
              onClick={onAddBookmark}
            >
              <BookmarkPlusIcon className="size-[18px]" />
            </Button>
          ) : null}
          {menus}
          <Volume api={api} state={state} />
          <Button
            variant="ghost"
            className={controlButton}
            aria-label={fullscreen ? '退出全屏' : '全屏'}
            title={fullscreen ? '退出全屏 (F)' : '全屏 (F)'}
            onClick={onFullscreen}
          >
            {fullscreen ? (
              <MinimizeIcon className="size-[18px]" />
            ) : (
              <MaximizeIcon className="size-[18px]" />
            )}
          </Button>
        </div>
      </div>
    </div>
  )
}

// Hovering shows the time under the pointer; dragging previews the spot
// and seeks once, on release, so 115 is not asked for every step.
function Timeline({
  api,
  state,
  resumeAt,
  bookmarks,
  onPreviewChange
}: {
  api: VideoApi
  state: VideoState
  resumeAt?: number
  bookmarks: PlayerBookmark[]
  onPreviewChange?: (time?: number) => void
}) {
  const bar = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState<number>()
  const [drag, setDrag] = useState<number>()
  const duration = state.duration
  const shown = drag ?? state.time
  const percent = (value: number) => (duration ? `${(value / duration) * 100}%` : '0%')

  const at = (clientX: number) => {
    const box = bar.current?.getBoundingClientRect()
    if (!box || !duration) return 0
    return Math.min(duration, Math.max(0, ((clientX - box.left) / box.width) * duration))
  }

  return (
    <div
      ref={bar}
      role="slider"
      tabIndex={-1}
      aria-label="播放进度"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(shown)}
      aria-valuetext={formatTime(shown)}
      className="group/timeline relative flex h-5 flex-1 cursor-pointer touch-none items-center"
      onPointerMove={event => {
        if (event.pointerType === 'mouse') setHover(at(event.clientX))
        if (drag !== undefined) {
          const next = at(event.clientX)
          setDrag(next)
          onPreviewChange?.(next)
        }
      }}
      onPointerLeave={() => setHover(undefined)}
      onPointerDown={event => {
        if (!duration) return
        event.currentTarget.setPointerCapture(event.pointerId)
        const next = at(event.clientX)
        setDrag(next)
        onPreviewChange?.(next)
      }}
      onPointerUp={event => {
        if (drag === undefined) return
        const target = at(event.clientX)
        setDrag(undefined)
        onPreviewChange?.(undefined)
        api.seekTo(target)
      }}
      onPointerCancel={() => {
        setDrag(undefined)
        onPreviewChange?.(undefined)
      }}
    >
      <div
        className={cn(
          'relative h-[3px] w-full overflow-hidden rounded-full bg-white/25 transition-[height] group-hover/timeline:h-[5px]',
          drag !== undefined && 'h-[5px]'
        )}
      >
        <div
          className="absolute inset-y-0 left-0 bg-white/35"
          style={{ width: percent(state.buffered) }}
        />
        <div
          className="absolute inset-y-0 left-0 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.6)]"
          style={{ width: percent(shown) }}
        />
      </div>

      {resumeAt && duration ? (
        <span
          title={`上次看到 ${formatTime(resumeAt)}`}
          className="pointer-events-none absolute top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-amber-300/90"
          style={{ left: percent(resumeAt) }}
        />
      ) : null}

      {duration > 0
        ? bookmarks.map(bm => (
            <span
              key={bm.id}
              title={`${bm.label} (${formatTime(bm.time)})`}
              className="pointer-events-none absolute top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/75 ring-1 ring-black/40"
              style={{ left: percent(bm.time) }}
            />
          ))
        : null}

      <span
        className={cn(
          'pointer-events-none absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_10px_rgba(255,255,255,0.75)] transition-transform',
          drag === undefined && 'scale-0 group-hover/timeline:scale-100'
        )}
        style={{ left: percent(shown) }}
      />
      {drag !== undefined || hover !== undefined
        ? (() => {
            const previewAt = drag ?? hover ?? 0
            const nearBookmark =
              duration > 0
                ? bookmarks.find(
                    bm => Math.abs(bm.time - previewAt) <= Math.max(8, duration * 0.012)
                  )
                : undefined
            return (
              <span
                className="pointer-events-none absolute bottom-full mb-2.5 flex max-w-52 -translate-x-1/2 items-center gap-1.5 truncate rounded-full border border-white/15 bg-black/78 px-2.5 py-0.5 font-mono text-[11px] text-white tabular-nums backdrop-blur-md"
                style={{
                  left: `clamp(2.5rem, ${percent(previewAt)}, calc(100% - 2.5rem))`
                }}
              >
                {nearBookmark ? (
                  <span className="truncate font-sans text-amber-300">{nearBookmark.label}</span>
                ) : null}
                <span>{formatTime(previewAt)}</span>
              </span>
            )
          })()
        : null}
    </div>
  )
}

function Volume({ api, state }: { api: VideoApi; state: VideoState }) {
  const level = state.muted ? 0 : state.volume
  const Icon = level === 0 ? VolumeXIcon : level < 0.5 ? Volume1Icon : Volume2Icon
  return (
    <div className="group/volume flex items-center">
      <Button
        variant="ghost"
        className={controlButton}
        aria-label={state.muted ? '取消静音' : '静音'}
        title="静音 (M)"
        onClick={api.toggleMute}
      >
        <Icon className="size-[18px]" />
      </Button>
      {/* Phones change volume with their own buttons. */}
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={level}
        aria-label="音量"
        className="hidden h-1 w-0 cursor-pointer accent-white opacity-0 transition-all group-hover/volume:mr-1 group-hover/volume:w-18 group-hover/volume:opacity-100 focus-visible:mr-1 focus-visible:w-18 focus-visible:opacity-100 [@media(hover:hover)]:block"
        onChange={event => api.setVolume(Number(event.target.value))}
      />
    </div>
  )
}
