import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { LoginForm } from '@/app/(auth)/login/login-form'
import { AUTH_ERROR_MESSAGES } from '@/lib/auth/errors'

const { signIn, resend, success } = vi.hoisted(() => ({
  signIn: vi.fn(),
  resend: vi.fn(async () => ({ ok: true })),
  success: vi.fn(),
}))
vi.mock('@/app/(auth)/actions', () => ({
  signInWithPassword: signIn,
  resendConfirmation: resend,
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success } }))
vi.mock('@/components/auth/login-success', () => ({
  useLoginSuccess: () => ({ celebrate: vi.fn() }),
}))
vi.mock('@/components/auth/oauth-buttons', () => ({ OAuthButtons: () => null }))
vi.mock('@/lib/supabase/client', () => ({}))

const RESEND = /Reenviar correo/

async function failWith(error: string) {
  signIn.mockResolvedValue({ ok: false, error })
  render(
    <LoginForm
      next="/checkout"
      callbackError={null}
      providers={{ google: false, microsoft: false, phone: false }}
      showUnavailableProviders={false}
    />,
  )
  fireEvent.change(screen.getByLabelText('Correo electrónico'), {
    target: { value: 'ana@correo.co' },
  })
  fireEvent.change(screen.getByLabelText('Contraseña'), {
    target: { value: 'secreto123' },
  })
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }))
  await waitFor(() => expect(signIn).toHaveBeenCalled())
}

beforeEach(() => vi.clearAllMocks())

it('offers another confirmation email that keeps the destination', async () => {
  await failWith(AUTH_ERROR_MESSAGES.emailNotConfirmed)
  fireEvent.click(await screen.findByRole('button', { name: RESEND }))
  await waitFor(() =>
    expect(resend).toHaveBeenCalledWith('ana@correo.co', '/checkout'),
  )
  // Conditional on purpose: it must not say whether the account exists.
  await waitFor(() =>
    expect(success).toHaveBeenCalledWith(expect.stringMatching(/^Si /)),
  )
  expect(screen.getByRole('button', { name: /Reenviar en/ })).toBeDisabled()
})

it('offers nothing for any other failure', async () => {
  await failWith(AUTH_ERROR_MESSAGES.invalidCredentials)
  expect(screen.queryByRole('button', { name: RESEND })).toBeNull()
})
