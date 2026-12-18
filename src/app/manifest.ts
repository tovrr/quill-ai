import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Nirlo",
    short_name: "Nirlo",
    description: "Secure control center for AI agents: cloud and local models, usage policies, routing and cost control.",
    start_url: "/agent",
    scope: "/",
    display: "standalone",
    orientation: "portrait-primary",
    background_color: "#0E1015",
    theme_color: "#EF4444",
    categories: ["productivity", "utilities"],
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      // Maskable variants: solid background + centered logo within the
      // 40% safe zone, so Android launchers can apply circular/squircle
      // masks without clipping the brand mark.
      {
        src: "/icon-maskable-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
    shortcuts: [
      {
        name: "New Chat",
        short_name: "New Chat",
        description: "Start a new conversation",
        url: "/agent",
      },
    ],
  };
}
