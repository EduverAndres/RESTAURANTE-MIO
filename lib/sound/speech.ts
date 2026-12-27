// The device reading a message aloud, with the browser's own voices. Like
// the tones in `./player.ts`, every failure is swallowed: the screen already
// carries the message.
import { useSoundPreferences } from '@/lib/sound/preferences'

// Browsers name their neural voices like this; the rest sound robotic.
const WARM_VOICE = /natural|neural|google|enhanced|premium|mejorada/i

/** The most natural voice first, then Colombian Spanish, then any Spanish. */
export function pickSpanishVoice(
  voices: readonly SpeechSynthesisVoice[],
): SpeechSynthesisVoice | null {
  // Android reports "es_CO" where the others report "es-CO".
  const is = (prefix: string) => (voice: SpeechSynthesisVoice) =>
    voice.lang.replace('_', '-').toLowerCase().startsWith(prefix)
  const warm = voices.filter((voice) => WARM_VOICE.test(voice.name))
  return (
    warm.find(is('es-co')) ??
    warm.find(is('es-us')) ??
    warm.find(is('es')) ??
    voices.find(is('es-co')) ??
    voices.find(is('es')) ??
    null
  )
}

// Chrome loads its voices on the first request and answers with none meanwhile.
if (typeof window !== 'undefined') window.speechSynthesis?.getVoices()

/** Queues `text` to be read, if the device supports and allows it. */
export function speak(text: string): void {
  try {
    if (!useSoundPreferences.getState().enabled) return
    const voices = window.speechSynthesis.getVoices()
    const installed = voices.filter((voice) => voice.localService)
    // The natural voices usually live on a server: offline they say nothing.
    const voice = pickSpanishVoice(navigator.onLine ? voices : installed)
    const fallback = pickSpanishVoice(installed)
    say(text, voice, () => {
      if (voice && !voice.localService) say(text, fallback)
    })
  } catch {
    // No speech on this browser: stay silent.
  }
}

function say(
  text: string,
  voice: SpeechSynthesisVoice | null,
  onFailure?: () => void,
): void {
  const utterance = new SpeechSynthesisUtterance(text)
  utterance.lang = voice?.lang ?? 'es-CO'
  utterance.rate = 0.95
  if (voice) utterance.voice = voice
  utterance.onerror = ({ error }) => {
    // Those two mean someone silenced it, not that the voice failed.
    if (error !== 'canceled' && error !== 'interrupted') onFailure?.()
  }
  window.speechSynthesis.speak(utterance)
}

export function stopSpeaking(): void {
  try {
    window.speechSynthesis.cancel()
  } catch {
    // Nothing was speaking.
  }
}
