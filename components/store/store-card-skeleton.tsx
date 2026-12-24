import { Skeleton } from '@/components/ui/skeleton'

export function StoreCardSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="rounded-card bg-card ring-border overflow-hidden ring-1"
    >
      <Skeleton className="aspect-[3/2] w-full rounded-none" />
      <div className="space-y-3 px-4 pt-5.5 pb-4">
        <Skeleton className="h-12 w-3/5" />
        <Skeleton className="h-5 w-4/5" />
      </div>
    </div>
  )
}

export function StoreGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="gap-card grid sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }, (_, index) => (
        <StoreCardSkeleton key={index} />
      ))}
    </div>
  )
}
