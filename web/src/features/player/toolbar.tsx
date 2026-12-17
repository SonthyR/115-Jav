import {
  BookmarkIcon,
  CaptionsIcon,
  CheckIcon,
  Ellipsis,
  EyeOffIcon,
  FileUpIcon,
  LoaderCircleIcon,
  type LucideIcon,
  MinusIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  Trash2Icon
} from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'
import { toast } from 'sonner'

import { describeApiError } from '@/api/client'
import {
  fetchSubtitle,
  searchSubtitles,
  type PlayFile,
  type SubtitleSearchResult,
  type TranscodeSource
} from '@/api/playback'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { formatSize } from '@/lib/format'
import { subtitleFormat, toVTT } from '@/lib/subtitles'
import { playbackRates, usePlaybackRate } from '@/stores/playback-rate'
import type { PlayerBookmark } from '@/stores/player-bookmarks'
import { useSubtitleStyle } from '@/stores/subtitle-style'
import { cn } from 'cn'
import { formatTime } from './player'

export type PlayerTrack = { key: string; label: string; src: string; language: string }

const languageLabels: Record<string, string> = { 'zh-CN': '简体', 'zh-TW': '繁体' }

const subtitleColors = ['#ffffff', '#ffe066', '#7dd3fc', '#86efac']

function vttTrack(key: string, label: string, text: string, language = ''): PlayerTrack {
  const src = URL.createObjectURL(new Blob([text], { type: 'text/vtt' }))
  return { key, label, src, language }
}

export const controlButton =
  'h-9 min-w-9 rounded-full px-2 text-white/90 hover:bg-white/15 hover:text-white data-open:bg-white/15 data-open:text-white [&_svg:not([class*=size-])]:size-[18px]'

const glassPopoverClass =
  'border-white/15 bg-black/75 text-white backdrop-blur-2xl shadow-[0_16px_48px_rgba(0,0,0,0.6)]'

export function PlayerToolbar({
  container,
  movieId,
  files,
  fileIndex,
  onFileChange,
  mode,
  transcodes,
  onLoadTranscodes,
  onModeChange,
  tracks,
  activeTrack,
  onTrackChange,
  onAddTrack,
  subtitleShift,
  onSubtitleShift
}: {
  container: HTMLElement | null
  movieId: number
  files: PlayFile[]
  fileIndex: number
  onFileChange: (index: number) => void
  mode: 'direct' | TranscodeSource
  transcodes?: TranscodeSource[]
  onLoadTranscodes: () => Promise<TranscodeSource[]>
  onModeChange: (mode: 'direct' | TranscodeSource) => void
  tracks: PlayerTrack[]
  activeTrack?: string
  onTrackChange: (key?: string) => void
  onAddTrack: (track: PlayerTrack) => void
  subtitleShift: number
  onSubtitleShift: (next: number) => void
}) {
  const rate = usePlaybackRate()
  const qualities: Array<'direct' | TranscodeSource> = ['direct', ...(transcodes ?? [])]
  if (mode !== 'direct' && !transcodes?.includes(mode)) qualities.push(mode)
  return (
    <div className="flex items-center gap-0.5 sm:gap-1">
      <SubtitleMenu
        container={container}
        movieId={movieId}
        tracks={tracks}
        activeTrack={activeTrack}
        onTrackChange={onTrackChange}
        onAddTrack={onAddTrack}
        subtitleShift={subtitleShift}
        onSubtitleShift={onSubtitleShift}
      />
      <OverlayMenu
        container={container}
        label="设置"
        icon={SettingsIcon}
        onOpen={() => {
          if (!transcodes) {
            onLoadTranscodes().catch(error =>
              toast.error(`没有可用的转码版本：${describeApiError(error)}`)
            )
          }
        }}
      >
        {close => (
          <div className="space-y-1">
            {files.length > 1 ? (
              <MenuSection label="文件">
                {files.map((item, index) => (
                  <MenuOption
                    key={item.file_id}
                    active={index === fileIndex}
                    label={item.name}
                    detail={formatSize(item.size)}
                    onSelect={() => {
                      close()
                      onFileChange(index)
                    }}
                  />
                ))}
              </MenuSection>
            ) : null}
            <MenuSection label="画质">
              {qualities.map(item => (
                <MenuOption
                  key={item === 'direct' ? 'direct' : item.height}
                  active={item === mode}
                  label={item === 'direct' ? '原画直连' : `115 转码 ${item.height}P`}
                  onSelect={() => {
                    close()
                    onModeChange(item)
                  }}
                />
              ))}
            </MenuSection>
            <MenuSection label="播放速度">
              {playbackRates.map(item => (
                <MenuOption
                  key={item}
                  active={item === rate.rate}
                  label={item === 1 ? '正常' : `${item}×`}
                  onSelect={() => {
                    close()
                    rate.set(item)
                  }}
                />
              ))}
            </MenuSection>
          </div>
        )}
      </OverlayMenu>
    </div>
  )
}

