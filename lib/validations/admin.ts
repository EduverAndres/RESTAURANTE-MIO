import { z } from 'zod'
import { USER_ROLES } from '@/lib/auth/roles'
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

/** Whole pesos; the same limits `platform_settings` checks. */
const feeSchema = (label: string, max: number) => {
  const error = `${label} debe ser un valor entero entre $0 y $${max.toLocaleString('es-CO')}.`
  return z.number({ error }).int(error).min(0, error).max(max, error)
}

export const MAX_SERVICE_FEE = 10_000
export const MAX_COURIER_FEE = 5_000

/** What the platform charges per order and per delivery. 0 turns it off. */
export const platformFeesSchema = z.object({
  serviceFee: feeSchema('La tarifa de servicio', MAX_SERVICE_FEE),
  courierFee: feeSchema('La tarifa por entrega', MAX_COURIER_FEE),
})
export type PlatformFees = z.infer<typeof platformFeesSchema>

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
