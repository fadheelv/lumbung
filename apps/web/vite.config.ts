import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["icon.svg"],
      manifest: {
        name: "Lumbung - Kas Koperasi",
        short_name: "Lumbung",
        description: "Buku kas dan stok koperasi desa yang tetap jalan tanpa internet",
        lang: "id",
        theme_color: "#0f766e",
        background_color: "#f3f6f6",
        display: "standalone",
        start_url: "/",
        icons: [{ src: "icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any maskable" }],
      },
      workbox: {
        // App shell is cached; API calls always go to the network (data lives in IndexedDB).
        navigateFallback: "/index.html",
        globPatterns: ["**/*.{js,css,html,svg,woff2}"],
      },
    }),
  ],
  server: { proxy: { "/api": { target: "http://localhost:3000", rewrite: (p) => p.replace(/^\/api/, "") } } },
  test: { environment: "node", setupFiles: ["fake-indexeddb/auto"] },
});
