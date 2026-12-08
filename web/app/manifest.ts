import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "DavaKavach Store Counter",
    short_name: "DavaKavach",
    id: "/store",
    start_url: "/store",
    scope: "/",
    display: "standalone",
    background_color: "#f4f7f5",
    theme_color: "#176451",
    icons: [
      { src: "/store-icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/store-icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
