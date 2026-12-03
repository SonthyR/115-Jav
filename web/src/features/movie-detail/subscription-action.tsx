import {
  AlertCircleIcon,
  BellOffIcon,
  BellPlusIcon,
  BellRingIcon,
  LoaderCircleIcon
} from 'lucide-react'

import { useAddSubscription, useRemoveSubscription, useSubscription } from '@/api/subscriptions'
import { Button } from '@/components/ui/button'

// Inline subscription toggle for the detail page when no magnet exists yet.
export function MovieSubscriptionAction({
  movieID,
  look = 'inline'
}: {
  movieID: string
  look?: 'inline' | 'action'
}) {
  const { subscription, isPending, isError, isFetching, refetch } = useSubscription(
    'movie',
    movieID
  )
  const add = useAddSubscription()
  const remove = useRemoveSubscription()
  const unknownError = isError && !subscription
  const subscribed = subscription?.status === 'waiting'
  const busy = isPending || add.isPending || remove.isPending || (unknownError && isFetching)
  const toggle = () => {
    if (unknownError) {
      void refetch()
      return
    }
    if (subscribed) remove.mutate(subscription)
    else add.mutate({ kind: 'movie', target_id: movieID })
  }
  const icon =
    add.isPending || remove.isPending || (unknownError && isFetching) ? (
      <LoaderCircleIcon className="animate-spin" />
    ) : unknownError ? (
      <AlertCircleIcon />
    ) : subscribed ? (
      <BellOffIcon />
    ) : subscription ? (
      <BellRingIcon />
    ) : (
      <BellPlusIcon />
    )

  if (look === 'action') {
    return (
      <Button
        type="button"
        variant="outline"
        size="lg"
        className="h-10 gap-2 border-foreground/20 bg-background/10 px-4 backdrop-blur-sm"
        aria-pressed={subscribed}
        title={
          unknownError
            ? '订阅状态读取失败，点击重试'
            : subscribed
              ? '取消订阅'
              : subscription
                ? '重新订阅'
                : '订阅影片'
        }
        disabled={busy}
        onClick={toggle}
      >
        {icon}
        {unknownError ? '重试订阅状态' : subscribed ? '已订阅' : subscription ? '重新订阅' : '订阅'}
      </Button>
    )
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <p className="text-sm text-muted-foreground">
        {unknownError
          ? '订阅状态读取失败，请重试。'
          : subscribed
            ? '已订阅，将持续检查符合偏好的磁力。'
            : subscription?.status === 'added'
              ? '已加入 115 离线下载。'
              : '暂无磁力链'}
      </p>
      <Button
        type="button"
        variant={subscribed || unknownError ? 'outline' : 'default'}
        size="sm"
        disabled={busy}
        onClick={toggle}
      >
        {icon}
        {unknownError ? '重试' : subscribed ? '取消订阅' : subscription ? '重新订阅' : '订阅影片'}
      </Button>
    </div>
  )
}
