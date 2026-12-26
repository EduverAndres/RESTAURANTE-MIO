import { SectionShell } from '@/components/store/sections/section-shell'
import { StoreMenu } from '@/components/store/store-menu'
import type { StoreSectionProps } from '@/components/store/storefront-context'
import { fetchMenu } from '@/lib/store/data'
import { themeText } from '@/lib/theme'

/** The anchor every hero CTA and the "Ver el menú" link point at. */
export const MENU_SECTION_ID = 'menu'

export async function MenuSection({ context }: StoreSectionProps) {
  const { store, theme, table, hours } = context
  const categories = await fetchMenu(store.id)

  return (
    <SectionShell
      id={MENU_SECTION_ID}
      eyebrow={themeText(theme, 'menuEyebrow')}
      title={themeText(theme, 'menuTitle')}
      className="pb-32"
    >
      <StoreMenu
        store={{
          id: store.id,
          slug: store.slug,
          name: store.name,
          // Outside its hours an order can still be scheduled, not at a table.
          isOpen: table ? hours.open : Boolean(store.is_open),
          minOrder: store.min_order === null ? null : Number(store.min_order),
        }}
        theme={theme}
        categories={categories}
        table={table}
      />
    </SectionShell>
  )
}
