import type { Metadata } from "next";
import "./globals.css";
import { ThemeProvider } from "@/components/theme-provider";
import { ToastProvider } from "@/components/ui/toast";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { RegisterServiceWorker } from "@/components/pwa/register-service-worker";

export const metadata: Metadata = {
  title: "Atlas Universe",
  description: "Two constitutions, one discipline — governed investment dashboards for Atlas Core and Silicon Brick Road",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Atlas Universe",
  },
  other: {
    "mobile-web-app-capable": "yes",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full" suppressHydrationWarning>
      <head>
        <meta name="theme-color" content="#dfaf4b" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/* One typeface app-wide (see app/globals.css's --font-interface) — Manrope is the
            real web font behind it; Aptos leads the CSS stack for devices that already have
            it installed, and Manrope is what everyone else actually renders. Loaded as a
            variable-weight range (200..800), not a fixed list, because the deck's type scale
            uses in-between weights (520, 650, 680, 720…) that a handful of static cuts would
            otherwise snap to the nearest neighbour. Fraunces and IBM Plex Mono are no longer
            used anywhere in the app now that every --font-* alias resolves to --font-interface. */}
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Manrope:wght@200..800&display=swap" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
      </head>
      <body className="h-full">
        {/* The command deck's --deck-* tokens now define a real light (porcelain/premium)
            palette — see app/globals.css. Light is the deliberate default: an "iOS private
            bank" register reads as airy and light, not as a dark console. Forced (not just
            default) for the same reason dark was forced before: there is still only one
            considered palette, and the toggle stays out of the sidebar until a dark palette
            gets the same design attention. */}
        <ThemeProvider
          attribute="class"
          defaultTheme="light"
          forcedTheme="light"
          enableSystem={false}
          disableTransitionOnChange
        >
          <ToastProvider>
            {children}
            <SpeedInsights />
            <RegisterServiceWorker />
          </ToastProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
