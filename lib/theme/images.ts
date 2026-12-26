// Which images a store's theme uses and where they may come from. Pure.
//
// The logo and the cover live in two places: a `stores` column (what the
// listings, the printed QR and the search data read) and the theme, which
// wins on the store page. These helpers keep the two telling the same story.
import type { StoreTheme } from '@/types/app'

interface StoreImageColumns {
  logo_url: string | null
  cover_url: string | null
}

/** The theme with the logo and cover the page really shows filled in. */
export function withStoreImages(
  theme: StoreTheme,
  store: StoreImageColumns,
): StoreTheme {
  return {
    ...theme,
    logoUrl: theme.logoUrl ?? store.logo_url,
    banner: {
      ...theme.banner,
      imageUrl: theme.banner.imageUrl ?? store.cover_url,
    },
  }
}

/**
 * The saved theme JSON pointing at a new logo or cover, or null when the theme
 * has none of its own and the column alone decides what shows.
 */
export function overrideThemeImage(
  raw: unknown,
  kind: 'logo' | 'cover',
  url: string,
): Record<string, unknown> | null {
  const theme = raw as Partial<StoreTheme> | null
  if (kind === 'logo') return theme?.logoUrl ? { ...theme, logoUrl: url } : null
  return theme?.banner?.imageUrl
    ? { ...theme, banner: { ...theme.banner, imageUrl: url } }
    : null
}

export function themeImages(theme: StoreTheme): string[] {
  return [
    theme.logoUrl,
    theme.banner.imageUrl,
    theme.story.imageUrl,
    ...theme.experience.images.map((image) => image.url),
    ...theme.gallery.images.map((image) => image.url),
  ].filter((url) => url !== null)
}

/** Whether `url` is a file this store uploaded to its own public folder. */
export function isOwnStoreImage(
  url: string,
  storeId: string,
  supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL,
): boolean {
  try {
    // Parsing first resolves `..`, so a path cannot climb out of the folder.
    const folder = new URL(
      `/storage/v1/object/public/store-assets/${storeId}/`,
      supabaseUrl,
    )
    return new URL(url).href.startsWith(folder.href)
  } catch {
    return false
  }
}
