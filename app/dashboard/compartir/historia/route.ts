import { storyImage } from '@/components/dashboard/share/story-image'
import { requireShareKit } from '@/lib/dashboard/share-kit'
import { fetchMenu } from '@/lib/store/data'

/** The active store's story image, for its own members only. */
export async function GET(request: Request) {
  const { store, theme, logoUrl, url, qrUrl } = await requireShareKit(
    '/dashboard/compartir',
  )
  if (store.status !== 'active') return new Response(null, { status: 404 })
  // Another tab may have switched stores: never hand out the wrong one.
  if (new URL(request.url).searchParams.get('tienda') !== store.slug)
    return new Response(null, { status: 409 })

  const dishes = (await fetchMenu(store.id))
    .flatMap((category) => category.products)
    .filter((product) => product.image_url)
  const featured = theme.featured.productIds
    .map((id) => dishes.find((dish) => dish.id === id))
    .find((dish) => dish !== undefined)

  return storyImage(
    {
      name: store.name,
      theme,
      logoUrl,
      // What the merchant chose to show first, then whatever there is.
      photoUrl:
        featured?.image_url ??
        theme.banner.imageUrl ??
        store.cover_url ??
        dishes[0]?.image_url ??
        null,
      url,
      qrUrl,
    },
    // Lowercase: it replaces ImageResponse's own public, immutable default.
    // A minute, so the download reuses the image the page just drew.
    { 'cache-control': 'private, max-age=60' },
  )
}
