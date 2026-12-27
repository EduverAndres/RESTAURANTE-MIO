import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { StoreOwnerCell } from '@/components/admin/store-owner-cell'

const actions = vi.hoisted(() => ({
  linkStoreOwner: vi.fn(),
  cancelStoreInvitation: vi.fn(),
}))
vi.mock('@/app/admin/actions', () => actions)
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

const props = {
  storeId: 'store-1',
  storeName: 'Donde Javi',
  ownerName: 'Eduver',
  ownerEmail: 'admin@example.com',
  pendingEmail: null,
}

beforeEach(() => {
  actions.linkStoreOwner.mockReset()
  actions.cancelStoreInvitation.mockReset()
})

describe('StoreOwnerCell', () => {
  it('repeats the email and the store before changing anything', async () => {
    actions.linkStoreOwner.mockResolvedValue({ ok: true, outcome: 'invited' })
    render(<StoreOwnerCell {...props} />)
    fireEvent.click(
      screen.getByRole('button', { name: 'Vincular titular de Donde Javi' }),
    )

    const input = screen.getByLabelText('Correo del titular')
    fireEvent.change(input, { target: { value: 'javi@' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }))
    expect(screen.getByRole('alert').textContent).toMatch(/correo/)

    fireEvent.change(input, { target: { value: 'Javi@Example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('javi@example.com')
    expect(dialog.textContent).toContain('Donde Javi')
    expect(dialog.textContent).toMatch(/pierde el acceso/)
    expect(dialog.textContent).toMatch(/ya tiene cuenta activa/)
    expect(actions.linkStoreOwner).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Sí, vincular' }))
    await waitFor(() =>
      expect(actions.linkStoreOwner).toHaveBeenCalledWith(
        'store-1',
        'javi@example.com',
      ),
    )
  })

  it('shows the pending invitation with resend and cancel', async () => {
    actions.linkStoreOwner.mockResolvedValue({ ok: true, outcome: 'invited' })
    actions.cancelStoreInvitation.mockResolvedValue({ ok: true })
    render(<StoreOwnerCell {...props} pendingEmail="javi@example.com" />)

    expect(
      screen.getByText('Invitación enviada a javi@example.com — pendiente'),
    ).toBeTruthy()
    fireEvent.click(
      screen.getByRole('button', { name: 'Reenviar invitación de Donde Javi' }),
    )
    await waitFor(() =>
      expect(actions.linkStoreOwner).toHaveBeenCalledWith(
        'store-1',
        'javi@example.com',
      ),
    )
    const cancel = screen.getByRole('button', {
      name: 'Cancelar invitación de Donde Javi',
    }) as HTMLButtonElement
    await waitFor(() => expect(cancel.disabled).toBe(false))
    fireEvent.click(cancel)
    await waitFor(() =>
      expect(actions.cancelStoreInvitation).toHaveBeenCalledWith('store-1'),
    )
  })
})
