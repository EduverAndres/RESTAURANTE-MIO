// What a store still needs before it is worth sharing. Pure.
import { parseSchedule } from '@/lib/store/hours'
import { normalizeTheme } from '@/lib/theme'
import { DEFAULT_STORE_THEME } from '@/types/app'

const MIN_PRODUCTS = 5

const LOOK = [
  'primary',
  'secondary',
  'accent',
  'background',
  'surface',
  'text',
  'fontDisplay',
  'fontBody',
] as const

export interface FirstStepsInput {
  logo_url: string | null
  cover_url: string | null
  schedule: unknown
  whatsapp_phone: string | null
  theme: unknown
  /** Available products only: a hidden dish does not fill the menu. */
  products: { image_url: string | null }[]
}

export interface FirstStep {
  label: string
  /** Straight to the control that completes the step. */
  href: string
  done: boolean
}

export function firstSteps(store: FirstStepsInput): FirstStep[] {
  const theme = normalizeTheme(store.theme)
  const { products } = store
  const withPhoto = products.filter((product) => product.image_url).length

  return [
    {
      label: 'Sube tu logo',
      href: '/dashboard/store#store-assets-title',
      done: Boolean(theme.logoUrl ?? store.logo_url),
    },
    {
      label: 'Pon una foto de portada',
      href: '/dashboard/store#store-assets-title',
      done: Boolean(theme.banner.imageUrl ?? store.cover_url),
    },
    {
      label: 'Define tu horario',
      href: '/dashboard/store#schedule-mon',
      done: Object.keys(parseSchedule(store.schedule)).length > 0,
    },
    {
      label: 'Agrega tu WhatsApp',
      href: '/dashboard/store#store-whatsapp',
      done: Boolean(store.whatsapp_phone?.trim()),
    },
    {
      label: `Ten al menos ${MIN_PRODUCTS} productos disponibles`,
      href: '/dashboard/menu',
      done: products.length >= MIN_PRODUCTS,
    },
    {
      label: 'Ponles foto a la mayoría de tus productos',
      href: '/dashboard/menu',
      done: withPhoto > products.length / 2,
    },
    {
      label: 'Elige el estilo de tu página',
      href: '/dashboard/settings',
      done: LOOK.some(
        (key) =>
          theme[key].toLowerCase() !== DEFAULT_STORE_THEME[key].toLowerCase(),
      ),
    },
  ]
}
