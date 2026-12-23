import { CheckIcon } from 'lucide-react'
import Image from 'next/image'
import { Wordmark } from '@/components/layout/site-header'
import { ThemeToggle } from '@/components/theme/theme-toggle'
import { APP_NAME } from '@/lib/env'
import { planVars } from '@/lib/marketplace/plans-of-day'

const PROOF = [
  'Pagas y sigues el pedido en la misma pantalla.',
  'Cada restaurante con su propia tienda y su carta.',
  'Sin apps que instalar.',
]

/**
 * The split screen.
 *
 * Half the window is the brand: an illustration, a line that says what this
 * place is, and three sentences of proof. The other half is the shortest
 * form we can get away with. Everything on the left is decorative or
 * supporting copy, so a narrow screen simply drops it — a phone gets the
 * form and nothing between it and the keyboard.
 */
export default function AuthLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.05fr_1fr]">
      <aside
        className="surface-plan relative isolate hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col lg:justify-between lg:gap-8 lg:overflow-hidden lg:p-12"
        style={planVars('fino')}
      >
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-0 -z-10 h-1/2"
        >
          <Image
            src="https://images.unsplash.com/photo-1519708227418-c8fd9a32b7a2?auto=format&fit=crop&w=1600&q=80"
            alt=""
            fill
            priority
            sizes="(min-width: 1024px) 52vw, 1px"
            className="mask-b-from-40% mask-b-to-90% object-cover mix-blend-lighten"
          />
        </div>
        <Wordmark className="self-start text-3xl" />
        <div className="max-w-lg space-y-6">
          <h2 className="text-display font-display font-display-soft font-semibold">
            Tu comida favorita,
            <br />a dos toques
          </h2>
          <p className="text-muted-foreground text-lead">
            Guarda tu dirección y tu método de pago una vez. Después, pedir en{' '}
            {APP_NAME} toma menos de un minuto.
          </p>
          <ul className="space-y-2.5">
            {PROOF.map((line) => (
              <li key={line} className="flex items-start gap-3 text-sm">
                <CheckIcon
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0"
                />
                <span className="text-muted-foreground">{line}</span>
              </li>
            ))}
          </ul>
        </div>
      </aside>

      <div className="flex flex-col">
        <header className="flex h-16 items-center justify-between px-5 sm:px-8">
          <Wordmark className="lg:invisible" />
          <ThemeToggle />
        </header>
        <main className="flex flex-1 items-center justify-center px-5 pb-16 sm:px-8">
          <div className="w-full max-w-md">{children}</div>
        </main>
      </div>
    </div>
  )
}
