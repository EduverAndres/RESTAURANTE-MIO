/* eslint-disable @next/next/no-img-element -- Satori renders plain <img>;
   next/image is not available here. */
import { ImageResponse } from 'next/og'
import { fitText, kitColors, shortLink } from '@/lib/store/share-kit'
import { loadPhoto, loadThemeFont } from '@/lib/store/story-assets'
import { renderQrSvg } from '@/lib/tables/server'
import type { StoreTheme } from '@/types/app'

const WIDTH = 1080
const HEIGHT = 1920
const SIDE = 84
/** WhatsApp and Instagram draw their own controls over these bands. */
const TOP_SAFE = 230
const BOTTOM_SAFE = 250
const QR = 288
const GAP = 60
const LOGO = 168

export interface StoryStore {
  name: string
  /** Already resolved for the store's plan (lib/theme/resolve). */
  theme: StoreTheme
  logoUrl: string | null
  /** A dish or the cover; without one the name fills the image. */
  photoUrl: string | null
  /** The link people read, and the one the code opens. */
  url: string
  qrUrl: string
}

/**
 * A 9:16 image for WhatsApp and Instagram stories. The dish runs edge to
 * edge over a single field of the store's colour with its name; a store
 * without photos gets its name across the whole field instead.
 */
export async function storyImage(
  store: StoryStore,
  headers?: Record<string, string>,
): Promise<ImageResponse> {
  const { theme } = store
  const colors = kitColors(theme)
  const centered = theme.hero.align === 'center'
  const uppercase = theme.headingCase === 'uppercase'
  const name = uppercase ? store.name.toLocaleUpperCase('es') : store.name
  const lineHeight = uppercase ? 0.98 : 1.06

  const footer = centered ? QR + 150 : QR
  const fit = (height: number, max: number) =>
    fitText(name, theme.fontDisplay, {
      width: WIDTH - SIDE * 2,
      height,
      max,
      lineHeight,
    })
  const nameHeight = (fitted: { lines: string[]; size: number }) =>
    Math.ceil(fitted.lines.length * fitted.size * lineHeight)

  const overPhoto = fit(centered ? 270 : 340, 240)
  const photoHeight =
    HEIGHT - BOTTOM_SAFE - footer - GAP * 2 - nameHeight(overPhoto)

  const [display, body, photo, logo, qrSvg] = await Promise.all([
    loadThemeFont(theme.fontDisplay, theme.headingWeight),
    loadThemeFont(theme.fontBody, 600),
    loadPhoto(store.photoUrl, WIDTH, photoHeight),
    loadPhoto(store.logoUrl, LOGO, LOGO),
    renderQrSvg(store.qrUrl),
  ])
  const fitted = photo
    ? overPhoto
    : fit(
        HEIGHT - TOP_SAFE - BOTTOM_SAFE - footer - GAP * 2 - (logo ? LOGO : 0),
        330,
      )
  const fonts = [display, body].filter((font) => font !== null)
  const [host, ...path] = shortLink(store.url).split('/')
  const page = path.length > 0 ? `/${path.join('/')}` : ''

  const logoMark = logo ? (
    <img
      src={logo}
      alt=""
      width={LOGO}
      height={LOGO}
      style={{
        borderRadius:
          theme.imageShape === 'circle' ? LOGO : Math.min(theme.radius, 40),
        background: theme.surface,
      }}
    />
  ) : null

  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        background: colors.field,
        color: colors.ink,
        fontFamily: `"${theme.fontBody}"`,
      }}
    >
      {photo ? (
        <img src={photo} alt="" width={WIDTH} height={photoHeight} />
      ) : (
        <div
          style={{
            display: 'flex',
            justifyContent: centered ? 'center' : 'flex-start',
            padding: `${TOP_SAFE}px ${SIDE}px 0`,
          }}
        >
          {logoMark}
        </div>
      )}
      {photo && logoMark ? (
        <div
          style={{
            position: 'absolute',
            top: TOP_SAFE,
            left: centered ? (WIDTH - LOGO) / 2 : SIDE,
            display: 'flex',
          }}
        >
          {logoMark}
        </div>
      ) : null}

      <div
        style={{
          flexGrow: 1,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          alignItems: centered ? 'center' : 'flex-start',
          padding: `${GAP}px ${SIDE}px ${BOTTOM_SAFE}px`,
        }}
      >
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: centered ? 'center' : 'flex-start',
            color: colors.name,
            fontFamily: `"${theme.fontDisplay}"`,
            fontWeight: display?.weight,
            fontSize: fitted.size,
            lineHeight,
            letterSpacing: uppercase ? 0 : fitted.size * -0.015,
            whiteSpace: 'nowrap',
          }}
        >
          {fitted.lines.map((line) => (
            <div key={line}>{line}</div>
          ))}
        </div>

        <div
          style={{
            display: 'flex',
            flexDirection: centered ? 'column' : 'row',
            alignItems: centered ? 'center' : 'flex-end',
            gap: centered ? 28 : 40,
          }}
        >
          <img
            src={`data:image/svg+xml;base64,${Buffer.from(qrSvg).toString('base64')}`}
            alt=""
            width={QR}
            height={QR}
          />
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: centered ? 'center' : 'flex-start',
              width: centered ? WIDTH - SIDE * 2 : WIDTH - SIDE * 2 - QR - 40,
              textAlign: centered ? 'center' : 'left',
              fontSize: 46,
              lineHeight: 1.25,
            }}
          >
            <div>{`Pide en ${host}`}</div>
            <div style={{ wordBreak: 'break-word' }}>{page}</div>
          </div>
        </div>
      </div>
    </div>,
    {
      width: WIDTH,
      height: HEIGHT,
      fonts: fonts.length > 0 ? fonts : undefined,
      headers,
    },
  )
}
