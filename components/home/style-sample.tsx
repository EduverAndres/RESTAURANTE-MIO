'use client'

import Image from 'next/image'
import { useId, useState, type CSSProperties } from 'react'
import { RangeSlider } from '@/components/marketing/range-slider'
import { Input } from '@/components/ui/input'

const photo = (id: string) =>
  `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=1200&q=80`

const POPULAR = photo('1481070555726-e2fe8357725c')
const ELEGANT = photo('1519708227418-c8fd9a32b7a2')

/** An owner types a name and slides it from popular to elegant. */
export function StyleSample({ children }: { children: React.ReactNode }) {
  const id = useId()
  const [name, setName] = useState('Tu restaurante')
  const [style, setStyle] = useState(0)
  const elegant = style > 40
  const shown = name.trim() || 'Tu restaurante'

  return (
    <div className="grid items-center gap-8 lg:grid-cols-[5fr_7fr] lg:gap-16">
      <div className="space-y-6">
        {children}
        <div className="space-y-2">
          <label htmlFor={id} className="text-small font-medium">
            Nombre de tu restaurante
          </label>
          <Input
            id={id}
            value={name}
            maxLength={20}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
            className="h-12 md:text-base"
          />
        </div>
        <RangeSlider
          label="Estilo, de popular a elegante"
          value={style}
          min={0}
          max={100}
          step={1}
          display={
            style < 34 ? 'Popular' : style < 67 ? 'Intermedio' : 'Elegante'
          }
          onChange={setStyle}
        />
      </div>

      <figure
        className="style-sample rounded-card h-[clamp(24rem,42vw,34rem)]"
        style={
          {
            '--k': style / 100,
            '--sample-from': '#f6b73c',
            '--sample-to': '#1f0509',
            '--sample-size': `clamp(2.5rem, ${Math.min(8, 72 / Math.max(shown.length, 9)).toFixed(1)}vw, 6.5rem)`,
            color: elegant ? '#f6dcc8' : '#2a0d05',
          } as CSSProperties
        }
      >
        {(['melt', 'true'] as const).map((layer) => (
          <div key={layer} className="style-sample__photo" data-layer={layer}>
            <Image
              src={POPULAR}
              alt=""
              fill
              sizes="(min-width: 1024px) 50vw, 100vw"
              className="object-cover"
            />
          </div>
        ))}
        <div className="style-sample__photo" data-elegant>
          <Image
            src={ELEGANT}
            alt=""
            fill
            sizes="(min-width: 1024px) 50vw, 100vw"
            className="object-cover"
          />
        </div>
        <p className="style-sample__name relative p-6 sm:p-8">{shown}</p>
        <figcaption className="sr-only">
          Ejemplo de portada para {shown}.
        </figcaption>
      </figure>
    </div>
  )
}
