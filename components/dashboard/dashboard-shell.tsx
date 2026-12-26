'use client'

import {
  BarChart3Icon,
  BikeIcon,
  Building2Icon,
  CalendarClockIcon,
  ClipboardListIcon,
  FileSpreadsheetIcon,
  GiftIcon,
  LandmarkIcon,
  LayoutDashboardIcon,
  LogOutIcon,
  MegaphoneIcon,
  MenuIcon,
  PaletteIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  QrCodeIcon,
  ReceiptTextIcon,
  SettingsIcon,
  StarIcon,
  StoreIcon,
  TriangleAlertIcon,
  UsersIcon,
  UtensilsIcon,
} from 'lucide-react'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import {
  DashboardNav,
  type DashboardNavItem,
} from '@/components/dashboard/dashboard-nav'
import {
  StoreSwitcher,
  type StoreSwitcherStore,
} from '@/components/dashboard/store-switcher'
import { NewOrderAlert } from '@/components/dashboard/orders/new-order-alert'
import { ReservationsLive } from '@/components/dashboard/reservations/reservations-live'
import { initialsOf } from '@/lib/format'
import { NotificationBell } from '@/components/notifications/notification-bell'
import { PushToggle } from '@/components/notifications/push-toggle'
import { SoundToggle } from '@/components/notifications/sound-toggle'
import { ThemeToggle } from '@/components/theme/theme-toggle'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { ROLE_LABELS } from '@/lib/orders/status'
import { cn } from '@/lib/utils'
import type { UserRole } from '@/types/app'
import { SignOutForm } from '@/components/auth/sign-out-form'

const MERCHANT_ITEMS: DashboardNavItem[] = [
  { label: 'Pedidos', href: '/dashboard', icon: ReceiptTextIcon },
  { label: 'Reservas', href: '/dashboard/reservas', icon: CalendarClockIcon },
  { label: 'Menú', href: '/dashboard/menu', icon: UtensilsIcon },
  { label: 'Tienda', href: '/dashboard/store', icon: PaletteIcon },
  { label: 'Clientes', href: '/dashboard/customers', icon: UsersIcon },
  { label: 'Fidelidad', href: '/dashboard/fidelidad', icon: GiftIcon },
  { label: 'Métricas', href: '/dashboard/metrics', icon: BarChart3Icon },
  { label: 'Mesas', href: '/dashboard/tables', icon: QrCodeIcon },
  { label: 'Publicidad', href: '/dashboard/publicidad', icon: MegaphoneIcon },
  { label: 'Liquidaciones', href: '/dashboard/payouts', icon: LandmarkIcon },
  { label: 'Configuración', href: '/dashboard/settings', icon: SettingsIcon },
]

const ADMIN_ITEMS: DashboardNavItem[] = [
  { label: 'Resumen', href: '/admin', icon: LayoutDashboardIcon },
  { label: 'Tiendas', href: '/admin/stores', icon: StoreIcon },
  { label: 'Usuarios', href: '/admin/users', icon: UsersIcon },
  { label: 'Pedidos', href: '/admin/orders', icon: ReceiptTextIcon },
  { label: 'Domiciliarios', href: '/admin/domiciliarios', icon: BikeIcon },
  { label: 'Liquidaciones', href: '/admin/payouts', icon: LandmarkIcon },
  { label: 'Empresas', href: '/admin/companies', icon: Building2Icon },
  {
    label: 'Estados de cuenta',
    href: '/admin/companies/statements',
    icon: FileSpreadsheetIcon,
  },
  { label: 'Publicidad', href: '/admin/publicidad', icon: MegaphoneIcon },
  {
    label: 'Pagos sin aplicar',
    href: '/admin/payments',
    icon: TriangleAlertIcon,
  },
  { label: 'Reseñas de platos', href: '/admin/reviews', icon: StarIcon },
  { label: 'Métricas', href: '/admin/metrics', icon: ClipboardListIcon },
]

const SHELL_TITLES = {
  merchant: 'Panel del restaurante',
  admin: 'Administración',
} as const

interface DashboardShellProps {
  variant: 'merchant' | 'admin'
  appName: string
  user: { id: string; name: string; email: string; role: UserRole }
  /** Merchant variant only: stores the owner can switch between. */
  stores?: StoreSwitcherStore[]
  activeStoreId?: string
  /** Server-computed `pushConfigured()`; hides the toggle when false. */
  pushEnabled?: boolean
  /**
   * Merchant variant: whether the active store's plan includes reservations,
   * and how many requests wait for an answer.
   */
  reservations?: { included: boolean; pending: number }
  children: React.ReactNode
}

