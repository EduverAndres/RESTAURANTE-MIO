import { Reveal } from '@/components/motion/reveal'
import { cn } from '@/lib/utils'

interface SectionShellProps {
  id: string
  title?: string
  /** Small line above the title. */
  eyebrow?: string
  description?: string
  children: React.ReactNode
  className?: string
  /** Lets a section sit on the surface colour instead of the background. */
  tone?: 'background' | 'surface'
  /** Centred headings suit a band whose content is centred too. */
  align?: 'left' | 'center'
  /** Shown beside the heading on wide screens: a link, a summary. */
  aside?: React.ReactNode
}

/**
 * The frame every storefront band shares: the anchor id the header nav and
 * hero CTA point at, the tenant's vertical rhythm, and an editorial heading —
 * eyebrow, display title, one line of context — wired to the section with
 * `aria-labelledby`.
 */
export function SectionShell({
  id,
  title,
  eyebrow,
  description,
  children,
  className,
  tone = 'background',
  align = 'left',
  aside,
}: SectionShellProps) {
  const headingId = `${id}-title`
  const centered = align === 'center'
  return (
    <section
      id={id}
      aria-labelledby={title ? headingId : undefined}
      aria-label={title ? undefined : id}
      className={cn(
        'store-section scroll-mt-[var(--store-scroll-offset)]',
        tone === 'surface' && 'bg-[var(--store-surface)]',
        className,
      )}
    >
      <div className="container-page">
        {title ? (
          <Reveal
            className={cn(
              'mb-10 flex flex-col gap-6 sm:mb-14',
              aside && 'lg:flex-row lg:items-end lg:justify-between',
              centered && 'items-center text-center',
            )}
          >
            <div className={cn('max-w-2xl space-y-4', centered && 'mx-auto')}>
              {eyebrow ? <p className="store-eyebrow">{eyebrow}</p> : null}
              <h2
                id={headingId}
                className="store-heading store-title text-[var(--store-text)]"
              >
                {title}
              </h2>
              {description ? (
                <p className="text-lead text-pretty text-[rgb(var(--store-text-rgb)/0.72)]">
                  {description}
                </p>
              ) : null}
            </div>
            {aside ? <div className="shrink-0">{aside}</div> : null}
          </Reveal>
        ) : null}
        {children}
      </div>
    </section>
  )
}
