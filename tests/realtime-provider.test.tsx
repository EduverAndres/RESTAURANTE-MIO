import { act, render } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import {
  RealtimeProvider,
  useRealtimeChannel,
} from '@/components/providers/realtime-provider'

const refresh = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => {
    const channel = { on: () => channel, subscribe: () => channel }
    return { channel: () => channel, removeChannel: async () => 'ok' }
  },
}))

function Screen() {
  useRealtimeChannel({ name: 'store-orders-s1', table: 'orders' })
  return null
}

it('catches up when the tab comes back, but not without network', async () => {
  vi.useFakeTimers()
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  render(
    <RealtimeProvider>
      <Screen />
    </RealtimeProvider>,
  )
  const comeBack = () =>
    act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.advanceTimersByTimeAsync(1_000)
    })
  await comeBack()
  expect(refresh).not.toHaveBeenCalled()
  online.mockReturnValue(true)
  await comeBack()
  expect(refresh).toHaveBeenCalledTimes(1)
  vi.useRealTimers()
})