/** The panel's reservations listener already rings and toasts these. */
const RESERVATION_KINDS = ['reservation_new', 'reservation_cancelled'] as const

/** The merchant items, with the reservations entry's pill filled in. */
function merchantItems(
  reservations: DashboardShellProps['reservations'],
): DashboardNavItem[] {
  return MERCHANT_ITEMS.map((item) => {
    if (item.href !== '/dashboard/reservas' || !reservations) return item
    if (!reservations.included)
      return { ...item, badge: { label: 'Mediano', kind: 'plan' } }
    return reservations.pending > 0
      ? {
          ...item,
          badge: { label: String(reservations.pending), kind: 'count' },
        }
      : item
  })
}

function SignOutButton({
  className,
  collapsed = false,
}: {
  className?: string
  collapsed?: boolean
}) {
  return (
    <SignOutForm className={className}>
      <Button
        type="submit"
        variant="ghost"
        size="sm"
        title={collapsed ? 'Cerrar sesión' : undefined}
        className={cn(
          'rounded-control w-full gap-2',
          collapsed ? 'justify-center px-0' : 'justify-start',
        )}
      >
        <LogOutIcon aria-hidden="true" />
        <span className={cn(collapsed && 'sr-only')}>Cerrar sesión</span>
      </Button>
    </SignOutForm>
  )
}

/**
 * Remembering the choice is the whole point: a merchant who works all day in
 * Pedidos collapses the rail once and gets the width back for good. It is
 * read after mount rather than during render so the server and client markup
 * agree, and the width transition is suppressed until then so the sidebar
 * does not visibly slide on every page load.
 */
const COLLAPSED_KEY = 'dashboard:sidebar-collapsed'

function useSidebarCollapsed() {
  const [collapsed, setCollapsed] = useState(false)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(COLLAPSED_KEY) === '1')
    } catch {
      // Storage disabled; the rail simply starts expanded.
    }
    setReady(true)
  }, [])

  function toggle() {
    setCollapsed((current) => {
      const next = !current
      try {
        window.localStorage.setItem(COLLAPSED_KEY, next ? '1' : '0')
      } catch {
        // Nothing to do: the preference is a convenience, not state.
      }
      return next
    })
  }

  return { collapsed, ready, toggle }
}

