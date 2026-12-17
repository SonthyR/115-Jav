import { createFileRoute } from '@tanstack/react-router'

import { LibraryInsightsPage } from '@/features/library/insights-page'

export const Route = createFileRoute('/_app/insights')({
  component: LibraryInsightsPage
})
