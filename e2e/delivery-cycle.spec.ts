import type { Browser, BrowserContextOptions, Page } from '@playwright/test'
import { expectNoA11yViolations } from './axe'
import { expect, loginAs, test, type SeedRole } from './fixtures'

// The whole delivery cycle, with the three parties in their own browsers:
//
//   customer orders → restaurant accepts, prepares, marks ready → the order
//   appears in the pool → a courier (online, with a real GPS fix) takes it →
//   the customer sees who is coming → the courier picks it up → the customer
//   reads the code → a wrong code is refused with the attempts left → the
//   right code delivers → everyone sees it closed → the courier's earnings
//   list the delivery.
//
// Run once with cash and once with an online payment (the mock card), plus
// the race of two couriers tapping "Tomar pedido" on the same order.
//
// Relies on the seed: la-parrilla-del-norte (owner1), cliente1 with an
// address within the delivery radius, courier1 and courier2 approved with
// papers in date (supabase/seed.sql). Every order it creates ends delivered,
// so the run leaves no active order behind and can be repeated.

const STORE = 'la-parrilla-del-norte'

/** Near the store: geolocation is granted with a fixed, real-looking fix. */
const COURIER_CONTEXT: BrowserContextOptions = {
  permissions: ['geolocation'],
  geolocation: { latitude: 11.0109, longitude: -74.8113, accuracy: 15 },
}

test.describe.configure({ mode: 'serial' })
test.setTimeout(240_000)

/**
 * One signed-in page per role for the whole file. Logging in is rate limited
 * (10 attempts per account every 15 minutes); a fresh login per test pushed
 * the seeded merchant over it and broke the specs that run after this one.
 */
const sessions = new Map<SeedRole, Page>()

async function session(
  browser: Browser,
  role: SeedRole,
  options: BrowserContextOptions = {},
): Promise<Page> {
  const existing = sessions.get(role)
  if (existing && !existing.isClosed()) return existing
  const context = await browser.newContext({
    locale: 'es-CO',
    reducedMotion: 'reduce',
    ...options,
  })
  const page = await context.newPage()
  await loginAs(page, role)
  const essentials = page.getByRole('button', { name: 'Solo esenciales' })
  if (await essentials.isVisible().catch(() => false)) await essentials.click()
  sessions.set(role, page)
  return page
}

test.afterAll(async () => {
  await Promise.all(
    [...sessions.values()].map((page) => page.context().close()),
  )
  sessions.clear()
})