export function DashboardShell({
  variant,
  appName,
  user,
  stores = [],
  activeStoreId,
  pushEnabled = false,
  reservations,
  children,
}: DashboardShellProps) {
  const [open, setOpen] = useState(false)
  const { collapsed, ready, toggle } = useSidebarCollapsed()
  const items = variant === 'admin' ? ADMIN_ITEMS : merchantItems(reservations)
  const title = SHELL_TITLES[variant]
  const switcher =
    variant === 'merchant' && stores.length > 0 ? (
      <StoreSwitcher stores={stores} activeId={activeStoreId ?? stores[0].id} />
    ) : null

  const identity = (compact = false) =>
    compact ? (
      <div className="flex justify-center">
        <Avatar className="size-9">
          <AvatarFallback
            className="bg-primary/12 text-primary-on-tint text-xs font-semibold"
            title={`${user.name} · ${ROLE_LABELS[user.role]}`}
          >
            {initialsOf(user.name)}
          </AvatarFallback>
        </Avatar>
      </div>
    ) : (
      <div className="rounded-card bg-muted/60 flex items-center gap-3 p-3">
        <Avatar className="size-9">
          <AvatarFallback className="bg-primary/12 text-primary-on-tint text-xs font-semibold">
            {initialsOf(user.name)}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{user.name}</p>
          <p className="text-muted-foreground truncate text-xs">
            {ROLE_LABELS[user.role]}
          </p>
        </div>
      </div>
    )

  return (
    <div
      className={cn(
        'min-h-dvh print:block',
        collapsed
          ? 'lg:grid lg:grid-cols-[4.5rem_1fr]'
          : 'lg:grid lg:grid-cols-[260px_1fr]',
        ready &&
          'lg:ease-out-soft lg:transition-[grid-template-columns] lg:duration-200',
      )}
    >
      <aside
        id="dashboard-sidebar"
        className="border-border/60 bg-sidebar hidden border-r lg:flex lg:flex-col print:hidden"
      >
        <div
          className={cn(
            'flex h-16 items-center',
            collapsed ? 'justify-center px-0' : 'px-5',
          )}
        >
          <Link
            href="/"
            className="font-display font-display-soft text-2xl font-semibold tracking-tight lowercase"
          >
            {collapsed ? (
              <>
                {appName.slice(0, 1)}
                <span className="sr-only">{appName.slice(1)}</span>
              </>
            ) : (
              appName
            )}
            <span className="text-brand">.</span>
          </Link>
        </div>
        {collapsed ? null : (
          <p className="text-muted-foreground px-5 pb-2 text-xs font-medium tracking-wide uppercase">
            {title}
          </p>
        )}
        <DashboardNav
          items={items}
          collapsed={collapsed}
          className={collapsed ? 'px-2' : 'px-3'}
        />
        <div className={cn('mt-auto space-y-2', collapsed ? 'p-2' : 'p-3')}>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={toggle}
            aria-expanded={!collapsed}
            aria-controls="dashboard-sidebar"
            className={cn(
              'rounded-control w-full gap-2',
              collapsed ? 'justify-center px-0' : 'justify-start',
            )}
          >
            {collapsed ? (
              <PanelLeftOpenIcon aria-hidden="true" />
            ) : (
              <PanelLeftCloseIcon aria-hidden="true" />
            )}
            <span className={cn(collapsed && 'sr-only')}>
              {collapsed ? 'Expandir menú' : 'Contraer menú'}
            </span>
          </Button>
          {identity(collapsed)}
          <SignOutButton collapsed={collapsed} />
        </div>
      </aside>

      {/* min-w-0: a wide table scrolls inside its card instead of pushing
          the whole column past the viewport. */}
      <div className="flex min-h-dvh min-w-0 flex-col">
        <header className="border-border/60 bg-background sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b px-4 sm:px-6 print:hidden">
          <div className="flex min-w-0 items-center gap-2">
            <Sheet open={open} onOpenChange={setOpen}>
              <SheetTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="rounded-pill lg:hidden"
                  aria-label="Abrir navegación"
                >
                  <MenuIcon aria-hidden="true" />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="w-80 p-0">
                <SheetHeader className="border-border/60 border-b px-5 py-4 text-left">
                  <SheetTitle className="font-display text-xl lowercase">
                    {appName}
                    <span className="text-brand">.</span>
                  </SheetTitle>
                  <SheetDescription>{title}</SheetDescription>
                </SheetHeader>
                <DashboardNav
                  items={items}
                  className="px-3 py-3"
                  onNavigate={() => setOpen(false)}
                />
                {/* The header hides these below lg: a merchant on a phone
                    had no way to turn on new-order alerts. */}
                <div className="border-border/60 space-y-3 border-t px-5 py-4">
                  <PushToggle enabled={pushEnabled} explainUnavailable />
                  <SoundToggle compact />
                </div>
                <div className="mt-auto space-y-2 p-3">
                  {identity()}
                  <SignOutButton />
                </div>
              </SheetContent>
            </Sheet>
            <span
              className={cn(
                'font-display min-w-0 truncate text-lg font-semibold lg:hidden',
                // On a phone the store's name needs the room.
                switcher && 'max-sm:hidden',
              )}
            >
              {title}
            </span>
          </div>
          <div className="flex min-w-0 items-center gap-2">
            {switcher}
            <span className="text-muted-foreground hidden text-sm lg:inline">
              {user.email}
            </span>
            <PushToggle enabled={pushEnabled} className="hidden lg:flex" />
            <SoundToggle compact className="hidden lg:flex" />
            <NotificationBell
              userId={user.id}
              quietKinds={
                variant === 'merchant' && reservations?.included
                  ? RESERVATION_KINDS
                  : undefined
              }
            />
            <ThemeToggle />
          </div>
        </header>
        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8 print:p-0">
          {variant === 'merchant' && activeStoreId ? (
            <NewOrderAlert key={activeStoreId} storeId={activeStoreId} />
          ) : null}
          {variant === 'merchant' && activeStoreId && reservations?.included ? (
            <ReservationsLive storeId={activeStoreId} />
          ) : null}
          {children}
        </main>
      </div>
    </div>
  )
}
