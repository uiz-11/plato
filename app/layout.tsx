import type { Metadata } from "next"
import { Geist, Geist_Mono } from "next/font/google"

import "./globals.css"
import { ThemeProvider } from "@/components/theme-provider"
import { Toaster } from "@/components/ui/sonner"
import { CoverProvider } from "@/components/plato/cover/cover"
import { SwipeBack } from "@/components/plato/swipe-back"
import { LanguageProvider } from "@/components/plato/words"
import { htmlLang } from "@/lib/words/lang"
import { getLanguage } from "@/lib/words/saved"
import { cn } from "@/lib/utils"

const geist = Geist({ subsets: ["latin"], variable: "--font-geist-sans" })

const fontMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
})

export const metadata: Metadata = {
  title: "Plato",
}

// The saved language is read for every request, so the build never fixes one
// into a page it prerenders, such as /_not-found, and opens no database (v2.1 D9).
export const dynamic = "force-dynamic"

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const language = getLanguage()
  return (
    <html
      lang={htmlLang(language)}
      data-language={language}
      suppressHydrationWarning
      className={cn(
        "antialiased",
        fontMono.variable,
        "font-sans",
        geist.variable
      )}
    >
      <body>
        <LanguageProvider language={language}>
          <ThemeProvider>
            <CoverProvider>{children}</CoverProvider>
            <SwipeBack />
            {/* Top centre, clear of the phone tabs (WF-B2). */}
            <Toaster position="top-center" />
          </ThemeProvider>
        </LanguageProvider>
      </body>
    </html>
  )
}
