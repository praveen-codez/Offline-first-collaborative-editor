import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

/**
 * Writes dist/_headers, which Cloudflare puts on every file of the site. The scripts written into the pages are
 * allowed by their hashes, worked out here from what was built, so that a change to one cannot be forgotten.
 */
function securityHeaders(): Plugin {
  let out = ''
  return {
    name: 'security-headers',
    apply: 'build',
    configResolved: (config) => void (out = resolve(config.root, config.build.outDir)),
    closeBundle() {
      const hashes = new Set<string>()
      for (const page of readdirSync(out).filter((name) => name.endsWith('.html'))) {
        for (const [, script] of readFileSync(join(out, page), 'utf8').matchAll(/<script>([\s\S]*?)<\/script>/g)) {
          // A browser reads CRLF, which git writes on Windows, as LF before it works out the hash.
          hashes.add(`'sha256-${createHash('sha256').update(script!.replace(/\r\n?/g, '\n')).digest('base64')}'`)
        }
      }
      const policy = [
        "default-src 'self'",
        // 'wasm-unsafe-eval' lets the spelling and grammar engine run. It does not allow eval of JavaScript.
        `script-src 'self' 'wasm-unsafe-eval' ${[...hashes].join(' ')}`,
        "style-src 'self' 'unsafe-inline'", // the editor writes styles of its own into the page
        "img-src 'self' data:",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'self'", // no other site may frame it; the tour is our own frame
      ].join('; ')
      writeFileSync(join(out, '_headers'), `/*\n  Content-Security-Policy: ${policy}\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: same-origin\n`)
    },
  }
}

export default defineConfig({
  plugins: [
    securityHeaders(),
    // Writes dist/sw.js, which lets the page open with no internet. web/main.ts registers it.
    VitePWA({
      injectRegister: false,
      // Lets browsers install the site as an app. The colours are --bar and --desk of the light theme in
      // web/styles/tokens.css, for the moment before the page is there; web/theme.ts then sets the real one.
      manifest: {
        id: '/',
        name: 'Variorum',
        short_name: 'Variorum',
        description: 'Write together, with or without internet.',
        lang: 'en',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        theme_color: '#3b1a45',
        background_color: '#e6eaef',
        categories: ['productivity'],
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }, // Android cuts it to its own shape
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,woff2}'],
        ignoreURLParametersMatching: [/^device$/, /^sign-in$/],
        navigateFallbackDenylist: [/^\/(ws|api|auth|p)\//], // public pages come from the server, not the app
        cleanupOutdatedCaches: true,
        // The spelling and grammar engine is too large to fetch with the app. web/writing.ts puts it into this cache,
        // and it is served from there from then on, also without internet. A new harper.js has a new file name.
        runtimeCaching: [{
          urlPattern: /\/assets\/harper_wasm[^/]*\.wasm$/,
          handler: 'CacheFirst',
          options: { cacheName: 'writing-engine', expiration: { maxEntries: 1, purgeOnQuotaError: true } },
        }],
        // Take over at once: waiting for every tab to close left people on old versions through any number
        // of reloads. A page loads all of its scripts at the start, except the writing check's worker, which then
        // says "Reload to check".
        skipWaiting: true,
        clientsClaim: true,
      },
    }),
  ],
  build: { target: 'es2022', rolldownOptions: { input: ['index.html', 'demo.html', 'privacy.html'] } },
  worker: { format: 'es' },
  // The download's progress is counted against the engine's size.
  define: { __ENGINE_BYTES__: statSync(new URL('node_modules/harper.js/dist/harper_wasm_bg.wasm', import.meta.url)).size },
  // While developing, run the server with `wrangler dev` on 8787; Vite passes everything but the site to it.
  server: { proxy: { '/ws': { target: 'ws://127.0.0.1:8787', ws: true }, '/api': 'http://127.0.0.1:8787', '/auth': 'http://127.0.0.1:8787', '/p/': 'http://127.0.0.1:8787' } },
  // Two copies of yjs in one page break it.
  resolve: { dedupe: ['yjs'] },
  // Some tests run hundreds of random stories, which takes a slow computer more than the usual 5 seconds.
  test: { include: ['tests/**/*.test.ts'], testTimeout: 30_000 },
})
