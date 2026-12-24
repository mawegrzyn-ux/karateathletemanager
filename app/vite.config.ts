import { execSync } from "node:child_process";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

// Baked into the build so More.tsx can show exactly which commit is live -
// lets anyone confirm they're on the latest deploy (or spot a stale
// service-worker cache) without needing server/CI access.
function commitSha() {
  try {
    return execSync("git rev-parse --short HEAD").toString().trim();
  } catch {
    return "unknown";
  }
}

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(commitSha()),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      manifest: {
        name: "Nada Karate",
        short_name: "Nada Karate",
        description:
          "Mobile-first portal for managing karate athletes, schedules, and grades.",
        theme_color: "#dc2626",
        background_color: "#f5f5f4",
        display: "standalone",
        start_url: "/",
        scope: "/",
        icons: [
          {
            src: "/api/public/branding/icon-192.png",
            sizes: "192x192",
            type: "image/png",
          },
          {
            src: "/api/public/branding/icon-512.png",
            sizes: "512x512",
            type: "image/png",
          },
          {
            src: "/api/public/branding/icon-maskable-192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "maskable",
          },
          {
            src: "/api/public/branding/icon-maskable-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            // Never cached here: these copies are keyed by URL, and the
            // schedule's URL is the same for everyone, so after a switch
            // of profile this answered with the previous person's list.
            // offlineSchedule.ts keeps the one copy for offline use,
            // tagged with whose it is. The rule has to stay, ahead of the
            // generic /api/ one (Workbox uses the first match), or the
            // schedule lands in api-cache instead. "no-store" because the
            // browser's own cache makes a request wait, for up to 20
            // seconds, while an earlier one for the same URL hangs.
            urlPattern: ({ url }) => url.pathname === "/api/events",
            handler: "NetworkOnly",
            options: { fetchOptions: { cache: "no-store" } },
          },
          {
            urlPattern: ({ url }) => url.pathname.startsWith("/api/"),
            handler: "NetworkFirst",
            options: {
              cacheName: "api-cache",
              networkTimeoutSeconds: 5,
              cacheableResponse: { statuses: [0, 200] },
              expiration: { maxEntries: 200, maxAgeSeconds: 7 * 24 * 60 * 60 },
            },
          },
          {
            urlPattern: ({ request }) => request.destination === "image",
            handler: "CacheFirst",
            options: {
              cacheName: "image-cache",
              expiration: { maxEntries: 100, maxAgeSeconds: 30 * 24 * 60 * 60 },
            },
          },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:3001",
    },
  },
});