export function PlayerBookmarksMenu({
  container,
  bookmarks,
  onAdd,
  onJump,
  onRemove
}: {
  container: HTMLElement | null
  bookmarks: PlayerBookmark[]
  onAdd: () => void
  onJump: (seconds: number) => void
  onRemove: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          title="高能书签 (按 B 快速打点)"
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-white/18 bg-black/35 px-3.5 text-xs font-medium text-white/95 shadow-[0_6px_24px_rgba(0,0,0,0.35)] backdrop-blur-xl transition-all hover:border-white/35 hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:outline-none"
        >
          <BookmarkIcon className="size-3.5" />
          <span>书签{bookmarks.length > 0 ? ` (${bookmarks.length})` : ''}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        container={container}
        side="bottom"
        align="end"
        className={cn(glassPopoverClass, 'w-72 space-y-2 p-2.5 text-xs')}
      >
        <div className="flex items-center justify-between px-1">
          <span className="font-medium text-white/90">高能时间点书签</span>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="h-6 px-2 text-xs text-white hover:bg-white/15 hover:text-white"
            onClick={() => onAdd()}
          >
            <PlusIcon className="size-3" />
            标记当前
          </Button>
        </div>
        {bookmarks.length === 0 ? (
          <p className="rounded-lg border border-dashed border-white/15 py-5 text-center text-[11px] text-white/60">
            按键盘 B 或点下方书签图标随时打点
          </p>
        ) : (
          <div className="max-h-56 space-y-1 overflow-y-auto">
            {bookmarks.map(bm => (
              <div
                key={bm.id}
                className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-white/10"
              >
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  onClick={() => {
                    onJump(bm.time)
                    setOpen(false)
                  }}
                >
                  <span className="rounded bg-white/15 px-1.5 py-0.5 font-mono text-[11px] tabular-nums">
                    {formatTime(bm.time)}
                  </span>
                  <span className="truncate text-white/85">{bm.label}</span>
                </button>
                <button
                  type="button"
                  title="删除书签"
                  className="rounded p-1 text-white/50 hover:bg-white/10 hover:text-white"
                  onClick={() => onRemove(bm.id)}
                >
                  <Trash2Icon className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

// Picture-in-picture, boss key, and fullscreen live behind the top-right pill.
export function PlayerMoreMenu({
  container,
  fullscreen,
  pictureInPicture,
  onPictureInPicture,
  onBossKey,
  onFullscreen
}: {
  container: HTMLElement | null
  fullscreen: boolean
  pictureInPicture: boolean
  onPictureInPicture: () => void
  onBossKey?: () => void
  onFullscreen: () => void
}) {
  return (
    <OverlayMenu
      container={container}
      label="更多"
      icon={Ellipsis}
      side="bottom"
      triggerClassName="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/18 bg-black/35 text-white/95 shadow-[0_6px_24px_rgba(0,0,0,0.35)] backdrop-blur-xl transition-all hover:border-white/35 hover:bg-white/15"
    >
      {close => (
        <>
          {onBossKey ? (
            <MenuOption
              active={false}
              label="老板键隐藏"
              detail="Shift+B"
              icon={EyeOffIcon}
              onSelect={() => {
                close()
                onBossKey()
              }}
            />
          ) : null}
          {pictureInPicture ? (
            <MenuOption
              active={false}
              label="画中画"
              detail="PiP"
              onSelect={() => {
                close()
                onPictureInPicture()
              }}
            />
          ) : null}
          <MenuOption
            active={fullscreen}
            label={fullscreen ? '退出全屏' : '全屏'}
            detail="F"
            onSelect={() => {
              close()
              onFullscreen()
            }}
          />
        </>
      )}
    </OverlayMenu>
  )
}

function OverlayMenu({
  container,
  label,
  icon: Icon,
  side = 'top',
  triggerClassName,
  onOpen,
  children
}: {
  container: HTMLElement | null
  label: string
  icon: LucideIcon
  side?: 'top' | 'bottom'
  triggerClassName?: string
  onOpen?: () => void
  children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover
      open={open}
      onOpenChange={next => {
        setOpen(next)
        if (next) onOpen?.()
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          className={triggerClassName ?? controlButton}
          aria-label={label}
          title={label}
        >
          <Icon />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        container={container}
        side={side}
        align="end"
        className={cn(
          glassPopoverClass,
          'max-h-[60dvh] w-[min(20rem,calc(100vw-1rem))] overflow-y-auto p-1.5'
        )}
      >
        {children(() => setOpen(false))}
      </PopoverContent>
    </Popover>
  )
}

function MenuSection({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="space-y-0.5 py-1">
      <h3 className="px-2.5 py-1 font-mono text-[10px] tracking-[0.12em] text-white/50 uppercase">
        {label}
      </h3>
      {children}
    </section>
  )
}

function MenuOption({
  active,
  label,
  detail,
  icon: Icon,
  onSelect
}: {
  active: boolean
  label: string
  detail?: string
  icon?: LucideIcon
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      className={cn(
        'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-white/90 hover:bg-white/12',
        active && 'bg-white/12 font-medium text-white'
      )}
      onClick={onSelect}
    >
      {Icon ? <Icon className="size-3.5 shrink-0 text-white/75" /> : null}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {detail ? (
        <span className="shrink-0 font-mono text-[11px] text-white/55">{detail}</span>
      ) : null}
      {active ? <CheckIcon className="size-3.5 shrink-0 text-gold" /> : null}
    </button>
  )
}

function SubtitleMenu({
  container,
  movieId,
  tracks,
  activeTrack,
  onTrackChange,
  onAddTrack,
  subtitleShift,
  onSubtitleShift
}: {
  container: HTMLElement | null
  movieId: number
  tracks: PlayerTrack[]
  activeTrack?: string
  onTrackChange: (key?: string) => void
  onAddTrack: (track: PlayerTrack) => void
  subtitleShift: number
  onSubtitleShift: (next: number) => void
}) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [results, setResults] = useState<SubtitleSearchResult[]>()
  const [searching, setSearching] = useState(false)
  const [loading, setLoading] = useState<number>()
  const style = useSubtitleStyle()

  const search = async () => {
    setSearching(true)
    try {
      setResults(await searchSubtitles(movieId))
    } catch (error) {
      toast.error(`搜索字幕失败：${describeApiError(error)}`)
    } finally {
      setSearching(false)
    }
  }

  const load = async (result: SubtitleSearchResult) => {
    setLoading(result.index)
    try {
      const text = await fetchSubtitle(movieId, result.index)
      onAddTrack(
        vttTrack(`online:${result.provider}:${result.index}`, result.name, text, result.language)
      )
    } catch (error) {
      toast.error(describeApiError(error))
    } finally {
      setLoading(undefined)
    }
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          className={controlButton + (activeTrack ? ' text-gold' : '')}
          aria-label="字幕"
          title="字幕"
        >
          <CaptionsIcon />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        container={container}
        side="top"
        align="end"
        className={cn(
          glassPopoverClass,
          'max-h-[70dvh] w-[min(22rem,calc(100vw-2rem))] space-y-4 overflow-y-auto text-xs'
        )}
      >
        <div className="space-y-1">
          <TrackOption label="关闭字幕" active={!activeTrack} onSelect={() => onTrackChange()} />
          {tracks.map(track => (
            <TrackOption
              key={track.key}
              label={`${languageLabels[track.language] ? `${languageLabels[track.language]} · ` : ''}${track.label}`}
              active={track.key === activeTrack}
              onSelect={() => onTrackChange(track.key)}
            />
          ))}
        </div>

        <div className="flex gap-2">
          <Button
            variant="secondary"
            size="sm"
            className="flex-1"
            disabled={searching}
            onClick={() => void search()}
          >
            {searching ? <LoaderCircleIcon className="animate-spin" /> : <SearchIcon />}
            在线搜索
          </Button>
          <Button
            variant="secondary"
            size="sm"
            className="flex-1"
            onClick={() => fileInput.current?.click()}
          >
            <FileUpIcon />
            本地字幕
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept=".srt,.ass,.ssa,.vtt"
            className="hidden"
            onChange={async event => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (!file) return
              const text = toVTT(await file.text(), subtitleFormat(file.name))
              onAddTrack(vttTrack(`local:${file.name}:${Date.now()}`, file.name, text))
            }}
          />
        </div>

        {results ? (
          results.length === 0 ? (
            <p className="text-muted-foreground">没有找到这部影片的在线字幕</p>
          ) : (
            <div className="space-y-1">
              {results.map(result => (
                <button
                  key={result.index}
                  type="button"
                  disabled={loading !== undefined}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-muted disabled:opacity-60"
                  onClick={() => void load(result)}
                >
                  <span className="min-w-0 flex-1 truncate">{result.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {languageLabels[result.language] ?? ''} {result.provider}
                  </span>
                  {loading === result.index ? (
                    <LoaderCircleIcon className="size-4 animate-spin" />
                  ) : null}
                </button>
              ))}
            </div>
          )
        ) : null}

        <div className="space-y-3 border-t border-white/12 pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="w-12 shrink-0 text-white/65">时间轴</span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="h-7 border border-white/15 bg-white/8 px-2 text-white hover:bg-white/15 hover:text-white"
                onClick={() => onSubtitleShift(Math.round((subtitleShift - 0.5) * 10) / 10)}
              >
                <MinusIcon className="size-3" />
                0.5s
              </Button>
              <span className="w-14 text-center font-mono text-xs tabular-nums">
                {subtitleShift > 0
                  ? `+${subtitleShift.toFixed(1)}s`
                  : `${subtitleShift.toFixed(1)}s`}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="h-7 border border-white/15 bg-white/8 px-2 text-white hover:bg-white/15 hover:text-white"
                onClick={() => onSubtitleShift(Math.round((subtitleShift + 0.5) * 10) / 10)}
              >
                <PlusIcon className="size-3" />
                0.5s
              </Button>
              {subtitleShift !== 0 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="h-7 px-1.5 text-[11px] text-white/70 hover:bg-white/10 hover:text-white"
                  onClick={() => onSubtitleShift(0)}
                >
                  归零
                </Button>
              ) : null}
            </div>
          </div>
          <StyleRange
            label="字号"
            value={style.size}
            min={50}
            max={250}
            step={10}
            suffix="%"
            onChange={size => style.update({ size })}
          />
          <StyleRange
            label="背景"
            value={Math.round(style.background * 100)}
            min={0}
            max={100}
            step={10}
            suffix="%"
            onChange={background => style.update({ background: background / 100 })}
          />
          <StyleRange
            label="离底部"
            value={style.offset}
            min={0}
            max={40}
            step={2}
            suffix="%"
            onChange={offset => style.update({ offset })}
          />
          <div className="flex items-center gap-3">
            <span className="w-12 shrink-0 text-white/65">颜色</span>
            {subtitleColors.map(color => (
              <button
                key={color}
                type="button"
                aria-label={color}
                className="size-5 rounded-full ring-2 ring-offset-2 ring-offset-black/80"
                style={{
                  background: color,
                  ['--tw-ring-color' as string]: style.color === color ? '#ffffff' : 'transparent'
                }}
                onClick={() => style.update({ color })}
              />
            ))}
            <Button
              variant="ghost"
              size="xs"
              className="ml-auto text-white/75 hover:bg-white/12 hover:text-white"
              onClick={style.reset}
            >
              恢复默认
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}

function TrackOption({
  label,
  active,
  onSelect
}: {
  label: string
  active: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      className={cn(
        'flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-white/90 hover:bg-white/12',
        active && 'bg-white/12 font-medium text-white'
      )}
      onClick={onSelect}
    >
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {active ? <span className="text-[11px] text-gold">使用中</span> : null}
    </button>
  )
}

function StyleRange({
  label,
  value,
  min,
  max,
  step,
  suffix,
  onChange
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  suffix: string
  onChange: (value: number) => void
}) {
  return (
    <label className="flex items-center gap-3">
      <span className="w-12 shrink-0 text-white/65">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        className="min-w-0 flex-1 accent-white"
        onChange={event => onChange(Number(event.target.value))}
      />
      <span className="w-12 shrink-0 text-right font-mono text-white/80 tabular-nums">
        {value}
        {suffix}
      </span>
    </label>
  )
}
