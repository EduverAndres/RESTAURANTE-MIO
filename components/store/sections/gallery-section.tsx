import { Reveal } from '@/components/motion/reveal'
import { GalleryGrid } from '@/components/store/sections/gallery-grid'
import { SectionShell } from '@/components/store/sections/section-shell'
import type { StoreSectionProps } from '@/components/store/storefront-context'
import { SECTION_ANCHORS } from '@/lib/store/sections'
import { themeText } from '@/lib/theme'

/**
 * Dishes, drinks and corners of the place, as an editorial mosaic the
 * visitor can open full screen. Only the merchant's own photos: with none
 * uploaded, `resolveSections` has already dropped the band.
 */
export function GallerySection({ context }: StoreSectionProps) {
  const { store, theme } = context
  const { images, title } = theme.gallery
  if (images.length === 0) return null

  return (
    <SectionShell
      id={SECTION_ANCHORS.gallery}
      eyebrow={themeText(theme, 'galleryEyebrow')}
      title={title}
      align="center"
    >
      <Reveal>
        <GalleryGrid images={images} storeName={store.name} />
      </Reveal>
    </SectionShell>
  )
}
