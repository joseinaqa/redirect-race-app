#!/usr/bin/env tsx
/**
 * Repro harness for the intermittent /home blank-page crash.
 *
 * Symptom: as a specific logged-in user, opening `/home` triggers some
 * redirects and then react-dom throws a bare `undefined` outside any error
 * boundary, tearing the tree down to a blank document. It only reproduces some
 * of the time, so this script reloads `/home` in a real browser over and over
 * until it catches the crash, then STOPS with the browser frozen on the broken
 * page for inspection.
 *
 * Each iteration records a request timeline (every request/response, with the
 * moment each JS chunk finishes loading and each main-frame navigation/redirect)
 * measured in ms from the navigation start. When the crash trips, the exact
 * moment the app logs `[repro] blank-page crash detected — reload suppressed`
 * (and the bare `throw undefined` that triggered it) is interleaved into that
 * timeline, so you can see what was still in flight when the tree tore down.
 *
 * Prereqs:
 *  1. Run the dev server with the auto-reload recovery disabled, so the blank
 *     page stays put instead of refreshing:
 *
 *        VITE_NO_CRASH_RELOAD=1 pnpm dev
 *
 *  2. Run this loop:
 *
 *        pnpm tsx scripts/repro-home-crash.ts
 *
 * Env knobs:
 *   BASE_URL        default http://localhost:3000
 *   TARGET_PATH     default /home
 *   MAX_ITERATIONS  default 1000
 *   SETTLE_MS       default 1500   (wait after load for redirects to finish)
 *   HEADLESS        default 0      (set 1 to hide the window; not recommended)
 *   TIMELINE_ALWAYS default 0      (set 1 to print the timeline every iteration,
 *                                   not only on the crash iteration)
 */

import { type ConsoleMessage, chromium, type Request } from 'playwright'

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000'
const TARGET_PATH = process.env.TARGET_PATH ?? '/home'
const TARGET_URL = new URL(TARGET_PATH, BASE_URL).toString()
// Pre-arm "pause on exceptions" via CDP so the bare `throw undefined` halts at
// its (source-mapped) throw site with DevTools already open — no per-run manual
// toggling, and the live call stack (gone by the time it surfaces as a bare
// pageerror) is preserved. 'uncaught' (default) skips the router's
// throw-as-control-flow redirects; 'all' breaks on those too; 'none' disables.
const PAUSE_ON_EXCEPTIONS = (process.env.PAUSE_ON_EXCEPTIONS ?? 'uncaught') as
  'none' | 'uncaught' | 'all'
// Auto-record a DevTools-Performance-equivalent trace (set PERF_TRACE=1 to do)
// and where to write it. Load the file via the Performance tab's "Load profile…".
const PERF_TRACE = process.env.PERF_TRACE === '1'
const TRACE_PATH = process.env.PERF_TRACE_PATH ?? 'perf-trace.json'

/** The console marker the app logs when the blank-page crash is caught. */
const CRASH_MARKER = '[repro] blank-page crash detected'

// Cap a promise that may never settle. When pause-on-exceptions trips, the page
// halts mid-load and pending `goto`/`evaluate` calls hang forever — this lets
// us fall through to the keep-alive and leave the browser frozen at the throw.
function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
  ])
}

// Errors captured during a single iteration. `throw undefined` surfaces via
// page.on('pageerror') (and the window 'error' listener in instrument.client).
type Captured = { source: 'pageerror' | 'console'; text: string }

// One entry in the per-iteration request timeline. `t` is ms from the moment
// the iteration's `page.goto(...)` began, so every event is comparable on a
// single clock (network, navigations, and the crash marker alike).
type TimelineEvent = {
  t: number
  kind:
    | 'req' // request issued
    | 'res' // response headers received
    | 'chunk' // a .js chunk finished downloading (the interesting case)
    | 'fail' // request failed/aborted (a torn-down tree aborts in-flight loads)
    | 'nav' // main-frame navigation committed (redirect hop)
    | 'throw' // uncaught pageerror (the bare `throw undefined`)
    | 'crash' // app logged the blank-page-crash marker
  detail: string
}

/** Is this request a built JS chunk (lazy route/component code)? */
function isJsChunk(url: string, resourceType: string): boolean {
  if (resourceType !== 'script') return false
  const path = url
  return path.endsWith('.js') || path.endsWith('.mjs')
}

/** Render the collected timeline as aligned `   123ms  KIND  detail` rows. */
function formatTimeline(events: TimelineEvent[]): string {
  return [...events]
    .sort((a, b) => a.t - b.t)
    .map((e) => {
      const time = `${String(Math.round(e.t)).padStart(6)}ms`
      const kind = e.kind.toUpperCase().padEnd(5)
      const marker = e.kind === 'crash' || e.kind === 'throw' ? '💥 ' : '   '
      return `${time}  ${marker}${kind}  ${e.detail}`
    })
    .join('\n')
}

