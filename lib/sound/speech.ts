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
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = 'es-CO'
    utterance.rate = 0.95
    const voice = pickSpanishVoice(window.speechSynthesis.getVoices())
    if (voice) {
      utterance.voice = voice
      utterance.lang = voice.lang
    }
    window.speechSynthesis.speak(utterance)
  } catch {
    // No speech on this browser: stay silent.
  }
}

export function stopSpeaking(): void {
  try {
    window.speechSynthesis.cancel()
  } catch {
    // Nothing was speaking.
  }
}
