import 'server-only'

import { requireActiveStoreRow } from '@/lib/dashboard/store-context'
import { storeUrl } from '@/lib/site-url'
import { isStorePhotoUrl } from '@/lib/store/story-assets'
import { tableQrBase } from '@/lib/tables/qr-base'
import { resolveStoreTheme } from '@/lib/theme/resolve'

/** What the share page, the story image and the poster need of the store. */
export async function requireShareKit(next: string) {
  const { store } = await requireActiveStoreRow(next)
  const theme = resolveStoreTheme(store)
  const logoUrl = theme.logoUrl ?? store.logo_url
  const qrBase = await tableQrBase()
  return {
    store,
    theme,
    // An unknown host would print as a broken image in the middle of the code.
    logoUrl: logoUrl && isStorePhotoUrl(logoUrl) ? logoUrl : null,
    url: storeUrl(store.slug),
    qrBase,
    // The path form, like the table codes: a printed code must keep opening
    // whatever happens to the store subdomains (lib/tables/server).
    qrUrl: `${qrBase.origin}/t/${store.slug}`,
  }
}
