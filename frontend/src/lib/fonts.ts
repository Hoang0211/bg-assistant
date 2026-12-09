import { Geist, Geist_Mono } from "next/font/google";

// The app's fonts, set on <html> by the root layout and by Storybook's preview, so stories show the
// same text as the app. globals.css reads them through --font-sans and --font-geist-mono.
export const geist = Geist({ subsets: ["latin"], variable: "--font-sans" });

export const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" });
