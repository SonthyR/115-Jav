import { useQueryClient } from '@tanstack/react-query'
import Hls from 'hls.js'
import { LoaderCircleIcon, PlayIcon, RotateCcwIcon, TriangleAlertIcon } from 'lucide-react'
import { cn } from 'cn'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

import {
  markPlayed,
  fetchTranscodes,
  playbackKeys,
  saveProgress,
  saveProgressOnExit,
  streamURL,
  subtitleURL,
  usePlayInfo,
  type PlayInfo,
  type TranscodeSource
} from '@/api/playback'
import { describeApiError } from '@/api/client'
import { ErrorState } from '@/components/error-state'
import { Button } from '@/components/ui/button'
import { usePlaybackRate } from '@/stores/playback-rate'
import { usePlayerBookmarks } from '@/stores/player-bookmarks'
import { usePlayerVolume } from '@/stores/player-volume'
import { useSubtitleStyle } from '@/stores/subtitle-style'
import { ControlBar, togglePlay, useVideoState, type VideoApi } from './controls'
import { PlayerSurface } from './gestures'
import { PlayerBookmarksMenu, PlayerMoreMenu, PlayerToolbar, type PlayerTrack } from './toolbar'

// Progress is saved this often while playing, and on pause and exit.
const saveInterval = 10_000
// Positions this close to either end are not worth resuming.
const resumeMargin = 10
// 115 sometimes refuses a freshly added file's link for a moment, so a
// source that fails before loading anything is asked for once more first.
const retryDelay = 3000
const seekStep = 10

type PlayerOptions = {
  // page fills the screen with an overlay; inline sits in a detail.
  variant?: 'inline' | 'page'
  title?: string
  startFile?: string
  // Ignore the saved position and start from the beginning.
  restart?: boolean
  topLeft?: ReactNode
  onBack?: () => void
  // Runs when the last video ends, as when a collection plays in order.
  onFinished?: () => void
  // Skips to the next movie of a collection playing in order.
  onNext?: () => void
}

export function MoviePlayer({ movieId, ...options }: { movieId: number } & PlayerOptions) {
  const info = usePlayInfo(movieId)
  if (info.isPending) {
    return (
      <div
        className={cn(
          'dark relative flex items-center justify-center bg-[#08080a] text-foreground',
          options.variant === 'page' ? 'h-dvh' : 'aspect-video rounded-lg'
        )}
      >
        {options.variant === 'page' && options.topLeft ? (
          <div className="absolute top-4 left-4 z-10">{options.topLeft}</div>
        ) : null}
        <LoaderCircleIcon className="size-8 animate-spin text-white/70" />
      </div>
    )
  }
  const failure = !info.data
    ? describeApiError(info.error)
    : info.data.files.length === 0
      ? '这部影片没有可播放的 115 视频'
      : undefined
  if (failure || !info.data) {
    const state = (
      <ErrorState
        message={failure ?? ''}
        onRetry={info.data ? undefined : () => void info.refetch()}
        retrying={info.isFetching}
      />
    )
    if (options.variant !== 'page') return state
    return (
      <div className="dark relative flex h-dvh flex-col bg-[#08080a] text-foreground">
        <div className="absolute top-4 left-4 z-20">{options.topLeft}</div>
        <div className="flex flex-1 items-center justify-center px-5 pt-20 pb-8">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-white/[0.035] px-6 py-8">
            {state}
          </div>
        </div>
      </div>
    )
  }
  return <Player movieId={movieId} info={info.data} {...options} />
}

type Mode = 'direct' | TranscodeSource

