import { Link, type LinkProps } from '@tanstack/react-router'
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'

import { cn } from 'cn'

// A titled row that scrolls sideways, as on a streaming home page.
export function Row({
  title,
  link,
  action,
  children
}: {
  title: string
  // Where 全部 leads, usually the library with this row's filter.
  link?: Pick<LinkProps, 'to' | 'search' | 'params'>
  action?: ReactNode
  children: ReactNode
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ start: true, end: true })
  const measure = useCallback(() => {
    const element = scroller.current
    if (!element) return
    setEdges({
      start: element.scrollLeft <= 4,
      end: element.scrollLeft + element.clientWidth >= element.scrollWidth - 4
    })
  }, [])
  useEffect(() => {
    const element = scroller.current
    if (!element) return
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [measure, children])

  // Each press moves almost a screenful, keeping one card in view for context.
  const page = (direction: 1 | -1) => {
    const element = scroller.current
    if (!element) return
    element.scrollBy({ left: direction * element.clientWidth * 0.85, behavior: 'smooth' })
  }

  return (
    <section className="group/row space-y-3.5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="truncate text-[15px] font-semibold tracking-[0.05em]">{title}</h2>
        <div className="flex shrink-0 items-center gap-4">
          {action}
          {link ? (
            <Link
              {...link}
              className="text-xs tracking-[0.03em] text-muted-foreground transition-colors hover:text-gold"
            >
              查看全部
            </Link>
          ) : null}
        </div>
      </div>
      <div className="relative">
        <div
          ref={scroller}
          onScroll={measure}
          className="-mx-5 flex snap-x scroll-px-5 [scrollbar-width:none] gap-3.5 overflow-x-auto px-5 pb-1 md:-mx-10 md:scroll-px-10 md:px-10 [&::-webkit-scrollbar]:hidden"
        >
          {children}
        </div>
        <PageButton side="left" hidden={edges.start} onClick={() => page(-1)} />
        <PageButton side="right" hidden={edges.end} onClick={() => page(1)} />
      </div>
    </section>
  )
}

// Mouse users get arrows on hover; touch screens swipe instead.
function PageButton({
  side,
  hidden,
  onClick
}: {
  side: 'left' | 'right'
  hidden: boolean
  onClick: () => void
}) {
  const Icon = side === 'left' ? ChevronLeftIcon : ChevronRightIcon
  return (
    <button
      type="button"
      aria-label={side === 'left' ? '向左翻' : '向右翻'}
      tabIndex={-1}
      onClick={onClick}
      className={cn(
        'absolute top-0 bottom-1 z-20 hidden w-16 items-center opacity-0 transition-opacity duration-200 group-hover/row:opacity-100 motion-reduce:transition-none [@media(hover:hover)]:flex',
        side === 'left'
          ? '-left-5 justify-start bg-linear-to-r from-background/95 via-background/60 to-transparent pl-2 md:-left-10 md:pl-3'
          : '-right-5 justify-end bg-linear-to-l from-background/95 via-background/60 to-transparent pr-2 md:-right-10 md:pr-3',
        hidden && 'pointer-events-none group-hover/row:opacity-0'
      )}
    >
      <span className="flex size-10 items-center justify-center rounded-full border border-white/18 bg-black/55 text-white shadow-[0_8px_24px_rgba(0,0,0,0.45)] backdrop-blur-xl transition-transform hover:scale-105 hover:bg-black/75">
        <Icon className="size-5" strokeWidth={1.75} />
      </span>
    </button>
  )
}
