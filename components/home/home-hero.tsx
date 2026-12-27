'use client'

import { CalendarCheckIcon } from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { useState, type CSSProperties } from 'react'
import { AddressPicker } from '@/components/home/address-picker'
import { SearchBox } from '@/components/home/search-box'
import { Button } from '@/components/ui/button'
import type { VisitorLocation } from '@/lib/location'
import {
  DAY_PLANS,
  planVars,
  type DayPlan,
} from '@/lib/marketplace/plans-of-day'
import { cn } from '@/lib/utils'

function PlanPhoto({
  plan,
  active,
  priority,
}: {
  plan: DayPlan
  active: boolean
  priority: boolean
}) {
  const cut = plan.mode === 'cut'
  const layers = plan.mode === 'melt' ? ['melt', 'true'] : [undefined]
  return layers.map((layer) => (
    <div
      key={layer ?? 'photo'}
      aria-hidden="true"
      className={cn(
        'plan-shot',
        plan.mode === 'lighten' && 'mix-blend-lighten',
      )}
      data-active={active || undefined}
      data-cut={cut || undefined}
      data-layer={layer}
    >
      <Image
        src={`https://images.unsplash.com/photo-${plan.photo}?auto=format&fit=crop&w=1800&q=80${cut ? '&h=1800' : ''}`}
        alt=""
        fill
        priority={priority}
        sizes="(min-width: 1024px) 62vw, 100vw"
        className="object-cover"
      />
    </div>
  ))
}

/**
 * The cover: one plan at a time, in its own colour, photo and type voice.
 *
 * The server picks the opening plan by the hour, so the headline and its photo
 * are in the first HTML and nothing animates in (the headline is the page's
 * largest paint). Only the chosen plan is a field of colour; the other four
 * wait on white. Their photos load when someone points at them.
 */
export function HomeHero({
  location,
  initialPlan,
  companies,
}: {
  location: VisitorLocation | null
  initialPlan: DayPlan['key']
  companies: boolean
}) {
  const [active, setActive] = useState(initialPlan)
  const [wanted, setWanted] = useState<DayPlan['key'][]>([initialPlan])
  const plan = DAY_PLANS.find(({ key }) => key === active) ?? DAY_PLANS[0]
  const want = (key: DayPlan['key']) =>
    setWanted((keys) => (keys.includes(key) ? keys : [...keys, key]))

  return (
    <section aria-label="Pide o reserva">
      <div
        className="plan-stage flex flex-col lg:min-h-[min(calc(100svh-9.5rem),46rem)]"
        style={planVars(plan.key)}
      >
        {DAY_PLANS.filter(({ key }) => wanted.includes(key)).map((item) => (
          <PlanPhoto
            key={item.key}
            plan={item}
            active={item.key === active}
            priority={item.key === initialPlan}
          />
        ))}

        <div className="container-page relative flex flex-1 flex-col justify-center gap-6 pt-60 pb-8 lg:py-12">
          {/* Every plan's copy shares one cell, so the block is always as tall
              as the longest and choosing a plan never moves the page. */}
          <div aria-live="polite" className="grid max-w-3xl items-end">
            {DAY_PLANS.map((item) => {
              const Title = item === plan ? 'h1' : 'p'
              return (
                <div
                  key={item.key}
                  aria-hidden={item !== plan}
                  className={cn(
                    'space-y-4 [grid-area:1/1]',
                    item !== plan && 'invisible',
                  )}
                  style={planVars(item.key)}
                >
                  <Title
                    className="plan-voice leading-[0.95] tracking-tight text-balance"
                    style={{ fontSize: item.size }}
                  >
                    {item.title}
                  </Title>
                  <p className="text-lead max-w-md">{item.text}</p>
                </div>
              )
            })}
          </div>

          <div className="bg-background text-foreground rounded-card max-w-xl space-y-3 p-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span>Entregar en</span>
              <AddressPicker initial={location} />
            </div>
            <SearchBox size="hero" />
          </div>

          <div
            className="flex flex-wrap items-center gap-3"
            style={{ '--ring': 'var(--plan-fg)' } as CSSProperties}
          >
            <Button
              asChild
              size="lg"
              className="h-12 bg-[var(--plan-fg)] px-6 text-base text-[var(--plan-bg)] hover:bg-[var(--plan-fg)] hover:opacity-90"
            >
              <Link href="#restaurantes">Pedir ahora</Link>
            </Button>
            <Button
              asChild
              size="lg"
              variant="ghost"
              className="h-12 border-current px-6 text-base hover:bg-current/10 hover:text-current dark:hover:bg-current/10"
            >
              <Link href="/reservas">
                <CalendarCheckIcon
                  aria-hidden="true"
                  data-icon="inline-start"
                />
                Reservar mesa
              </Link>
            </Button>
            {companies ? (
              <Link
                href="/empresas"
                className="inline-flex min-h-11 items-center font-medium underline underline-offset-4"
              >
                Pedir para mi empresa
              </Link>
            ) : null}
          </div>
        </div>
      </div>

      <div
        role="group"
        aria-label="¿Qué plan tienes?"
        className="rail border-border snap-none border-b lg:grid lg:grid-cols-5"
      >
        {DAY_PLANS.map((item) => (
          <button
            key={item.key}
            type="button"
            aria-pressed={item.key === active}
            onPointerEnter={() => want(item.key)}
            onFocus={() => want(item.key)}
            onClick={() => {
              want(item.key)
              setActive(item.key)
            }}
            style={planVars(item.key)}
            className="plan-voice aria-pressed:bg-secondary hover:bg-secondary relative h-22 w-40 px-4 text-left text-xl leading-tight transition-colors focus-visible:-outline-offset-4 lg:w-auto lg:px-6"
          >
            <span
              aria-hidden="true"
              className={cn(
                'absolute inset-x-0 top-0 bg-[var(--plan-bg)]',
                item.key === active ? 'h-2.5' : 'h-1',
              )}
            />
            {item.tab}
          </button>
        ))}
      </div>
    </section>
  )
}
