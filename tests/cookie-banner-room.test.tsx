import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { CookieBanner } from '@/components/legal/cookie-banner'

// The banner is fixed over the page on a phone. The gate page makes room for
// it while it is up; both sides must agree on the attribute.
it('leaves room under the acceptance button while the banner is up', () => {
  render(<CookieBanner />)
  expect(document.querySelector('[data-cookie-banner]')).toBeVisible()
  const page = readFileSync(
    join(__dirname, '../app/(auth)/aceptar-politicas/page.tsx'),
    'utf8',
  )
  expect(page).toContain('max-md:in-[body:has([data-cookie-banner])]:pb-96')
})
