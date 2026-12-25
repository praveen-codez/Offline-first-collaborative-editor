import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [
    // Writes dist/sw.js, which lets the page open with no internet. web/main.ts registers it.
    VitePWA({
      injectRegister: false,
      manifest: false,
      workbox: {
        ignoreURLParametersMatching: [/^device$/],
        navigateFallbackDenylist: [/^\/ws\//],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  // While developing, run the server with `wrangler dev` on 8787; Vite passes sync traffic to it.
  server: { proxy: { '/ws': { target: 'ws://127.0.0.1:8787', ws: true } } },
  // Two copies of yjs in one page break it.
  resolve: { dedupe: ['yjs'] },
  test: { include: ['tests/**/*.test.ts'] },
})
