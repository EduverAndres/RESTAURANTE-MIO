import { expectNoA11yViolations } from './axe'
import { expect, loginAs, test } from './fixtures'

test.describe('admin area', () => {
  test.use({ role: 'admin' })

  test('an admin reaches /admin/stores and sees the seeded stores', async ({
    page,
  }) => {
    await page.goto('/admin/stores')
    await expect(
      page.getByRole('heading', { level: 1, name: 'Tiendas' }),
    ).toBeVisible()
    await expect(
      page.getByRole('link', { name: 'La Parrilla del Norte' }),
    ).toBeVisible()
    await expect(page.getByRole('link', { name: 'Verde Bowl' })).toBeVisible()

    await expectNoA11yViolations(page, 'admin · stores')
  })

  test('an admin follows the deliveries in progress and opens a courier file', async ({
    page,
  }) => {
    await page.goto('/admin/domiciliarios')
    await expect(
      page.getByRole('heading', { level: 2, name: 'Domicilios en curso' }),
    ).toBeVisible()
    await expectNoA11yViolations(page, 'admin · couriers')

    // Answered like a visitor would: the banner covers the bottom rows.
    await page.getByRole('button', { name: 'Solo esenciales' }).click()
    await page
      .getByRole('region', { name: 'Perfiles' })
      .getByRole('link', { name: 'Jhon Martínez' })
      .click()
    await page.waitForURL(/\/admin\/domiciliarios\/[0-9a-f-]{36}$/)
    await expect(
      page.getByRole('heading', { level: 1, name: 'Jhon Martínez' }),
    ).toBeVisible()
    for (const name of [
      'Perfil',
      'Saldo',
      'Pedidos que lleva ahora',
      'Entregas recientes',
      'Movimientos',
      'Liquidaciones',
    ]) {
      await expect(page.getByRole('heading', { level: 2, name })).toBeVisible()
    }
    await expectNoA11yViolations(page, 'admin · courier file')
  })
})

test('a non-admin visiting /admin is redirected to the home page', async ({
  page,
}) => {
  await loginAs(page, 'merchant')
  await page.goto('/admin')
  await page.waitForURL((url) => url.pathname === '/')
})
