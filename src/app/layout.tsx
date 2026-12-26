import type { Metadata, Viewport } from "next";
import { Fraunces, Instrument_Serif, JetBrains_Mono, Outfit, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

const outfit = Outfit({
  variable: "--font-brand-sans",
  subsets: ["latin"],
  weight: ["700", "800", "900"],
});

const fraunces = Fraunces({
  variable: "--font-brand-serif",
  subsets: ["latin"],
  weight: ["700", "800"],
  style: ["italic"],
});

const plusJakartaSans = Plus_Jakarta_Sans({
  variable: "--font-sans",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

const instrumentSerif = Instrument_Serif({
  weight: "400",
  variable: "--font-serif",
  subsets: ["latin"],
  style: ["normal", "italic"],
});

const jetBrainsMono = JetBrains_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Twiggy Genie — AI Food Ordering Assistant",
  description: "Order food by chat. Diet, allergy and spending rules are enforced in code.",
  icons: { icon: "/nav-logo.webp", apple: "/nav-logo.webp" },
};

export const viewport: Viewport = { themeColor: "#FAF8F5" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${outfit.variable} ${fraunces.variable} ${plusJakartaSans.variable} ${instrumentSerif.variable} ${jetBrainsMono.variable} antialiased`}>
      <body>{children}</body>
    </html>
  );
}
