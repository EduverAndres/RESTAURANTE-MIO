import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import CompaniesPage from '@/app/(marketing)/empresas/page'
import sitemap from '@/app/sitemap'
import {
  AudienceSection,
  MerchantSection,
} from '@/components/home/home-sections'
import { HomeHero } from '@/components/home/home-hero'
import { MarketingNav } from '@/components/layout/marketing-nav'
import { SiteFooter } from '@/components/layout/site-footer'
import { DesktopNav, MobileMenu } from '@/components/layout/site-nav'
import { ForRestaurants } from '@/components/marketing/for-restaurants'
import { MerchantFeatures } from '@/components/marketing/merchant-features'

const flag = vi.hoisted(() => ({ on: false }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/env', () => ({ APP_NAME: 'Cerquita', env: {} }))
vi.mock('@/lib/env.server', () => ({
  corporateAccountsEnabled: () => flag.on,
}))
vi.mock('@/lib/payments', () => ({ listPaymentOptions: () => [] }))
vi.mock('@/lib/site-url', () => ({ siteUrl: () => 'https://tienda.app' }))
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({}),
  notFound: () => {
    throw new Error('not found')
  },
}))
vi.mock('@/components/home/address-picker', () => ({
  AddressPicker: () => null,
}))
vi.mock('@/components/home/search-box', () => ({ SearchBox: () => null }))
vi.mock('@/components/marketing/board-demo', () => ({ BoardDemo: () => null }))
vi.mock('@/components/a11y/accessibility-menu', () => ({
  AccessibilityMenu: () => null,
}))
vi.mock('@/components/theme/theme-toggle', () => ({ ThemeToggle: () => null }))

afterEach(cleanup)

const PLACES = {
  footer: () => <SiteFooter />,
  header: () => <DesktopNav companies={flag.on} />,
  menu: () => <MobileMenu signedIn companies={flag.on} />,
  'marketing header': () => <MarketingNav companies={flag.on} />,
  hero: () => (
    <HomeHero location={null} initialPlan="rapido" companies={flag.on} />
  ),
  'home audiences': () => <AudienceSection />,
  'home restaurants': () => <MerchantSection />,
  'merchant features': () => <MerchantFeatures />,
  'merchant promise': () => <ForRestaurants demoSlug={null} />,
}

it.each(Object.entries(PLACES))(
  'the %s speaks of companies only when their accounts are on',
  (_, place) => {
    const text = () => {
      render(place())
      const menu = screen.queryByRole('button', { name: 'Abrir menú' })
      if (menu) fireEvent.click(menu)
      return document.body.textContent
    }
    flag.on = false
    expect(text()).not.toMatch(/empresa/i)
    cleanup()
    flag.on = true
    expect(text()).toMatch(/empresa/i)
  },
)

it('serves and lists the companies page only when they are on', async () => {
  const listed = async () => (await sitemap()).map(({ url }) => url)
  const page = 'https://tienda.app/empresas'
  flag.on = false
  expect(() => CompaniesPage()).toThrow('not found')
  expect(await listed()).not.toContain(page)
  flag.on = true
  expect(() => CompaniesPage()).not.toThrow()
  expect(await listed()).toContain(page)
})
