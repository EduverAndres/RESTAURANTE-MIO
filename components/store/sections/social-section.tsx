import { SectionShell } from '@/components/store/sections/section-shell'
import { socialLinks } from '@/components/store/social-links'
import type { StoreSectionProps } from '@/components/store/storefront-context'
import { themeText } from '@/lib/theme'

/**
 * Icon links to wherever the shop actually lives. Rendered only when there is
 * at least one — `resolveSections` drops the whole band otherwise.
 */
export function SocialSection({ context }: StoreSectionProps) {
  const links = socialLinks(context.store, context.theme)
  if (links.length === 0) return null

  return (
    <SectionShell
      id="redes"
      eyebrow={themeText(context.theme, 'socialEyebrow')}
      title={themeText(context.theme, 'socialTitle')}
      align="center"
    >
      <ul className="flex flex-wrap justify-center gap-3">
        {links.map((link) => (
          <li key={link.key}>
            <a
              href={link.href}
              target="_blank"
              rel="noopener noreferrer"
              className="store-btn-outline h-12 gap-2 px-5"
            >
              {link.icon}
              {link.label}
            </a>
          </li>
        ))}
      </ul>
    </SectionShell>
  )
}
