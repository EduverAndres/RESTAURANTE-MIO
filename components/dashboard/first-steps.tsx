import { ArrowRightIcon } from 'lucide-react'
import Link from 'next/link'
import type { FirstStep } from '@/lib/store/first-steps'
import type { StoreStatus } from '@/types/app'

/** What the store still needs, each step a link to where it is fixed. */
export function FirstSteps({
  steps,
  status,
}: {
  steps: FirstStep[]
  status: StoreStatus
}) {
  const pending = steps.filter((step) => !step.done)

  if (pending.length === 0) {
    if (status !== 'pending') return null
    return (
      <p className="text-muted-foreground text-sm">
        Tu página está completa. Cuando aprobemos tu tienda, podrás compartirla.
      </p>
    )
  }

  return (
    <section
      aria-labelledby="first-steps-title"
      className="rounded-card border-border bg-card border p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2
          id="first-steps-title"
          className="font-display text-xl font-semibold"
        >
          Deja tu página lista
        </h2>
        <p className="text-muted-foreground text-sm tabular-nums">
          {steps.length - pending.length} de {steps.length} pasos listos
        </p>
      </div>
      <ul className="mt-3 grid gap-x-8 sm:grid-cols-2">
        {pending.map((step) => (
          <li key={step.label} className="border-border border-t">
            <Link
              href={step.href}
              className="focus-visible:ring-ring/50 rounded-control flex min-h-11 items-center justify-between gap-3 text-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3"
            >
              {step.label}
              <ArrowRightIcon
                aria-hidden="true"
                className="text-muted-foreground size-4 shrink-0"
              />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