async function main() {
  console.log(`[repro] target: ${TARGET_URL}`)

  const browser = await chromium.launch({
    headless: false,
    args: ['--auto-open-devtools-for-tabs'],
  })
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  })
  // Re-assert the token on every fresh document *before* its scripts run, so a
  // mid-run logout (a 401 that clears `auth`) doesn't leave later loads
  // unauthenticated. Only sets it when absent, so a token the app legitimately
  // refreshes isn't clobbered back to the stale one.
  const page = await context.newPage()

  // Arm pause-on-exceptions through the DevTools protocol *before* any
  // navigation, so the first crash is caught. Paired with the auto-opened
  // DevTools, execution freezes at the throw with the original router source
  // shown (mapped via the build's source maps) and the full call stack still
  // live. We never resume — freezing at the throw for inspection is the point.
  const cdp = await context.newCDPSession(page)
  if (PAUSE_ON_EXCEPTIONS !== 'none') {
    await cdp.send('Debugger.enable')
    await cdp.send('Debugger.setPauseOnExceptions', {
      state: PAUSE_ON_EXCEPTIONS,
    })
  }

  // --- Performance trace, auto-started ------------------------------------
  // The DevTools "Performance" record button is just Chromium's Tracing domain
  // with the category set below; `browser.startTracing` captures the identical
  // data. Load the written `perf-trace.json` via the Performance tab's
  // "Load profile…" button (or ui.perfetto.dev) to get the same flame chart of
  // every function that ran on the event loop — ideal for reading the ordering
  // of a redirect *race*. The `disabled-by-default-v8.cpu_profiler*` categories
  // are what produce the JS call-stack flame chart; the rest mirror what the
  // Performance panel records by default.
  //
  // NOTE: Tracing is a single-client domain — do NOT also hit record in the
  // auto-opened DevTools while this runs, or the two collide.
  if (PERF_TRACE) {
    await browser.startTracing(page, {
      categories: [
        '-*',
        'devtools.timeline',
        'v8.execute',
        'disabled-by-default-devtools.timeline',
        'disabled-by-default-devtools.timeline.frame',
        'toplevel',
        'blink.console',
        'blink.user_timing',
        'latencyInfo',
        'disabled-by-default-devtools.timeline.stack',
        'disabled-by-default-v8.cpu_profiler',
        'disabled-by-default-v8.cpu_profiler.hires',
      ],
      screenshots: true,
      path: TRACE_PATH,
    })
    console.log(`[repro] perf trace recording → ${TRACE_PATH}`)
  }

  // Flush the trace to disk exactly once — on the first crash signal (so the
  // window that tore the tree down is captured) or on Ctrl+C, whichever comes
  // first. stopTracing writes to TRACE_PATH; load it yourself in the Perfetto
  // UI (ui.perfetto.dev) or DevTools → Performance → "Load profile…".
  let traceSaved = false
  const saveTrace = async (reason: string) => {
    if (!PERF_TRACE || traceSaved) return
    traceSaved = true
    try {
      await browser.stopTracing()
      console.log(`[repro] perf trace saved → ${TRACE_PATH} (${reason})`)
    } catch (e) {
      console.error('[repro] failed to save perf trace:', e)
    }
  }
  // Under pause-on-exceptions the throw halts here *before* it surfaces as a
  // pageerror, so stop the trace when the debugger pauses.
  cdp.on('Debugger.paused', () => void saveTrace('paused at exception'))
  process.on('SIGINT', () => {
    void saveTrace('SIGINT').finally(() => process.exit(0))
  })

  // Physically seed localStorage on the origin BEFORE the first /home load, so
  // the token is already present when the app's `/auth/user/me` request fires
  // (the interceptor reads `authStorage.get()` fresh each request). We must be
  // on the origin for localStorage to be writable, so do one throwaway visit to
  // the origin root (it may bounce to login — that load isn't measured), then
  // set + verify the token. It persists across same-origin navigations, so
  // every loop iteration below is already authenticated.
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' }).catch(() => {})

  // `iterStart` is reset at the top of each iteration (just before goto); the
  // listeners below close over it so every event's `t` is ms-since-nav-start.
  // `captured`/`timeline` are likewise reset per iteration and the listeners
  // (registered once) push into the current arrays.
  let iterStart = Date.now()
  let captured: Captured[] = []
  let timeline: TimelineEvent[] = []
  // Request → ms-from-nav-start at which it was issued, so a `requestfinished`/
  // `requestfailed` can report the elapsed duration. Reset per iteration.
  let reqStart = new WeakMap<Request, number>()
  const rel = () => Date.now() - iterStart

  page.on('pageerror', (err) => {
    // For a bare `throw undefined`, err.message is typically empty / "undefined".
    captured.push({
      source: 'pageerror',
      text: `${err.name}: ${err.message}\n${err.stack ?? ''}`.trim(),
    })
    timeline.push({
      t: rel(),
      kind: 'throw',
      detail: `${err.name}: ${err.message || '<empty>'}`,
    })
    void saveTrace('pageerror')
  })
  page.on('console', (msg: ConsoleMessage) => {
    const text = msg.text()
    if (text.includes(CRASH_MARKER)) {
      // The exact moment the app caught the blank-page crash and suppressed the
      // reload — the anchor the whole timeline is meant to be read against.
      timeline.push({ t: rel(), kind: 'crash', detail: CRASH_MARKER })
      void saveTrace('crash marker')
    }
    // Our own suppression marker + any React/error-boundary noise.
    if (
      msg.type() === 'error' ||
      text.includes('[repro]') ||
      text.includes('undefined')
    ) {
      captured.push({ source: 'console', text: `[${msg.type()}] ${text}` })
    }
  })

  // Network + navigation timeline. We only record the document, scripts, and
  // fetch/xhr (the auth + redirect-driving calls); css/img/font noise is
  // dropped so the chunk-load timing stays legible.
  const TRACKED = new Set(['document', 'script', 'fetch', 'xhr'])
  page.on('request', (req) => {
    if (!TRACKED.has(req.resourceType())) return
    reqStart.set(req, rel())
    timeline.push({
      t: rel(),
      kind: 'req',
      detail: `${req.method()} ${req.resourceType()} ${req.url()}`,
    })
  })
  // Completed responses land on `requestfinished` (the last body byte received),
  // not the `response` event (headers only) — so the duration reflects the full
  // download, which is what "the time a chunk takes to load" actually means.
  page.on('requestfinished', async (req) => {
    if (!TRACKED.has(req.resourceType())) return
    const start = reqStart.get(req)
    const end = rel()
    const dur = start === undefined ? '?' : `${Math.round(end - start)}ms`
    const res = await req.response().catch(() => null)
    const status = res?.status() ?? '—'
    timeline.push({
      t: end,
      kind: isJsChunk(req.url(), req.resourceType()) ? 'chunk' : 'res',
      detail: `${status} ${req.resourceType()} ${req.url()} (${dur})`,
    })
  })
  page.on('requestfailed', (req) => {
    if (!TRACKED.has(req.resourceType())) return
    const start = reqStart.get(req)
    const end = rel()
    const dur = start === undefined ? '?' : `${Math.round(end - start)}ms`
    timeline.push({
      t: end,
      kind: 'fail',
      detail: `${req.resourceType()} ${req.url()} (${dur}) — ${req.failure()?.errorText ?? '?'}`,
    })
  })
  page.on('framenavigated', (frame) => {
    // Main-frame only — each commit is one redirect hop in the chain.
    if (frame !== page.mainFrame()) return
    timeline.push({ t: rel(), kind: 'nav', detail: frame.url() })
  })

  captured = []
  timeline = []
  reqStart = new WeakMap()
  iterStart = Date.now()

  // Both calls hang if pause-on-exceptions freezes the page mid-load, so cap
  // them and fall through to the keep-alive with the browser stopped at the
  // throw. If the crash happens after load instead, these settle normally and
  // the page pauses later while the keep-alive holds it open.
  await withTimeout(
    page.goto(TARGET_URL, { waitUntil: 'domcontentloaded' }).catch(() => null),
    15_000,
    null,
  )

  const html = await withTimeout(
    page
      .evaluate(() => document.documentElement.outerHTML.slice(0, 4000))
      .catch(() => ''),
    5_000,
    '<page paused at exception — inspect the frozen DevTools window>',
  )

  const crashAt = timeline.find((e) => e.kind === 'crash')
  const throwAt = timeline.find((e) => e.kind === 'throw')
  console.log('\n--- request timeline (t=0 at nav start) ---')
  console.log(formatTimeline(timeline))
  if (throwAt) {
    console.log(`\nbare throw caught at  ${Math.round(throwAt.t)}ms`)
  }
  if (crashAt) {
    console.log(`crash marker logged at ${Math.round(crashAt.t)}ms`)
  }

  console.log('\n--- captured errors ---')
  for (const c of captured) console.log(`• (${c.source}) ${c.text}`)
  console.log('\n--- document HTML (first 4k) ---')
  console.log(html)
  console.log('\n=================================================')
  console.log(
    '\n[repro] Browser left open on the broken page. With DevTools open and\n' +
      '        pause-on-exceptions armed, it should be stopped at the throw with\n' +
      '        the original router source shown (via source maps) and the call\n' +
      '        stack live in the Sources panel. Inspect it, then press Ctrl+C\n' +
      '        here to exit.\n',
  )
  // Keep the process (and browser) alive for inspection.
  await new Promise(() => {})
  return
}

main().catch((err) => {
  console.error('[repro] fatal:', err)
  process.exit(1)
})
