import 'server-only'

import { formatAddressLine } from '@/lib/courier/orders'
import { fetchAddressesById } from '@/lib/courier/server'
import { logger } from '@/lib/log/logger'
import type { DeliveryContact } from '@/lib/orders/kanban'
import { createClient } from '@/lib/supabase/server'

/**
 * Who to deliver to, by order id, for the deliveries the store may be
 * carrying itself: accepted, still open and with no Cerquita courier.
 *
 * Addresses are owner-only under RLS and are read with the service role, so
 * only the ids of orders this query proved to belong to a store of the
 * signed-in user ever reach that read.
 */
export async function fetchDeliveryContacts(
  storeId: string,
): Promise<Map<string, DeliveryContact>> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return new Map()

  const { data, error } = await supabase
    .from('orders')
    .select(
      'id, address_id, customer:profiles!orders_customer_id_fkey(phone), stores!inner(owner_id)',
    )
    .eq('store_id', storeId)
    .eq('stores.owner_id', user.id)
    .eq('type', 'delivery')
    .is('courier_id', null)
    .in('status', ['accepted', 'preparing', 'ready', 'picked_up'])
  // The kitchen can work without contacts, not without its orders.
  if (error) {
    logger.error('orders.delivery_contacts.load_failed', { storeId }, error)
    return new Map()
  }

  const orders = data ?? []
  const addresses = await fetchAddressesById(
    orders.map((order) => order.address_id),
  )
  return new Map(
    orders.map((order) => {
      const address = addresses.get(order.address_id ?? '') ?? null
      const line = formatAddressLine(address)
      return [
        order.id,
        {
          phone: order.customer?.phone ?? null,
          address: line && address?.label ? `${address.label}: ${line}` : line,
        },
      ]
    }),
  )
}
