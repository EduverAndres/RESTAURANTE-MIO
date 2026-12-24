import type { CSSProperties, ReactNode } from 'react'
import { BrandMark } from '@/components/layout/brand-mark'
import { cn } from '@/lib/utils'

/**
 * A QR code with a mark in its centre: the platform's on a table card.
 *
 * The mark covers about 20% of the side (4% of the area), well inside what
 * error correction H recovers (`renderQrSvg`). It sits on a white plate so
 * its edge never merges with a dark module. The SVG is trusted server output.
 */
export function QrWithMark({
  svg,
  label,
  className,
  style,
  mark = <BrandMark className="size-full" />,
}: {
  /** SVG markup produced by lib/tables/server#renderQrSvg. */
  svg: string
  label: string
  className?: string
  style?: CSSProperties
  /** What sits in the centre; the platform mark unless the store has its own. */
  mark?: ReactNode
}) {
  return (
    <div
      role="img"
      aria-label={label}
      className={cn('relative', className)}
      style={style}
    >
      <div
        aria-hidden="true"
        className="size-full [&_svg]:size-full"
        dangerouslySetInnerHTML={{ __html: svg }}
      />
      <span
        aria-hidden="true"
        className="absolute top-1/2 left-1/2 grid size-[22%] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-[22%] bg-white p-[3%]"
      >
        {mark}
      </span>
    </div>
  )
}
