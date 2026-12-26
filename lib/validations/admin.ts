import { z } from 'zod'
import { USER_ROLES } from '@/lib/auth/roles'
import {
  PAYOUT_PAYMENT_METHOD_LABELS,
  type PayoutPaymentMethod,
} from '@/lib/payouts/labels'
import { PLAN_IDS } from '@/lib/plans'
import type { StoreStatus, UserRole } from '@/types/app'

export const STORE_STATUSES: readonly StoreStatus[] = [
  'pending',
  'active',
  'suspended',
]

export const storeStatusSchema = z.enum(
  STORE_STATUSES as [StoreStatus, ...StoreStatus[]],
)

export const userRoleSchema = z.enum(USER_ROLES as [UserRole, ...UserRole[]])

/** 0 to 30 %, at most one decimal, matching the merchant commission range. */
export const commissionPctSchema = z
  .number({ error: 'La comisión debe ser un número.' })
  .min(0, 'La comisión debe ser al menos 0 %.')
  .max(30, 'La comisión no puede superar 30 %.')
  .refine((value) => Math.round(value * 10) / 10 === value, {
    message: 'Usa como máximo un decimal.',
  })

/** A merchant plan and, optionally, the last day of its founder offer. */
export const storePlanSchema = z.object({
  plan: z.enum(PLAN_IDS, { error: 'Elige un plan válido.' }),
  founderUntil: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida.')
    .nullable(),
})
export type StorePlanInput = z.infer<typeof storePlanSchema>

/** Date-only string (`YYYY-MM-DD`) used for payout periods. */
export const periodDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida.')

/** How a payout was paid. Kept with it, so a claim can be answered later. */
export const payoutPaymentSchema = z.object({
  method: z.enum(
    Object.keys(PAYOUT_PAYMENT_METHOD_LABELS) as PayoutPaymentMethod[],
    'Elige cómo se pagó.',
  ),
  reference: z
    .string()
    .trim()
    .min(1, 'Escribe la referencia o el número del comprobante.')
    .max(80, 'La referencia admite máximo 80 caracteres.'),
})
