// Browser side of the status tones: one shared `AudioContext`, unlocked on
// the first user gesture, that `playSoundEvent` schedules onto.
//
// Every failure is swallowed. The toast already carries the message; the tone
// is a courtesy, and the autoplay policy or a missing API must never surface
// as an error to the person using the app.
import { useSoundPreferences } from '@/lib/sound/preferences'
import {
  scheduleTones,
  shouldPlayNow,
  toneSequenceFor,
  type SoundEvent,
} from '@/lib/sound/tones'

type AudioContextCtor = typeof AudioContext

let shared: AudioContext | null = null
// When the last event was accepted for playback, epoch milliseconds. A
// resync backfill can replay several status updates in the same tick, and
// stacked voices clip; `shouldPlayNow` keeps one tone per `MIN_GAP_MS`.
let lastPlayedAt: number | null = null

function audioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null
  const candidate =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: AudioContextCtor })
      .webkitAudioContext
  return candidate ?? null
}

function sharedContext(): AudioContext | null {
  // Safari closes contexts under memory pressure; a closed one can never be
  // resumed, so treat it as absent and create a fresh one.
  if (shared && shared.state !== 'closed') return shared
  const Ctor = audioContextCtor()
  if (!Ctor) return null
  shared = new Ctor()
  return shared
}

function resumeIfSuspended(context: AudioContext): void {
  if (context.state === 'suspended') {
    void context.resume().catch(() => undefined)
  }
}

/**
 * Creates and resumes the shared context. Meant for the first `pointerdown`
 * or `keydown` on the page: browsers only let audio start after a gesture,
 * and a context resumed once stays usable for later, gesture-less events.
 */
export function unlockAudio(): void {
  try {
    const context = sharedContext()
    if (context) resumeIfSuspended(context)
  } catch {
    // Unsupported or blocked: stay silent.
  }
}

/**
 * Whether the browser is holding sound back, usually because nobody has
 * touched the page yet. False when the device has no audio API at all: there
 * is nothing to unlock.
 */
export function audioBlocked(): boolean {
  try {
    const context = sharedContext()
    return context !== null && context.state !== 'running'
  } catch {
    return false
  }
}

/** Calls `listener` whenever `audioBlocked()` may have changed. */
export function onAudioStateChange(listener: () => void): () => void {
  try {
    const context = sharedContext()
    context?.addEventListener('statechange', listener)
    return () => context?.removeEventListener('statechange', listener)
  } catch {
    return () => {}
  }
}

/** Plays the tone sequence for `event`, if the device supports and allows it. */
export function playSoundEvent(event: SoundEvent): void {
  try {
    if (!useSoundPreferences.getState().enabled) return
    const steps = toneSequenceFor(event)
    if (steps.length === 0) return
    const now = Date.now()
    if (!shouldPlayNow(lastPlayedAt, now)) return
    const context = sharedContext()
    if (!context) return
    lastPlayedAt = now
    resumeIfSuspended(context)
    scheduleTones(context, steps, context.currentTime)
  } catch {
    // Autoplay policy or unsupported API: stay silent.
  }
}
