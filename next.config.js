const { withSentryConfig } = require('@sentry/nextjs');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // By default `next dev` in Next 16.5 writes an AGENTS.md at the repo
  // root on every startup (the options arrived in 16.3 and 16.4): a
  // managed block pointing AI coding agents at the docs bundled in
  // node_modules/next/dist/docs, plus one telling them to act on the
  // CLI's upgrade reminders (experimental.agentUpgrade below). Both
  // are off so the upgrade from 16.2 does not change what lands in a
  // working tree or who instructs agents here — CLAUDE.md is this
  // repo's agent file. Turning them on is a deliberate choice: delete
  // these two settings and commit the AGENTS.md that `next dev` then
  // generates.
  agentRules: false,
  experimental: {
    // See agentRules above. The default ('security') checks the
    // installed version against Next's security advisories during
    // `next dev` / `next build` and, when a coding agent ran the
    // command, stops it once to report the upgrade. With it off,
    // nothing prompts for security patches — watch the Next.js
    // security releases instead.
    agentUpgrade: false,
    // Bluebook contribution actions carry the saved HTML report plus a
    // score-summary image. Both are authenticated, type/size checked,
    // and immediately moved to private Storage; 16 MB covers the
    // existing 10 MB report ceiling plus a 5 MB image ceiling.
    serverActions: { bodySizeLimit: '16mb' },
    // Keep a visited page in the browser for 30 seconds. Every signed-in
    // page is rendered per request, and since Next 15 such pages are kept
    // for 0 seconds: going from Roster to Assignments and straight back
    // asked the server for Roster again. With this, a return inside 30
    // seconds shows the page at once, with no request.
    //
    // What it costs: a change made by SOMEONE ELSE (a student finishing an
    // assignment) can take up to 30 seconds to show on a page the tutor
    // has just left. The user's own changes show at once: server actions
    // that call revalidatePath / refresh clear this cache, as does
    // router.refresh(). 30 seconds was the default up to Next 14. Next
    // marks the option experimental; the supported road to the same end is
    // Cache Components (docs/upgrade-plan-2026-07.md has no entry for that
    // migration yet).
    staleTimes: { dynamic: 30 },
  },
  // React Compiler (stable in Next 16) — automatic memoization across the
  // whole app. Reduces unnecessary re-renders without manual useMemo /
  // useCallback / React.memo. See docs/architecture-plan.md §3.9.
  // Build times can be higher with this enabled (uses Babel); keep an
  // eye on CI build duration and disable if the hit becomes severe.
  reactCompiler: true,
  // mathjax-full ships Node-specific CommonJS with dynamic requires
  // (including a runtime package.json lookup). Turbopack's "collect
  // configuration" build phase executes the page module to read its
  // route exports, and bundling mathjax-full into that chunk relocates
  // those requires — the relocated paths no longer resolve and the
  // build fails with "Cannot find module
  // '/vercel/path0/.next/server/package.json'". Marking the package
  // as external keeps it in node_modules at runtime so its requires
  // resolve unchanged. Only the admin draft-preview Server Component
  // imports mathjax-full; other route chunks are unaffected.
  serverExternalPackages: ['mathjax-full'],
};

// Sentry source-map upload + auto-instrumentation. Activates only
// when SENTRY_AUTH_TOKEN is set (i.e. on Vercel deploys); local dev
// builds leave the upload step inert. See instrumentation.ts and
// instrumentation-client.ts for the runtime init.
module.exports = withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,

  // Quieter local dev. The wrapper still injects the runtime SDK
  // (which itself no-ops without a DSN) but skips upload-related
  // build steps when no auth token is present.
  silent: !process.env.SENTRY_AUTH_TOKEN,

  // Hide the source-map files from the public build output so
  // they're uploaded to Sentry but not served to the browser.
  hideSourceMaps: true,

  // Disable the bundle-size telemetry — we don't need yet another
  // outbound request from every build.
  telemetry: false,

  // Tunnel client errors through a same-origin /monitoring route to
  // sidestep ad-blockers swallowing Sentry envelopes from the
  // browser. Costs nothing if the DSN is unset (Sentry just no-ops).
  tunnelRoute: '/monitoring',
});
