// A server action rejects when its answer never arrives. The request may still
// have been applied, so nobody may read that it failed.
const UNCONFIRMED =
  'No pudimos confirmar si quedó hecho. Revisa tu conexión y mira cómo quedó antes de intentarlo otra vez.'

export function orUnconfirmed<T>(request: Promise<T>, error = UNCONFIRMED) {
  return request.catch(() => ({ ok: false as const, error }))
}

/** Without network Next turns a refresh into a full page load: ask first. */
export async function refreshWhenReachable(refresh: () => void) {
  const answer = await fetch('/api/health', {
    signal: AbortSignal.timeout(8_000),
  }).catch(() => null)
  if (answer?.ok) refresh()
  else setTimeout(() => refreshWhenReachable(refresh), 3_000)
}