/** Places a delivery order and returns its id and short code. */
async function placeDeliveryOrder(
  customer: Page,
  payment: 'cash' | 'mock',
): Promise<{ id: string; code: string }> {
  await customer.goto(`/t/${STORE}`)
  const products = customer.getByRole('button', { name: /^Ver / })
  await expect(products.first()).toBeVisible()
  await products.first().click()
  const drawer = customer.getByRole('dialog')
  await expect(drawer).toBeVisible()
  const required = drawer.locator('fieldset', { hasText: 'Obligatorio' })
  for (let index = 0; index < (await required.count()); index += 1) {
    await required.nth(index).getByRole('radio').first().click()
  }
  await drawer.getByRole('button', { name: /^Agregar · / }).click()
  await expect(drawer).toBeHidden()

  await customer.getByRole('button', { name: /Abrir carrito/ }).click()
  await customer
    .getByRole('dialog', { name: 'Tu pedido' })
    .getByRole('link', { name: /Ir a pagar/ })
    .click()
  await customer.waitForURL('**/checkout')

  await customer.getByRole('radio', { name: /A domicilio/ }).click()
  if (payment === 'cash') {
    await customer.getByRole('radio', { name: /Efectivo/ }).click()
    await customer.getByRole('button', { name: 'Confirmar pedido' }).click()
  } else {
    await customer.getByRole('radio', { name: /Tarjeta de prueba/ }).click()
    await customer.getByRole('button', { name: /^Pagar/ }).click()
  }

  await customer.waitForURL(/\/orders\/[0-9a-f-]{36}$/)
  const id = customer.url().split('/').pop() ?? ''
  const title = await customer.title()
  const code = title.match(/#([A-Z0-9]+)/)?.[1] ?? ''
  expect(code, `no short code in "${title}"`).not.toBe('')
  return { id, code }
}

/** The restaurant takes the order from new to ready on its board. */
async function prepareOnBoard(merchant: Page, code: string) {
  await merchant.goto('/dashboard')
  const card = merchant.getByRole('article', { name: `Pedido #${code}` })
  await expect(card).toBeVisible()
  for (const step of ['Aceptar', 'Empezar a preparar', 'Marcar listo']) {
    const button = card.getByRole('button', { name: step, exact: true })
    await expect(button).toBeEnabled()
    await button.click()
  }
  // Ready and unclaimed: the board says it waits for a courier, and offers
  // the restaurant no "Salió a domicilio" over a courier's head later.
  await expect(card.getByText('Esperando domiciliario')).toBeVisible()
}

/** Goes online on /courier and waits until the server has a fresh fix. */
async function goOnline(courier: Page) {
  await courier.goto('/courier')
  const toggle = courier.getByRole('switch', { name: 'En línea' })
  if ((await toggle.getAttribute('aria-checked')) !== 'true')
    await toggle.click()
  await expect(courier.getByText(/Última ubicación enviada/)).toBeVisible({
    timeout: 30_000,
  })
}

/** Finds the order in the pool, reloading once the board catches up. */
async function poolCard(courier: Page, code: string) {
  const card = courier.getByRole('article', { name: `Pedido #${code}` })
  // A courier with deliveries in progress lands on "Mis entregas".
  const poolTab = courier.getByRole('tab', { name: /Disponibles/ })
  await expect(async () => {
    if (!(await card.isVisible())) {
      await courier.reload()
      await poolTab.click()
    }
    await expect(card).toBeVisible({ timeout: 3_000 })
  }).toPass({ timeout: 45_000 })
  return card
}

/**
 * The admin records the cash a courier handed over, so the courier's debt
 * goes back to zero. A cash delivery adds what the customer paid for the
 * food to that debt, and the cash cap stops a courier who owes too much
 * from taking more cash orders — so the cash run settles first, which is
 * also how a real courier gets back on the road.
 */
async function settleCourierDebt(browser: Browser, courierName: string) {
  const admin = await session(browser, 'admin')
  await admin.goto('/admin/domiciliarios')
  // The profiles table: the courier's name can also show up in the
  // deliveries in progress, above it.
  const profiles = admin.getByRole('region', { name: 'Perfiles' })
  const row = profiles.getByRole('row').filter({ hasText: courierName })
  await expect(row).toBeVisible()
  if (await row.getByText(/^Debe /).isVisible()) {
    await row.getByRole('button', { name: 'Registrar movimiento' }).click()
    const dialog = admin.getByRole('dialog')
    // The owed amount comes prefilled; a deposit is the default kind.
    await expect(dialog.getByLabel('Valor (COP)')).not.toHaveValue('')
    await dialog.getByLabel('Referencia').fill('Consignación e2e')
    await dialog.getByRole('button', { name: 'Registrar' }).click()
    await expect(
      admin.getByText(`Consignación de ${courierName} registrada.`),
    ).toBeVisible()
    await admin.reload()
    await expect(
      profiles
        .getByRole('row')
        .filter({ hasText: courierName })
        .getByText(/^Debe /),
    ).toHaveCount(0)
  }
}

async function runCycle(browser: Browser, payment: 'cash' | 'mock') {
  if (payment === 'cash') await settleCourierDebt(browser, 'Jhon Martínez')
  const customer = await session(browser, 'customer')
  const merchant = await session(browser, 'merchant')
  const courier = await session(browser, 'courier', COURIER_CONTEXT)

  // 1. The customer orders.
  const order = await placeDeliveryOrder(customer, payment)

  // 2-4. The restaurant accepts, prepares and marks it ready.
  await prepareOnBoard(merchant, order.code)

  // 5-6. It appears in the pool; the courier, online, takes it.
  await goOnline(courier)
  const card = await poolCard(courier, order.code)
  await expect(
    card.getByText(
      payment === 'cash'
        ? /Efectivo: cobra/
        : /Pagado en línea: no cobres nada/,
    ),
  ).toBeVisible()
  await expectNoA11yViolations(courier, `courier pool · ${payment}`)
  await card.getByRole('button', { name: 'Tomar pedido' }).click()
  await courier.waitForURL(new RegExp(`/courier/${order.id}$`))

  // The restaurant's board names the courier on the card.
  await merchant.reload()
  const boardCard = merchant.getByRole('article', {
    name: `Pedido #${order.code}`,
  })
  await expect(boardCard.getByText(/Asignado a Jhon/)).toBeVisible()
  await expect(
    boardCard.getByRole('button', { name: 'Salió a domicilio' }),
  ).toHaveCount(0)

  // 7-8. The customer sees who is coming.
  await customer.reload()
  await expect(customer.getByText(/Jhon/).first()).toBeVisible()

  // 9-10. The courier collects it; the restaurant sees it left.
  await courier.getByRole('button', { name: 'Recogí el pedido' }).click()
  await expect(courier.getByRole('button', { name: 'Entregado' })).toBeVisible()
  await merchant.reload()
  await expect(
    merchant
      .getByRole('article', { name: `Pedido #${order.code}` })
      .getByText(/Jhon va hacia el cliente/),
  ).toBeVisible()

  // 13. The customer has the handover code.
  await customer.reload()
  const codePanel = customer.locator('[aria-label^="Código de entrega:"]')
  await expect(codePanel).toBeVisible()
  const handover = ((await codePanel.textContent()) ?? '').replace(/\D/g, '')
  expect(handover).toMatch(/^\d{4}$/)
  const wrong = handover === '1357' ? '2468' : '1357'

  // 14. A wrong code is refused with the attempts left; the right one closes.
  await courier.getByRole('button', { name: 'Entregado' }).click()
  const dialog = courier.getByRole('alertdialog')
  await dialog.getByLabel('Código de entrega').fill(wrong)
  await dialog.getByRole('button', { name: 'Confirmar entrega' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Te quedan 4 intentos')
  await dialog.getByLabel('Código de entrega').fill(handover)
  await dialog.getByRole('button', { name: 'Confirmar entrega' }).click()
  await expect(dialog).toBeHidden()

  // 15-17. Delivered, for the three of them.
  await courier.reload()
  await expect(courier.getByText('Entregado').first()).toBeVisible()
  await customer.reload()
  await expect(customer.getByText('Entregado').first()).toBeVisible()
  await merchant.reload()
  await expect(merchant.getByText(/Historial de hoy/)).toBeVisible()

  // 18-20. The delivery is on the courier's earnings, once.
  await courier.goto('/courier/ganancias')
  await expect(courier.getByText(`#${order.code}`)).toHaveCount(1)
}

test('a cash delivery goes from the customer to the doorstep', async ({
  browser,
}) => {
  await runCycle(browser, 'cash')
})

test('an online-paid delivery goes through the same cycle', async ({
  browser,
}) => {
  await runCycle(browser, 'mock')
})

test('two couriers tapping the same order: exactly one gets it', async ({
  browser,
}) => {
  const customer = await session(browser, 'customer')
  const merchant = await session(browser, 'merchant')
  const first = await session(browser, 'courier', COURIER_CONTEXT)
  const second = await session(browser, 'courier2', COURIER_CONTEXT)

  const order = await placeDeliveryOrder(customer, 'mock')
  await prepareOnBoard(merchant, order.code)

  await Promise.all([goOnline(first), goOnline(second)])
  const [cardA, cardB] = await Promise.all([
    poolCard(first, order.code),
    poolCard(second, order.code),
  ])

  // Both tap at once; the claim is one conditional UPDATE in the database.
  await Promise.all([
    cardA.getByRole('button', { name: 'Tomar pedido' }).click(),
    cardB.getByRole('button', { name: 'Tomar pedido' }).click(),
  ])
  const won = await Promise.all(
    [first, second].map((page) =>
      page
        .waitForURL(new RegExp(`/courier/${order.id}$`), { timeout: 15_000 })
        .then(() => true)
        .catch(() => false),
    ),
  )
  expect(won.filter(Boolean)).toHaveLength(1)

  // Close the order so the run can be repeated: the winner delivers it.
  const winner = won[0] ? first : second
  await winner.getByRole('button', { name: 'Recogí el pedido' }).click()
  await customer.reload()
  const handover = (
    (await customer
      .locator('[aria-label^="Código de entrega:"]')
      .textContent()) ?? ''
  ).replace(/\D/g, '')
  await winner.getByRole('button', { name: 'Entregado' }).click()
  const dialog = winner.getByRole('alertdialog')
  await dialog.getByLabel('Código de entrega').fill(handover)
  await dialog.getByRole('button', { name: 'Confirmar entrega' }).click()
  await expect(dialog).toBeHidden()
})
