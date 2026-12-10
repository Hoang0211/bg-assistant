import type { Metadata } from "next";
import "./globals.css";
import { SiteHeader } from "@/components/site-header";
import { HealthBanner } from "@/features/health/components/health-banner";
import { geist, geistMono } from "@/lib/fonts";
import { cn } from "@/lib/utils";
import { Providers } from "./providers";

export const metadata: Metadata = {
  title: { default: "Board Game Assistant", template: "%s · Board Game Assistant" },
  description: "Add your board game rulebooks and ask questions about the rules.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={cn("h-full", "antialiased", geistMono.variable, "font-sans", geist.variable)}
    >
      {/* A page marked data-fill-window (the chat) gets exactly the window's height, so it
          scrolls inside itself rather than the whole page scrolling. */}
      <body className="flex min-h-full flex-col has-data-fill-window:h-full">
        <Providers>
          <SiteHeader />
          <HealthBanner />
          {/* Borders on each side mark the content column on wider screens. */}
          <main className="mx-auto min-h-0 w-full max-w-5xl flex-1 px-4 py-8 sm:border-x sm:px-8">
            {children}
          </main>
        </Providers>
      </body>
    </html>
  );
}
