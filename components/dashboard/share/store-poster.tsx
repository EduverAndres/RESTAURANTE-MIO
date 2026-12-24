import Image from 'next/image'
import { QrWithMark } from '@/components/dashboard/tables/qr-with-mark'
import { fitText, kitColors, shortLink } from '@/lib/store/share-kit'
import { fontFamilyStack } from '@/lib/theme'
import { cn } from '@/lib/utils'
import type { StoreTheme } from '@/types/app'

/** Everything below is in percent of the sheet's width (`cqw`). */
const SIDE = 8
const QR = 68

/**
 * The counter poster: the store's name and one very large code on a sheet of
 * its colour. Sized by its own width, so the preview, a letter sheet and an
 * A4 sheet are the same drawing.
 */
export function StorePoster({
  name,
  theme,
  logoUrl,
  url,
  qrSvg,
  className,
}: {
  name: string
  theme: StoreTheme
  logoUrl: string | null
  /** The link people read. */
  url: string
  /** SVG markup produced by lib/tables/server#renderQrSvg. */
  qrSvg: string
  className?: string
}) {
  const colors = kitColors(theme)
  const centered = theme.hero.align === 'center'
  const uppercase = theme.headingCase === 'uppercase'
  const lineHeight = uppercase ? 0.98 : 1.06
  const { lines, size } = fitText(
    uppercase ? name.toLocaleUpperCase('es') : name,
    theme.fontDisplay,
    { width: 100 - SIDE * 2, height: 26, max: 20, lineHeight },
  )
  const display = {
    fontFamily: fontFamilyStack(theme.fontDisplay),
    fontWeight: theme.headingWeight,
  }

  return (
    <div className={cn('@container [print-color-adjust:exact]', className)}>
      <div
        className={cn(
          'flex h-full flex-col justify-between',
          centered && 'items-center text-center',
        )}
        style={{
          background: colors.field,
          color: colors.ink,
          padding: `${SIDE}cqw`,
        }}
      >
        <p
          className="whitespace-nowrap"
          style={{
            ...display,
            color: colors.name,
            fontSize: `${size}cqw`,
            lineHeight,
            letterSpacing: uppercase ? 0 : '-0.015em',
          }}
        >
          {lines.map((line) => (
            <span key={line} className="block">
              {line}{' '}
            </span>
          ))}
        </p>
        <div>
          <QrWithMark
            svg={qrSvg}
            label={`Código QR de ${name}`}
            className={cn('aspect-square', centered && 'mx-auto')}
            style={{ width: `${QR}cqw` }}
            mark={
              logoUrl ? (
                <Image
                  src={logoUrl}
                  alt=""
                  width={160}
                  height={160}
                  // A lazy logo below the fold would print as a blank square.
                  loading="eager"
                  className="aspect-square h-auto w-full rounded-[18%] object-cover"
                />
              ) : undefined
            }
          />
          <p
            style={{
              ...display,
              fontSize: '6.4cqw',
              lineHeight: 1.1,
              marginTop: '3.2cqw',
            }}
          >
            Escanea y pide
          </p>
          <p
            className="wrap-anywhere"
            style={{
              fontFamily: fontFamilyStack(theme.fontBody),
              fontSize: '2.5cqw',
              lineHeight: 1.35,
              marginTop: '0.8cqw',
            }}
          >
            {shortLink(url)}
          </p>
        </div>
      </div>
    </div>
  )
}
