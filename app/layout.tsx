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
        <meta name="theme-color" content="#050710" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/* v3 "Constitution Ink" (see app/globals.css): Newsreader serif display
            + Inter sans body — exactly the two faces the constitution document
            itself uses (public/atlas-core-constitution.html). Loaded as variable
            ranges where the face supports them, because the deck's type scale
            uses in-between weights (400/500/600/700) that static cuts would
            snap to the nearest neighbour. */}
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Newsreader:ital,opsz,wght@0,6..72,300..600;1,6..72,400..500&family=Inter:wght@400..700&display=swap" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
      </head>
      <body className="h-full">
        {/* The command deck's --deck-* tokens now define a real ink palette —
            see app/globals.css (v3 "Constitution Ink"). Light is NOT the
            default any more: the whole app is the constitution document's
            dark register. Forced "light" here only means "no .dark variant":
            the :root palette itself is ink, so there is still one considered
            palette and the toggle stays out of the sidebar until a second
            palette gets the same design attention. */}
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