function Player({
  movieId,
  info,
  variant = 'inline',
  title,
  startFile,
  restart = false,
  topLeft,
  onBack,
  onFinished,
  onNext
}: { movieId: number; info: PlayInfo } & PlayerOptions) {
  const queryClient = useQueryClient()
  const videoRef = useRef<HTMLVideoElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const resumed = info.files.findIndex(item => item.file_id === info.progress?.file_id)
  const requested = info.files.findIndex(item => item.file_id === startFile)
  const [fileIndex, setFileIndex] = useState(requested >= 0 ? requested : Math.max(resumed, 0))
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  const [idle, setIdle] = useState(false)
  const idleTimer = useRef(0)
  const [mode, setMode] = useState<Mode>('direct')
  const [transcodes, setTranscodes] = useState<TranscodeSource[]>()
  const [failure, setFailure] = useState<string>()
  // Bumped to ask the relay for a fresh link to the same source.
  const [attempt, setAttempt] = useState(0)
  const [buffering, setBuffering] = useState(true)
  const [notice, setNotice] = useState<string>()
  const loaded = useRef(false)
  const retried = useRef(false)
  const rate = usePlaybackRate()
  const [tracks, setTracks] = useState<PlayerTrack[]>(() =>
    info.subtitles.map(item => ({
      key: `saved:${item.id}`,
      label: item.name,
      src: subtitleURL(movieId, item.id),
      language: item.language
    }))
  )
  // Subtitles start off; the subtitle menu turns one on.
  const [activeTrack, setActiveTrack] = useState<string>()
  const [subtitleShift, setSubtitleShift] = useState(0)
  const [bossHidden, setBossHidden] = useState(false)
  const [nextPartCountdown, setNextPartCountdown] = useState<number | null>(null)
  const allBookmarks = usePlayerBookmarks(s => s.byMovie)
  const addBookmark = usePlayerBookmarks(s => s.add)
  const removeBookmark = usePlayerBookmarks(s => s.remove)
  const movieBookmarks = allBookmarks[String(movieId)] ?? []
  // MoviePlayer renders the player only for movies with videos.
  const file = info.files[fileIndex] ?? info.files[0]!
  // Where the next loaded source starts: the saved position, or the current
  // time when only the quality changes.
  const startAt = useRef(
    !restart && resumed >= 0 && (requested < 0 || requested === resumed)
      ? (info.progress?.position ?? 0)
      : 0
  )
  const lastSaved = useRef(0)

  const loadTranscodes = useCallback(async () => {
    if (transcodes) return transcodes
    const sources = (await fetchTranscodes(file.file_id)).toSorted((a, b) => b.height - a.height)
    setTranscodes(sources)
    return sources
  }, [file.file_id, transcodes])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    setFailure(undefined)
    setBuffering(true)
    loaded.current = false
    let hls: Hls | undefined
    const source =
      mode === 'direct' ? streamURL(file.file_id) + (attempt ? `?retry=${attempt}` : '') : mode.url
    if (mode !== 'direct' && Hls.isSupported()) {
      hls = new Hls()
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (data.fatal) setFailure('115 转码流播放失败，请稍后重试或换一个画质')
      })
      hls.loadSource(source)
      hls.attachMedia(video)
    } else {
      video.src = source
    }
    void video.play().catch(() => undefined)
    return () => {
      hls?.destroy()
      video.removeAttribute('src')
      video.load()
    }
  }, [file.file_id, mode, attempt])

  // A new source starts at the default rate, so the chosen one is put back.
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    video.defaultPlaybackRate = rate.rate
    video.playbackRate = rate.rate
  }, [rate.rate, file.file_id, mode, attempt])

  const position = useCallback(() => {
    const video = videoRef.current
    if (!video || !Number.isFinite(video.duration) || video.currentTime < 1) return
    return { file_id: file.file_id, position: video.currentTime, duration: video.duration }
  }, [file.file_id])

  const save = useCallback(() => {
    const progress = position()
    if (!progress) return
    lastSaved.current = Date.now()
    void saveProgress(movieId, progress).catch(() => undefined)
  }, [movieId, position])

  useEffect(() => {
    const exit = () => {
      const progress = position()
      if (progress) saveProgressOnExit(movieId, progress)
    }
    window.addEventListener('pagehide', exit)
    return () => {
      window.removeEventListener('pagehide', exit)
      exit()
      void queryClient.invalidateQueries({ queryKey: playbackKeys.continue })
    }
  }, [movieId, position, queryClient])

  const fallBack = async () => {
    setNotice('浏览器无法直接播放原画，正在切换 115 转码…')
    try {
      const [best] = await loadTranscodes()
      if (!best) throw new Error('115 没有返回转码版本')
      startAt.current = videoRef.current?.currentTime || startAt.current
      setMode(best)
      toast.info('浏览器无法直接解码原画，已切换到 115 转码')
    } catch (error) {
      setFailure(
        `浏览器无法播放这个格式，115 也没有转码版本（${describeApiError(error)}），请用 Emby 播放`
      )
    } finally {
      setNotice(undefined)
    }
  }

  const retry = () => {
    retried.current = false
    startAt.current = videoRef.current?.currentTime || startAt.current
    setMode('direct')
    setAttempt(value => value + 1)
  }

  const seekBy = (seconds: number) => {
    const video = videoRef.current
    if (!video || !Number.isFinite(video.duration)) return
    video.currentTime = Math.min(video.duration, Math.max(0, video.currentTime + seconds))
  }

  const style = useSubtitleStyle()

  // Native cue rendering keeps subtitles visible in fullscreen; the offset
  // and time-sync shift are applied cleanly against each cue's original times.
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const apply = () => {
      for (const track of Array.from(video.textTracks)) {
        const key = trackKeys.get(track)
        track.mode = key && key === activeTrack ? 'showing' : 'disabled'
        for (const cue of Array.from(track.cues ?? [])) {
          if (cue instanceof VTTCue) {
            cue.snapToLines = false
            cue.line = 100 - style.offset
            let origin = cueOrigins.get(cue)
            if (!origin) {
              origin = { start: cue.startTime, end: cue.endTime }
              cueOrigins.set(cue, origin)
            }
            const nextStart = Math.max(0, origin.start + subtitleShift)
            const nextEnd = Math.max(nextStart + 0.1, origin.end + subtitleShift)
            if (cue.startTime !== nextStart) cue.startTime = nextStart
            if (cue.endTime !== nextEnd) cue.endTime = nextEnd
          }
        }
      }
    }
    apply()
    const elements = Array.from(video.querySelectorAll('track'))
    for (const element of elements) element.addEventListener('load', apply)
    return () => {
      for (const element of elements) element.removeEventListener('load', apply)
    }
  }, [activeTrack, tracks, style.offset, subtitleShift])

  // The controls hide while playing without pointer movement, unless a menu
  // is open or the pointer rests on them.
  const wake = () => {
    setIdle(false)
    window.clearTimeout(idleTimer.current)
    idleTimer.current = window.setTimeout(() => {
      if (videoRef.current?.paused) return
      if (containerRef.current?.querySelector('[data-slot=popover-content]')) return wake()
      if (containerRef.current?.querySelector('[data-controls]:hover')) return wake()
      setIdle(true)
    }, 3000)
  }
  useEffect(() => () => window.clearTimeout(idleTimer.current), [])

  const selectFile = useCallback(
    (index: number) => {
      setNextPartCountdown(null)
      save()
      retried.current = false
      startAt.current = 0
      setTranscodes(undefined)
      setMode('direct')
      setFileIndex(index)
    },
    [save]
  )

  useEffect(() => {
    if (nextPartCountdown === null) return
    const timer = window.setTimeout(() => {
      if (nextPartCountdown <= 1) {
        if (fileIndex + 1 < info.files.length) selectFile(fileIndex + 1)
        else setNextPartCountdown(null)
      } else {
        setNextPartCountdown(nextPartCountdown - 1)
      }
    }, 1000)
    return () => window.clearTimeout(timer)
  }, [nextPartCountdown, fileIndex, info.files.length, selectFile])

  const [flash, setFlash] = useState<{ text: string; key: number }>()
  const flashTimer = useRef(0)
  const announce = (text: string) => {
    setFlash({ text, key: Date.now() })
    window.clearTimeout(flashTimer.current)
    flashTimer.current = window.setTimeout(() => setFlash(undefined), 800)
  }
  useEffect(() => () => window.clearTimeout(flashTimer.current), [])

  const [fullscreen, setFullscreen] = useState(false)
  useEffect(() => {
    const update = () => setFullscreen(document.fullscreenElement === containerRef.current)
    document.addEventListener('fullscreenchange', update)
    return () => document.removeEventListener('fullscreenchange', update)
  }, [])

  const enterFullscreen = async () => {
    const element = containerRef.current
    const video = videoRef.current as
      | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
      | null
    if (element?.requestFullscreen) {
      await element.requestFullscreen()
      // Phones turn sideways for a wide video where the browser allows it.
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (orientation: string) => Promise<void>
      }
      if (
        matchMedia('(pointer: coarse)').matches &&
        (video?.videoWidth ?? 1) >= (video?.videoHeight ?? 0)
      )
        await orientation.lock?.('landscape').catch(() => undefined)
    }
    // iOS Safari only fullscreens the video element itself.
    else video?.webkitEnterFullscreen?.()
  }
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void enterFullscreen().catch(() => undefined)
  }

  // Turning a phone sideways while a movie plays fills the screen.
  useEffect(() => {
    if (variant !== 'page' || !matchMedia('(pointer: coarse)').matches) return
    const query = matchMedia('(orientation: landscape)')
    const onChange = () => {
      if (query.matches && !document.fullscreenElement && !videoRef.current?.paused)
        void enterFullscreen().catch(() => undefined)
    }
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  })

  useEffect(() => {
    if (variant !== 'page') return
    const onKey = (event: KeyboardEvent) => {
      const video = videoRef.current
      const target = event.target as HTMLElement
      if (!video || target.closest('input, textarea, [role=dialog], [data-slot=popover-content]'))
        return
      const volume = (delta: number) => {
        video.muted = false
        video.volume = Math.min(1, Math.max(0, Math.round((video.volume + delta) * 20) / 20))
        announce(`音量 ${Math.round(video.volume * 100)}%`)
      }
      const skip = (seconds: number) => {
        seekBy(seconds)
        announce(seconds > 0 ? `前进 ${seconds} 秒` : `后退 ${-seconds} 秒`)
      }
      const speed = (direction: 1 | -1) => {
        rate.step(direction)
        announce(`${usePlaybackRate.getState().rate}×`)
      }
      const dropBookmark = () => {
        if (!Number.isFinite(video.duration) || video.duration <= 0) return
        const t = video.currentTime
        addBookmark(movieId, t, `高能时刻 #${movieBookmarks.length + 1}`)
        announce(`已标记 ${formatTime(t)}`)
      }
      const shiftSub = (delta: number) => {
        setSubtitleShift(cur => {
          const next = Math.round((cur + delta) * 10) / 10
          announce(`字幕偏移 ${next > 0 ? `+${next.toFixed(1)}s` : `${next.toFixed(1)}s`}`)
          return next
        })
      }
      if (event.key === 'Escape' && bossHidden) {
        event.preventDefault()
        setBossHidden(false)
        return
      }
      if (event.shiftKey && event.key.toLowerCase() === 'b' && !event.ctrlKey && !event.metaKey) {
        event.preventDefault()
        video.pause()
        video.muted = true
        setBossHidden(v => !v)
        return
      }
      const actions: Record<string, () => void> = {
        ' ': () => togglePlay(video),
        k: () => togglePlay(video),
        ArrowLeft: () => skip(-seekStep),
        ArrowRight: () => skip(seekStep),
        j: () => skip(-seekStep),
        l: () => skip(seekStep),
        ArrowUp: () => volume(0.05),
        ArrowDown: () => volume(-0.05),
        '<': () => speed(-1),
        '>': () => speed(1),
        '[': () => shiftSub(-0.5),
        ']': () => shiftSub(0.5),
        b: dropBookmark,
        n: () => onNext?.(),
        f: toggleFullscreen,
        m: () => {
          video.muted = !video.muted
          announce(video.muted ? '静音' : `音量 ${Math.round(video.volume * 100)}%`)
        }
      }
      const action = actions[event.key.length === 1 ? event.key.toLowerCase() : event.key]
      if (!action || event.ctrlKey || event.metaKey || event.altKey) return
      if (event.key === 'n' && !onNext) return
      event.preventDefault()
      action()
      wake()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const state = useVideoState(videoRef, `${file.file_id}:${attempt}`)
  const volume = usePlayerVolume()
  // Each new source starts at the remembered volume.
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    video.volume = usePlayerVolume.getState().volume
    video.muted = usePlayerVolume.getState().muted
  }, [file.file_id, mode, attempt])
  useEffect(() => {
    if (state.volume !== volume.volume || state.muted !== volume.muted)
      volume.set(state.volume, state.muted)
  }, [state.volume, state.muted, volume])

  const api: VideoApi = {
    element: () => videoRef.current,
    togglePlay: () => togglePlay(videoRef.current),
    seekTo: seconds => {
      if (videoRef.current) videoRef.current.currentTime = seconds
    },
    seekBy,
    setVolume: level => {
      const video = videoRef.current
      if (!video) return
      video.volume = level
      video.muted = level === 0
    },
    toggleMute: () => {
      const video = videoRef.current
      if (!video) return
      video.muted = !video.muted
      if (!video.muted && video.volume === 0) video.volume = 0.5
    },
    togglePictureInPicture: () => {
      const video = videoRef.current
      if (!video) return
      if (document.pictureInPictureElement) void document.exitPictureInPicture()
      else void video.requestPictureInPicture().catch(() => undefined)
    }
  }

  const page = variant === 'page'
  const shown = !idle || state.paused || failure !== undefined
  const resumeAt =
    info.progress?.file_id === file.file_id && info.progress.position > resumeMargin
      ? info.progress.position
      : undefined
  return (
    <div
      ref={element => {
        containerRef.current = element
        setContainer(element)
      }}
      className={cn(
        'dark group/player relative overflow-hidden bg-black',
        page ? 'h-dvh w-full' : 'aspect-video rounded-lg',
        !shown && 'cursor-none'
      )}
      onPointerMove={event => {
        if (event.pointerType === 'mouse') wake()
      }}
    >
      <style>{`.miyabi-player::cue{font-size:${style.size}%;font-weight:600;color:${style.color};background:rgba(0,0,0,${style.background});text-shadow:0 2px 8px rgba(0,0,0,0.95),1px 1px 0 rgba(0,0,0,0.9),-1px -1px 0 rgba(0,0,0,0.9),1px -1px 0 rgba(0,0,0,0.9),-1px 1px 0 rgba(0,0,0,0.9)}`}</style>
      <video
        ref={videoRef}
        className="miyabi-player size-full bg-black object-contain"
        playsInline
        onLoadedMetadata={event => {
          loaded.current = true
          retried.current = false
          const video = event.currentTarget
          const target = startAt.current
          startAt.current = 0
          if (target > resumeMargin && target < video.duration - resumeMargin) {
            video.currentTime = target
            if (mode === 'direct') announce(`从 ${formatTime(target)} 继续播放`)
          }
        }}
        onTimeUpdate={() => {
          if (Date.now() - lastSaved.current > saveInterval) save()
        }}
        onPause={() => {
          save()
          setIdle(false)
        }}
        onPlay={wake}
        onWaiting={() => setBuffering(true)}
        onPlaying={() => setBuffering(false)}
        onCanPlay={() => setBuffering(false)}
        onLoadedData={() => setBuffering(false)}
        onEnded={() => {
          if (fileIndex + 1 < info.files.length) {
            setNextPartCountdown(5)
            return
          }
          lastSaved.current = Date.now()
          void markPlayed(movieId, true).catch(() => undefined)
          onFinished?.()
        }}
        onError={() => {
          setBuffering(false)
          if (mode === 'direct' && !loaded.current && !retried.current) {
            retried.current = true
            setNotice('115 暂时没给出播放地址，正在重试…')
            window.setTimeout(() => {
              setNotice(undefined)
              setAttempt(value => value + 1)
            }, retryDelay)
          } else if (mode === 'direct') void fallBack()
          else if (!Hls.isSupported()) setFailure('115 转码流播放失败，请稍后重试或换一个画质')
        }}
      >
        {tracks.map(track => (
          <track
            key={track.key}
            ref={element => {
              if (element) trackKeys.set(element.track, track.key)
            }}
            kind="subtitles"
            src={track.src}
            label={track.label}
            srcLang={track.language || 'zh'}
          />
        ))}
      </video>

      <PlayerSurface
        api={api}
        controlsShown={shown}
        onTogglePlay={() => {
          togglePlay(videoRef.current)
          wake()
        }}
        onFullscreen={toggleFullscreen}
        onShowControls={wake}
        onHideControls={() => {
          window.clearTimeout(idleTimer.current)
          if (!videoRef.current?.paused) setIdle(true)
        }}
      />

      {(buffering || notice) && !failure ? (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 text-sm text-white">
          <LoaderCircleIcon className="size-10 animate-spin text-white/80" />
          {notice ? <p className="rounded-full bg-black/60 px-3 py-1">{notice}</p> : null}
        </div>
      ) : state.paused && !failure && state.duration > 0 ? (
        <button
          type="button"
          aria-label="播放"
          className="absolute top-1/2 left-1/2 flex size-16 -translate-1/2 items-center justify-center rounded-full bg-black/55 text-white shadow-lg backdrop-blur transition-transform hover:scale-110 sm:size-20"
          onClick={() => togglePlay(videoRef.current)}
        >
          <PlayIcon className="size-8 translate-x-0.5 fill-current sm:size-10" />
        </button>
      ) : null}

      {flash ? (
        <p
          key={flash.key}
          className="pointer-events-none absolute top-1/4 left-1/2 -translate-x-1/2 rounded-full bg-black/65 px-4 py-1.5 text-sm text-white tabular-nums"
        >
          {flash.text}
        </p>
      ) : null}

      <div
        data-controls
        className={cn(
          'pointer-events-none absolute inset-x-0 top-0 z-30 grid grid-cols-[1fr_auto_1fr] items-center gap-3 bg-linear-to-b from-black/45 via-black/15 to-transparent px-4 pt-4 pb-12 text-white transition-all duration-300 sm:px-6 sm:pt-5',
          !shown && '-translate-y-2 opacity-0'
        )}
      >
        <div className="pointer-events-auto flex items-center justify-start gap-2">{topLeft}</div>
        <div className="max-w-[min(52vw,520px)] min-w-0 text-center">
          {title ? <PlayerTitle title={title} /> : null}
        </div>
        <div className="pointer-events-auto flex items-center justify-end gap-2">
          <PlayerBookmarksMenu
            container={container}
            bookmarks={movieBookmarks}
            onAdd={() => {
              const video = videoRef.current
              if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return
              addBookmark(movieId, video.currentTime, `高能时刻 #${movieBookmarks.length + 1}`)
              announce(`已标记 ${formatTime(video.currentTime)}`)
            }}
            onJump={seconds => {
              api.seekTo(seconds)
              announce(`跳转至 ${formatTime(seconds)}`)
            }}
            onRemove={id => removeBookmark(movieId, id)}
          />
          <PlayerMoreMenu
            container={container}
            fullscreen={fullscreen}
            pictureInPicture={typeof document !== 'undefined' && document.pictureInPictureEnabled}
            onPictureInPicture={api.togglePictureInPicture}
            onBossKey={() => {
              const video = videoRef.current
              if (video) {
                video.pause()
                video.muted = true
              }
              setBossHidden(true)
            }}
            onFullscreen={toggleFullscreen}
          />
        </div>
      </div>

      <div
        data-controls
        className={cn(
          'pointer-events-none absolute inset-x-0 bottom-0 z-20 px-3 pb-[max(1rem,env(safe-area-inset-bottom))] transition-all duration-300 sm:px-6 sm:pb-6',
          !shown && 'translate-y-3 opacity-0'
        )}
      >
        <div className="pointer-events-auto">
          <ControlBar
            api={api}
            state={state}
            resumeAt={resumeAt}
            bookmarks={movieBookmarks}
            fullscreen={fullscreen}
            onNext={onNext}
            onAddBookmark={() => {
              const video = videoRef.current
              if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return
              addBookmark(movieId, video.currentTime, `高能时刻 #${movieBookmarks.length + 1}`)
              announce(`已标记 ${formatTime(video.currentTime)}`)
            }}
            onFullscreen={toggleFullscreen}
            menus={
              <PlayerToolbar
                container={container}
                movieId={movieId}
                files={info.files}
                fileIndex={fileIndex}
                onFileChange={selectFile}
                mode={mode}
                transcodes={transcodes}
                onLoadTranscodes={loadTranscodes}
                onModeChange={next => {
                  startAt.current = videoRef.current?.currentTime ?? 0
                  setMode(next)
                }}
                tracks={tracks}
                activeTrack={activeTrack}
                onTrackChange={setActiveTrack}
                onAddTrack={track => {
                  setTracks(current => [...current, track])
                  setActiveTrack(track.key)
                }}
                subtitleShift={subtitleShift}
                onSubtitleShift={next => {
                  setSubtitleShift(next)
                  announce(`字幕偏移 ${next > 0 ? `+${next.toFixed(1)}s` : `${next.toFixed(1)}s`}`)
                }}
              />
            }
          />
        </div>
      </div>

      {nextPartCountdown !== null && fileIndex + 1 < info.files.length ? (
        <div className="absolute right-6 bottom-28 z-40 flex items-center gap-3 rounded-2xl border border-white/18 bg-black/75 px-4 py-3 text-white shadow-2xl backdrop-blur-xl">
          <div className="min-w-0">
            <p className="text-xs font-medium text-white/95">
              即将连播第 {fileIndex + 2} 段（{nextPartCountdown}s）
            </p>
            <p className="max-w-52 truncate text-[11px] text-white/60">
              {info.files[fileIndex + 1]?.name}
            </p>
          </div>
          <Button
            type="button"
            size="xs"
            className="bg-white text-black hover:bg-white/90"
            onClick={() => {
              setNextPartCountdown(null)
              selectFile(fileIndex + 1)
            }}
          >
            立即播放
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="text-white/75 hover:bg-white/10 hover:text-white"
            onClick={() => setNextPartCountdown(null)}
          >
            取消
          </Button>
        </div>
      ) : null}

      {bossHidden ? (
        <div
          className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-[#f8fafc] p-8 text-slate-700"
          onClick={() => setBossHidden(false)}
        >
          <div className="w-full max-w-2xl space-y-4 rounded-xl border border-slate-200 bg-white p-8 shadow-xs">
            <div className="h-4 w-48 rounded bg-slate-200" />
            <div className="space-y-2 pt-2">
              <div className="h-3 w-full rounded bg-slate-100" />
              <div className="h-3 w-5/6 rounded bg-slate-100" />
              <div className="h-3 w-4/6 rounded bg-slate-100" />
            </div>
            <p className="pt-4 text-right font-mono text-[11px] text-slate-400">
              点击任意处或按 Esc 返回播放
            </p>
          </div>
        </div>
      ) : null}

      {failure ? (
        <div className="absolute inset-x-0 top-[6.25rem] bottom-0 z-10 flex items-start justify-center overflow-y-auto bg-black/55 px-4 pt-4 pb-24 backdrop-blur-sm sm:top-[7.25rem] sm:items-center sm:pb-8">
          <div
            role="alert"
            className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0d0d11]/95 p-6 text-center text-white shadow-[0_24px_70px_rgba(0,0,0,0.55)]"
          >
            <TriangleAlertIcon className="mx-auto mb-4 size-6 text-gold" strokeWidth={1.5} />
            <p className="mb-2 font-mono text-[10px] tracking-[0.16em] text-white/45 uppercase">
              playback interrupted
            </p>
            <p className="mx-auto max-w-sm text-sm leading-6 text-white/75">{failure}</p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                className="h-8 bg-white px-4 text-black hover:bg-white/90"
                onClick={retry}
              >
                <RotateCcwIcon data-icon="inline-start" />
                重试
              </Button>
              {onBack ? (
                <button
                  type="button"
                  className="inline-flex h-8 items-center justify-center rounded-full border border-white/25 bg-white/5 px-4 text-xs font-medium text-white transition-colors hover:border-white/40 hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:outline-none"
                  onClick={onBack}
                >
                  返回
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

// TextTrack objects carry no React key, so the player maps them back here.
const trackKeys = new WeakMap<TextTrack, string>()
const cueOrigins = new WeakMap<VTTCue, { start: number; end: number }>()

export function formatTime(seconds: number) {
  const total = Math.floor(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

// Centered cinema title matching the floating glass top bar.
function PlayerTitle({ title }: { title: string }) {
  const [code, ...rest] = title.split(' ')
  const heading = rest.join(' ') || code
  return (
    <div className="min-w-0" title={title}>
      <p className="truncate text-sm leading-5 font-medium text-white/95 drop-shadow-[0_1px_6px_rgba(0,0,0,0.85)]">
        {heading}
      </p>
      {rest.length > 0 ? (
        <p className="mt-0.5 truncate font-mono text-[10px] tracking-[0.08em] text-white/55 drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]">
          {code}
        </p>
      ) : null}
    </div>
  )
}
