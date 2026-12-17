import { CheckIcon, MonitorIcon, MoonIcon, SunIcon } from 'lucide-react'
import { useTheme } from 'next-themes'
import { useEffect } from 'react'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'

const OPTIONS = [
  { value: 'dark', label: '深色模式', icon: MoonIcon },
  { value: 'light', label: '浅色模式', icon: SunIcon },
  { value: 'system', label: '跟随系统', icon: MonitorIcon }
] as const

export function ThemeToggle() {
  const { theme = 'dark', resolvedTheme, setTheme } = useTheme()

  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    if (!meta) return
    meta.content = resolvedTheme === 'light' ? '#ffffff' : '#16181f'
  }, [resolvedTheme])

  const ActiveIcon = resolvedTheme === 'light' ? SunIcon : MoonIcon

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="shrink-0 rounded-full" title="切换外观主题">
          <ActiveIcon className="size-[18px]" strokeWidth={1.5} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-36">
        {OPTIONS.map(option => (
          <DropdownMenuItem
            key={option.value}
            onClick={() => setTheme(option.value)}
            className="flex items-center justify-between"
          >
            <span className="flex items-center gap-2">
              <option.icon className="size-4 text-muted-foreground" />
              {option.label}
            </span>
            {theme === option.value ? <CheckIcon className="size-3.5 text-gold" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
