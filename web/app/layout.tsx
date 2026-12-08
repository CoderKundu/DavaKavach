import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "DavaKavach (दवा-कवच) — Affordable Medicine Discovery",
  description: "AI reads, code decides. Affordable medicine discovery for Uttar Pradesh.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  themeColor: "#0f766e",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="hi">
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}
