import type { Metadata, Viewport } from 'next'
import {
  Archivo,
  DM_Sans,
  Fraunces,
  Geist,
  Instrument_Serif,
  Inter,
  Playfair_Display,
  Space_Grotesk,
} from 'next/font/google'
import { AccessibilityAttributes } from '@/components/a11y/accessibility-attributes'
import { CookieBanner } from '@/components/legal/cookie-banner'
import { RealtimeProvider } from '@/components/providers/realtime-provider'
import { InstallPrompt } from '@/components/pwa/install-prompt'
import { ReferralClaimer } from '@/components/referrals/referral-claimer'
import { ServiceWorkerRegister } from '@/components/pwa/sw-register'
import { SoundUnlock } from '@/components/sound/sound-unlock'
import { ThemeProvider } from '@/components/theme/theme-provider'
import { LoginSuccessHost } from '@/components/auth/login-success'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { accessibilityPreferencesScript } from '@/lib/a11y/preferences'
import { APP_NAME } from '@/lib/env'
import { siteUrl } from '@/lib/site-url'
import './globals.css'

// The platform's one typeface. The width axis is what lets a single family go
// from a condensed food-stall poster to a wide, light dinner menu.
const archivo = Archivo({
  variable: '--font-archivo',
  subsets: ['latin'],
  display: 'swap',
  axes: ['wdth'],
})

// The theme faces are only reached when a merchant picks them, so they are
// declared but not preloaded: the browser fetches a file only when a
// storefront actually renders text in that family.
const fraunces = Fraunces({
  variable: '--font-fraunces',
  subsets: ['latin'],
  display: 'swap',
  axes: ['opsz', 'SOFT'],
  preload: false,
})

const inter = Inter({
  variable: '--font-inter',
  subsets: ['latin'],
  display: 'swap',
  preload: false,
})

const instrumentSerif = Instrument_Serif({
  variable: '--font-instrument-serif',
  subsets: ['latin'],
  weight: '400',
  // The italic sets the storefront's quotes and slogans; like the roman it is
  // only downloaded when a page renders text in it.
  style: ['normal', 'italic'],
  display: 'swap',
  preload: false,
})

const playfairDisplay = Playfair_Display({
  variable: '--font-playfair-display',
  subsets: ['latin'],
  display: 'swap',
  preload: false,
})

const geist = Geist({
  variable: '--font-geist',
  subsets: ['latin'],
  display: 'swap',
  preload: false,
})

const dmSans = DM_Sans({
  variable: '--font-dm-sans',
  subsets: ['latin'],
  display: 'swap',
  preload: false,
})

const spaceGrotesk = Space_Grotesk({
  variable: '--font-space-grotesk',
  subsets: ['latin'],
  display: 'swap',
  preload: false,
})

const THEME_FONT_VARIABLES = [
  fraunces.variable,
  inter.variable,
  instrumentSerif.variable,
  playfairDisplay.variable,
  geist.variable,
  dmSans.variable,
  spaceGrotesk.variable,
].join(' ')

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: {
    default: `${APP_NAME} · Pide a los negocios de tu barrio en Barranquilla`,
    template: `%s · ${APP_NAME}`,
  },
  description:
    'Restaurantes, panaderías y tiendas de Barranquilla, con su propia marca. Pide a domicilio, para recoger o desde la mesa, y sigue tu pedido en vivo.',
  applicationName: APP_NAME,
  openGraph: {
    siteName: APP_NAME,
    locale: 'es_CO',
    type: 'website',
  },
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180' }],
  },
  appleWebApp: {
    capable: true,
    title: APP_NAME,
    statusBarStyle: 'default',
  },
}

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#FFFFFF' },
    { media: '(prefers-color-scheme: dark)', color: '#0E0D0B' },
  ],
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
}

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="es"
      suppressHydrationWarning
      className={`${THEME_FONT_VARIABLES} ${archivo.variable}`}
    >
      <head>
        {/*
          Stamps data-text-size / data-contrast / data-motion on <html> before
          first paint, so a customer who chose extra-large text or high
          contrast never sees a frame of the default. It writes data-*
          attributes only; next-themes owns `class` on the same element.
        */}
        {/* Fixed, self-contained source; no user input reaches it. */}
        <script
          dangerouslySetInnerHTML={{ __html: accessibilityPreferencesScript() }}
        />
      </head>
      <body className="font-sans">
        <AccessibilityAttributes />
        <ThemeProvider>
          {/*
            Realtime consumers live under (protected), /dashboard, /courier and
            the public storefront, so the root layout is the narrowest shell
            that covers them all. It is a client boundary that only passes
            `children` through: the pages below stay server components.
          */}
          <RealtimeProvider>
            <TooltipProvider delayDuration={200}>{children}</TooltipProvider>
          </RealtimeProvider>
          <Toaster />
          <LoginSuccessHost />
          <CookieBanner />
          <InstallPrompt />
          <ServiceWorkerRegister />
          <SoundUnlock />
          <ReferralClaimer />
        </ThemeProvider>
      </body>
    </html>
  )
}
