import type { Lang } from "@/lib/useLang";

/** WhatsApp share link for a pickup token, so family can collect the medicine. */
export function whatsappTokenUrl(
  lang: Lang,
  t: { token: string; store: string; address?: string | null; until?: string; directions?: string }
): string {
  const lines =
    lang === "hi"
      ? [
          `दवा-कवच टोकन: ${t.token}`,
          `दुकान: ${t.store}${t.address ? `, ${t.address}` : ""}`,
          t.until ? `${t.until} तक दवा लें।` : "",
          "काउंटर पर यह टोकन दिखाएँ।",
          t.directions ? `रास्ता: ${t.directions}` : "",
        ]
      : [
          `DavaKavach token: ${t.token}`,
          `Store: ${t.store}${t.address ? `, ${t.address}` : ""}`,
          t.until ? `Pick up by ${t.until}.` : "",
          "Show this token at the counter.",
          t.directions ? `Directions: ${t.directions}` : "",
        ];
  return `https://wa.me/?text=${encodeURIComponent(lines.filter(Boolean).join("\n"))}`;
}
