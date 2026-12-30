import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [
    // Writes dist/sw.js, which lets the page open with no internet. web/main.ts registers it.
    VitePWA({
      injectRegister: false,
      manifest: false,
      workbox: {
        globPatterns: ['**/*.{js,css,html,woff2}'],
        ignoreURLParametersMatching: [/^device$/, /^sign-in$/],
        navigateFallbackDenylist: [/^\/(ws|api|auth)\//],
        cleanupOutdatedCaches: true,
        // Take over at once: waiting for every tab to close left people on old versions through any number
        // of reloads. Safe because a page loads all of its scripts at the start, so an open page needs nothing more.
        skipWaiting: true,
        clientsClaim: true,
      },
    }),
  ],
  build: { target: 'es2022', rolldownOptions: { input: ['index.html', 'demo.html', 'privacy.html'] } },
  // While developing, run the server with `wrangler dev` on 8787; Vite passes everything but the site to it.
  server: { proxy: { '/ws': { target: 'ws://127.0.0.1:8787', ws: true }, '/api': 'http://127.0.0.1:8787', '/auth': 'http://127.0.0.1:8787' } },
  // Two copies of yjs in one page break it.
  resolve: { dedupe: ['yjs'] },
  // Some tests run hundreds of random stories, which takes a slow computer more than the usual 5 seconds.
  test: { include: ['tests/**/*.test.ts'], testTimeout: 30_000 },
})
