// The device reading a message aloud, with the browser's own voices. Like
// the tones in `./player.ts`, every failure is swallowed: the screen already
// carries the message.
import { useSoundPreferences } from '@/lib/sound/preferences'

/** Colombian Spanish when the device has it, otherwise any Spanish. */
export function pickSpanishVoice(
  voices: readonly SpeechSynthesisVoice[],
): SpeechSynthesisVoice | null {
  // Android reports "es_CO" where the others report "es-CO".
  const is = (prefix: string) => (voice: SpeechSynthesisVoice) =>
    voice.lang.replace('_', '-').toLowerCase().startsWith(prefix)
  return voices.find(is('es-co')) ?? voices.find(is('es')) ?? null
}

/** Queues `text` to be read, if the device supports and allows it. */
export function speak(text: string): void {
  try {
    if (!useSoundPreferences.getState().enabled) return
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = 'es-CO'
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
