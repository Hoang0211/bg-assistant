import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { SiteHeader } from "@/components/site-header";
import { HealthBanner } from "@/features/health/components/health-banner";
import { cn } from "@/lib/utils";
import { Providers } from "./providers";

const geist = Geist({ subsets: ["latin"], variable: "--font-sans" });

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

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
      <body className="flex min-h-full flex-col">
        <Providers>
          <SiteHeader />
          <HealthBanner />
          {/* Borders on each side mark the content column on wider screens. */}
          <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:border-x sm:px-8">
            {children}
          </main>
        </Providers>
      </body>
    </html>
  );
}
