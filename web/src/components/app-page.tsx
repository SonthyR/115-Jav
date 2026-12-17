import type { ReactNode } from 'react'

import { BackTopButton } from '@/components/back-top-button'
import { cn } from 'cn'

type AppPageProps = {
  children: ReactNode
  className?: string
  contentClassName?: string
  showBackTop?: boolean
}

export function AppPage({
  children,
  className,
  contentClassName,
  showBackTop = true
}: AppPageProps) {
  return (
    <main
      className={cn('relative flex min-h-dvh flex-col bg-background pt-6 pb-20 sm:pt-8', className)}
    >
      <div
        className={cn(
          'mx-auto flex w-full max-w-[1360px] flex-1 flex-col gap-6 px-4 sm:px-6',
          contentClassName
        )}
      >
        {children}
      </div>
      {showBackTop ? <BackTopButton /> : null}
    </main>
  )
}
