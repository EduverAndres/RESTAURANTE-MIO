import type { OrderStatus } from '@/types/app'

/**
 * What this tab answered to each new order, in flight or confirmed. The alert
 * and the board both hear the realtime echo; this tells them it is their own.
 * Outside React, so an answer still in flight survives a remount.
 */
export const ownAnswers = new Map<string, OrderStatus>()
