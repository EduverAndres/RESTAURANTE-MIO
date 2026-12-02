'use client'

import { useEffect, useRef, type ReactNode } from 'react'

const SIGN_OUT_PATH = '/auth/sign-out'
/** Signing out never waits on the browser's push service for longer. */
const PUSH_TIMEOUT_MS = 1500

/**
 * Drops this browser's push subscription and returns its endpoint, so the
 * server deletes the same one. `getRegistration` (not `ready`, which never
 * settles without a service worker) and a timeout: a slow or broken push
 * service must not hold the sign-out.
 */
async function forgetPushSubscription(): Promise<string | null> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null
  const lookup = (async () => {
    const registration = await navigator.serviceWorker.getRegistration()
    const subscription = await registration?.pushManager.getSubscription()
    if (!subscription) return null
    const endpoint = subscription.endpoint
    // The next person on this device starts without the previous account's
    // subscription, and the push toggle shows the truth.
    await subscription.unsubscribe().catch(() => false)
    return endpoint
  })().catch(() => null)
  const timeout = new Promise<null>((resolve) =>
    setTimeout(() => resolve(null), PUSH_TIMEOUT_MS),
  )
  return Promise.race([lookup, timeout])
}

/**
 * A fresh form on <body>: the one that was clicked may sit in a menu that
 * unmounts as it closes, and a detached form does not submit.
 */
function postSignOut(endpoint: string | null) {
  const form = document.createElement('form')
  form.method = 'post'
  form.action = SIGN_OUT_PATH
  if (endpoint) {
    const input = document.createElement('input')
    input.type = 'hidden'
    input.name = 'push_endpoint'
    input.value = endpoint
    form.append(input)
  }
  document.body.append(form)
  form.submit()
}

/**
 * The sign-out form, everywhere. It still works as a plain POST without
 * JavaScript; with it, it also takes this browser's push subscription along
 * so the device stops getting the account's notifications.
 */
export function SignOutForm({
  className,
  children,
}: {
  className?: string
  children: ReactNode
}) {
  const leaving = useRef(false)
  // A page restored from the back/forward cache can be signed out of again.
  useEffect(() => {
    const reset = () => {
      leaving.current = false
    }
    window.addEventListener('pageshow', reset)
    return () => window.removeEventListener('pageshow', reset)
  }, [])
  return (
    <form
      action={SIGN_OUT_PATH}
      method="post"
      className={className}
      onSubmit={(event) => {
        event.preventDefault()
        if (leaving.current) return
        leaving.current = true
        void forgetPushSubscription().then(postSignOut)
      }}
    >
      {children}
    </form>
  )
}
