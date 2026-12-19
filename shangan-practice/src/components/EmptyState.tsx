import type { ReactNode } from 'react'
import { Card, CardContent } from './ui/card'

export function EmptyState({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return (
    <Card className="border-dashed shadow-none">
      <CardContent className="flex min-h-48 flex-col items-center justify-center text-center">
        <div className="text-base font-medium text-ink">{title}</div>
        <p className="mt-2 max-w-md text-sm leading-6 text-stone-500">{description}</p>
        {action && <div className="mt-5">{action}</div>}
      </CardContent>
    </Card>
  )
}
