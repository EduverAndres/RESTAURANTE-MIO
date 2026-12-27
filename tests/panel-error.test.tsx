import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { PanelError } from '@/components/layout/panel-error'

const refresh = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

it('asks the server again before showing the section again', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const reset = vi.fn()
  render(<PanelError error={new Error('down')} reset={reset} />)
  fireEvent.click(screen.getByRole('button', { name: 'Intentar de nuevo' }))
  expect(refresh).toHaveBeenCalledTimes(1)
  expect(reset).toHaveBeenCalledTimes(1)
  expect(refresh.mock.invocationCallOrder[0]).toBeLessThan(
    reset.mock.invocationCallOrder[0],
  )
})
