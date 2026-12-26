import type { Metadata } from 'next'
import { CheckoutForm } from './checkout-form'
import { requireUser } from '@/lib/auth'
import { fetchCorporateCheckoutOption } from '@/lib/companies/server'
import { listPaymentOptions } from '@/lib/payments'
import { throwOnQueryError } from '@/lib/supabase/query-error'
import { createClient } from '@/lib/supabase/server'

export const metadata: Metadata = { title: 'Pagar' }
export const dynamic = 'force-dynamic'

export default async function CheckoutPage() {
  const { user, profile } = await requireUser('/checkout')
  const supabase = await createClient()
  const [{ data: addresses, error }, corporateOption] = await Promise.all([
    supabase
      .from('addresses')
      .select('*')
      .eq('user_id', user.id)
      .order('is_default', { ascending: false })
      .order('created_at', { ascending: false }),
    fetchCorporateCheckoutOption(),
  ])
  throwOnQueryError(error, 'checkout addresses')

  return (
    <div className="container-page py-8 lg:py-12">
      <header className="mb-6 space-y-1">
        <h1 className="text-h1 font-display font-semibold">Finalizar pedido</h1>
        <p className="text-muted-foreground text-sm text-pretty">
          Revisa la entrega, elige cómo pagar y confirma. Guardamos tus
          preferencias para la próxima vez.
        </p>
      </header>
      <CheckoutForm
        addresses={addresses ?? []}
        phone={profile?.phone ?? ''}
        paymentOptions={listPaymentOptions()}
        corporateOption={corporateOption}
      />
    </div>
  )
}
