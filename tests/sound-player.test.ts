import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { playSoundEvent } from '@/lib/sound/player'
import { scheduleTones } from '@/lib/sound/tones'

vi.mock('@/lib/sound/tones', async (original) => ({
  ...(await original<typeof import('@/lib/sound/tones')>()),
  scheduleTones: vi.fn(),
}))

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'running'
      currentTime = 0
    },
  )
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('never lets another tone swallow a new order, only a repeated ring', () => {
  playSoundEvent('cancelled')
  playSoundEvent('ready')
  expect(scheduleTones).toHaveBeenCalledTimes(1)
  playSoundEvent('new_order')
  expect(scheduleTones).toHaveBeenCalledTimes(2)
  playSoundEvent('new_order')
  expect(scheduleTones).toHaveBeenCalledTimes(2)
})
