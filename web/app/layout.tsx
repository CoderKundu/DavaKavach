import type { Metadata, Viewport } from "next";
import { Mukta } from "next/font/google";
import "./globals.css";

// One family for both scripts so Hindi and English sit on the same baseline
// and weight. Self-hosted by Next at build time (no runtime Google request).
const mukta = Mukta({
  subsets: ["devanagari", "latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-mukta",
  display: "swap",
});

export const metadata: Metadata = {
  title: "DavaKavach (दवा-कवच) — Affordable Medicine Discovery",
  description: "AI reads, code decides. Affordable medicine discovery for Uttar Pradesh.",
  // Patient install. /store overrides this with /store.webmanifest.
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "दवा-कवच", statusBarStyle: "default" },
  icons: { apple: "/icon-192.png" },
};

// Pinch-zoom stays on (WCAG 1.4.4): many of our users read with low vision.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0b3d91",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="hi" className={mukta.variable}>
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}
