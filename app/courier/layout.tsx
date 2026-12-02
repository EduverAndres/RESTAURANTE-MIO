import { LogOutIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { BfcacheGuard } from '@/components/auth/bfcache-guard'
import { Wordmark } from '@/components/layout/site-header'
import { NotificationBell } from '@/components/notifications/notification-bell'
import { PushToggle } from '@/components/notifications/push-toggle'
import { SoundToggle } from '@/components/notifications/sound-toggle'
import { CourierPresenceProvider } from '@/components/courier/courier-presence'
import { ThemeToggle } from '@/components/theme/theme-toggle'
import { Button } from '@/components/ui/button'
import { requireRole } from '@/lib/auth'
import { APP_NAME } from '@/lib/env'
import { pushConfigured } from '@/lib/env.server'
import { SignOutForm } from '@/components/auth/sign-out-form'

export const metadata: Metadata = {
  title: {
    default: 'Mis entregas',
    template: `%s · Domiciliario · ${APP_NAME}`,
  },
}

const COURIER_LINKS = [
  { href: '/courier', label: 'Entregas' },
  { href: '/courier/ganancias', label: 'Ganancias' },
  { href: '/courier/perfil', label: 'Mi perfil' },
] as const

export default async function CourierLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const { user, profile, role } = await requireRole(
    ['courier', 'admin'],
    '/courier',
  )
  const name =
    profile?.full_name?.trim() || user.email?.split('@')[0] || 'Domiciliario'

  return (
    <>
      <BfcacheGuard />
      <div className="flex min-h-dvh flex-col">
        <header className="border-border/60 bg-background/80 sticky top-0 z-40 border-b backdrop-blur-md">
          <div className="container-page flex h-16 items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Wordmark />
              <span className="text-muted-foreground hidden text-sm sm:inline">
                Domiciliario · {name}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <PushToggle
                enabled={pushConfigured()}
                className="hidden sm:flex"
              />
              <SoundToggle compact className="hidden sm:flex" />
              <NotificationBell userId={user.id} />
              <ThemeToggle />
              <SignOutForm>
                <Button
                  type="submit"
                  variant="ghost"
                  size="sm"
                  className="rounded-pill"
                >
                  <LogOutIcon aria-hidden="true" />
                  <span className="hidden sm:inline">Cerrar sesión</span>
                </Button>
              </SignOutForm>
            </div>
          </div>
          {/* The header hides these on phones, where couriers work: alerts
              for new deliveries must be reachable there too. */}
          <div className="container-page border-border/60 flex flex-wrap items-center gap-x-6 gap-y-2 border-t py-2 sm:hidden">
            <PushToggle enabled={pushConfigured()} explainUnavailable />
            <SoundToggle compact />
          </div>
        </header>
        <nav
          aria-label="Secciones del domiciliario"
          className="border-border/60 border-b"
        >
          <ul className="container-page flex gap-1 overflow-x-auto py-2 text-sm">
            {COURIER_LINKS.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  className="rounded-pill hover:bg-muted inline-flex h-10 items-center px-4 font-medium"
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        {/* The layout owns the location switch, so sharing survives moving
            from the pool to a delivery and back (see courier-presence). */}
        <CourierPresenceProvider enabled={role === 'courier'}>
          <main className="container-page flex-1 py-8">{children}</main>
        </CourierPresenceProvider>
      </div>
    </>
  )
}
