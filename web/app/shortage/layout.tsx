import type { Metadata } from "next";
import type { ReactNode } from "react";
import "leaflet/dist/leaflet.css";
import "./shortage.css";

export const metadata: Metadata = {
  title: "DavaKavach · Medicine shortages in Uttar Pradesh",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default function ShortageLayout({ children }: { children: ReactNode }) {
  return <div className="sh">{children}</div>;
}
