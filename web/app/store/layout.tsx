import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./store.css";

export const metadata: Metadata = {
  title: "DavaKavach Store Counter",
  manifest: "/store.webmanifest",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default function StoreLayout({ children }: { children: ReactNode }) {
  return <div className="store-container">{children}</div>;
}
