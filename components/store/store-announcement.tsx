import type { StoreTheme } from '@/types/app'

/** The merchant's one-line notice above the page; nothing until it is written. */
export function StoreAnnouncement({ theme }: { theme: StoreTheme }) {
  const text = theme.texts?.announcement
  if (!text) return null
  return (
    <p className="bg-[var(--store-primary)] px-4 py-2.5 text-center text-sm font-medium text-pretty text-[var(--store-on-primary)]">
      {text}
    </p>
  )
}
