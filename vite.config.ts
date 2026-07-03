import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import { nitro } from 'nitro/vite'

export default defineConfig({
  server: {
    port: 3000,
  },
  // Emit source maps for the (still minified) production build. This does NOT
  // de-minify — the JS stays byte-identical apart from a trailing
  // `//# sourceMappingURL=` comment — so the crash still reproduces, but the
  // minified frames map back to the original router `src/*.ts` in DevTools.
  // Chromium only fetches/applies these while DevTools is open (see
  // scripts/repro-home-crash.ts, which launches with devtools + pause-on-throw).
  build: {
    sourcemap: true,
  },
  resolve: {
    tsconfigPaths: true,
  },
  plugins: [tanstackStart({ srcDirectory: 'src' }), viteReact(), nitro()],
})
