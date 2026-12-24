import 'server-only'

import sharp from 'sharp'
import { env } from '@/lib/env'
import type { ThemeFont, ThemeHeadingWeight } from '@/types/app'

const TIMEOUT_MS = 6000

/** Fixed, so no store data leaves the server and every store shares a file. */
const GLYPHS =
  ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[]_abcdefghijklmnopqrstuvwxyz|~¡¿°ªº·–—‘’“”áéíóúüñçàèìòùâêîôûäëïöÁÉÍÓÚÜÑÇÀÈÌÒÙÂÊÎÔÛÄËÏÖ'

/**
 * A theme font as Satori needs it: it reads TTF, and `next/font` only keeps
 * WOFF2. Google serves TTF to a client that does not announce WOFF2. Null
 * when it cannot be reached; the image then uses the built-in face.
 */
export async function loadThemeFont(
  font: ThemeFont,
  weight: ThemeHeadingWeight,
) {
  const available =
    font === 'Instrument Serif'
      ? 400
      : font === 'Space Grotesk'
        ? (Math.min(weight, 700) as ThemeHeadingWeight)
        : weight
  const query = `family=${encodeURIComponent(font)}:wght@${available}&text=${encodeURIComponent(GLYPHS)}`
  try {
    const css = await fetchOk(
      `https://fonts.googleapis.com/css2?${query}`,
    ).then((response) => response.text())
    const file = /src: url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/.exec(css)
    if (!file) return null
    const data = await fetchOk(file[1]).then((r) => r.arrayBuffer())
    return { name: font, data, weight: available }
  } catch (error) {
    console.error(`Failed to load the font ${font}`, error)
    return null
  }
}

/** This project's storage, which caps the size of an upload, and Unsplash. */
export function isStorePhotoUrl(value: string): boolean {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  if (url.protocol !== 'https:') return false
  if (url.host === 'images.unsplash.com') return true
  return (
    url.host === new URL(env.NEXT_PUBLIC_SUPABASE_URL).host &&
    url.pathname.startsWith('/storage/v1/object/public/')
  )
}

/**
 * A store photo cropped to an exact box, as a data URI. Re-encoding is what
 * lets Satori show WebP and phone photos that rely on EXIF rotation. Null
 * when there is no usable photo: a merchant can save any URL in the theme, so
 * only the known image hosts are ever requested.
 */
export async function loadPhoto(
  url: string | null | undefined,
  width: number,
  height: number,
): Promise<string | null> {
  if (!url || !isStorePhotoUrl(url)) return null
  try {
    const response = await fetchOk(url, { redirect: 'error' })
    const image = await sharp(Buffer.from(await response.arrayBuffer()))
      .rotate()
      .resize(width, height, { fit: 'cover', position: 'attention' })
      .png()
      .toBuffer()
    return `data:image/png;base64,${image.toString('base64')}`
  } catch (error) {
    console.error('Failed to load a photo for the story image', error)
    return null
  }
}

async function fetchOk(url: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(url, {
    cache: 'force-cache',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    ...init,
  })
  if (!response.ok) throw new Error(`${response.status} from ${url}`)
  return response
}
