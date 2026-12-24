import type { CSSProperties } from 'react'

/**
 * The home's cover: five plans, each with its own ground, ink, photo and type
 * voice. One family (Archivo) does all of them through its width and weight
 * axes. Copy states what the marketplace does, never a time, an opening hour
 * or a recipe no business promised (Ley 1480).
 */
export interface DayPlan {
  key: 'rapido' | 'fino' | 'pizza' | 'noche' | 'fresco'
  tab: string
  title: string
  text: string
  bg: string
  fg: string
  /** Unsplash photo id. */
  photo: string
  /** `lighten` drops a black backdrop, `melt` a white one, `cut` is a circle. */
  mode: 'normal' | 'lighten' | 'melt' | 'cut'
  width: string
  weight: number
  /** Headline size: a condensed face carries more size than a wide one. */
  size: string
}

export const DAY_PLANS: readonly DayPlan[] = [
  {
    key: 'rapido',
    tab: 'Antojo rápido',
    title: 'El hambre no espera',
    text: 'Comida rápida de los negocios de tu barrio, a domicilio o para recoger.',
    bg: '#f6b73c',
    fg: '#2a0d05',
    photo: '1481070555726-e2fe8357725c',
    mode: 'melt',
    width: '64%',
    weight: 900,
    size: 'clamp(3.75rem, 10vw, 8.75rem)',
  },
  {
    key: 'fino',
    tab: 'Cena especial',
    title: 'Esta noche se cena bien',
    text: 'Un plato bien servido, en tu casa o en la mesa del restaurante.',
    bg: '#1f0509',
    fg: '#f6dcc8',
    photo: '1519708227418-c8fd9a32b7a2',
    mode: 'lighten',
    width: '125%',
    weight: 300,
    size: 'clamp(2.25rem, 5vw, 4.5rem)',
  },
  {
    key: 'pizza',
    tab: 'Pizza para todos',
    title: 'Pide la grande',
    text: 'Para compartir en casa, o para recoger de camino.',
    bg: '#e2622e',
    fg: '#1f0801',
    photo: '1604382354936-07c5d9983bd3',
    mode: 'normal',
    width: '88%',
    weight: 800,
    size: 'clamp(3.25rem, 8vw, 7rem)',
  },
  {
    key: 'noche',
    tab: 'Plan nocturno',
    title: 'La noche también da hambre',
    text: 'Mira qué negocios están abiertos ahora y pide sin salir.',
    bg: '#0f1533',
    fg: '#f7c3b1',
    photo: '1617196034796-73dfa7b1fd56',
    mode: 'lighten',
    width: '116%',
    weight: 600,
    size: 'clamp(2.375rem, 5.2vw, 4.75rem)',
  },
  {
    key: 'fresco',
    tab: 'Algo fresco',
    title: 'Come rico, sigue ligero',
    text: 'Algo fresco de los negocios de tu zona, a domicilio o para recoger.',
    bg: '#cbdc7e',
    fg: '#12331c',
    photo: '1546069901-ba9599a7e63c',
    mode: 'cut',
    width: '100%',
    weight: 500,
    size: 'clamp(2.75rem, 6.2vw, 5.75rem)',
  },
]

/** The `--plan-*` values `plan-stage`, `plan-voice` and `surface-plan` read. */
export function planVars(key: DayPlan['key']): CSSProperties {
  const plan = DAY_PLANS.find((item) => item.key === key) ?? DAY_PLANS[0]
  return {
    '--plan-bg': plan.bg,
    '--plan-fg': plan.fg,
    '--plan-width': plan.width,
    '--plan-weight': plan.weight,
  } as CSSProperties
}

/** The plan the cover opens on, by hour of the day (0-23) in Barranquilla. */
export function planForHour(hour: number): DayPlan['key'] {
  if (hour >= 22 || hour < 4) return 'noche'
  if (hour >= 18) return 'fino'
  if (hour >= 15) return 'pizza'
  if (hour >= 11) return 'rapido'
  return 'fresco'
}

/** Hour of the day in Barranquilla; Colombia is UTC-5 all year round. */
export function barranquillaHour(now: Date): number {
  return (now.getUTCHours() + 19) % 24
}
