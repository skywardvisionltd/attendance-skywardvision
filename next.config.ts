import type { NextConfig } from "next";

/**
 * Every response carries the same policy, dashboard and public page alike.
 *
 * `'unsafe-inline'` is present for scripts and styles because Next streams its own inline bootstrap
 * and flight payloads, and the collapsed-rail script in the root layout has to run before paint. The
 * alternative — a per-request nonce with `strict-dynamic` — requires every route to render dynamically,
 * which is exactly the Cache Components prerendering this portal relies on; `docs/security-guidelines.md`
 * records that as the upgrade path rather than pretending it is not a trade-off.
 *
 * What the policy still does: nothing is loaded from a foreign origin except images, no plugin or
 * object content at all, forms can only post back to this app, no other site may frame these pages,
 * and no script can send data to an endpoint the team did not ship.
 */
const CSP = [
  "default-src 'self'",
  // React's development build reconstructs error stacks with `eval`; production does not need it
  // and does not get it.
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  // Approved profile photographs are external https links; everything else stays same-origin.
  "img-src 'self' data: blob: https:",
  // next/font self-hosts Inter at build time, so no foreign font origin is needed.
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
  "frame-src 'self'",
].join("; ");

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // The inference runtime is a native module: it `require`s a platform `.node` binding at load,
  // which a bundle cannot carry. Opted out of bundling so the server uses plain `require`, exactly
  // as `onnxruntime-node` ships it.
  serverExternalPackages: ["onnxruntime-node"],
  // The two weights are read from disk by the recognition routes, never imported as code, so the
  // tracer has no reason to look for them. Without this a serverless deployment gets the JavaScript
  // and a model directory that is not there. Scoped to `/api/face/*` rather than the whole build:
  // every other route of this portal has no business carrying 2 MB of biometric weights.
  //
  // The native half of the runtime needs the same treatment for the same reason, and this one is
  // measurable rather than theoretical: `onnxruntime-node/dist/binding.js` loads it with
  // `require(\`../bin/napi-v6/${process.platform}/${process.arch}/onnxruntime_binding.node\`)`, and an
  // interpolated path is invisible to a dependency tracer, so a traced deployment receives `dist/`
  // and fails the import while this machine, whose `node_modules` is whole, never notices. `linux/x64`
  // is what a hosted Node function is; `libonnxruntime.so.1` beside the binding is not optional.
  // The other three platforms in that directory are 250 MB of dead weight in a payload with a 250 MB
  // ceiling, so they are not listed.
  outputFileTracingIncludes: {
    "/api/face/*": [
      "./public/models/**",
      "./node_modules/onnxruntime-node/bin/napi-v6/linux/x64/**",
    ],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: CSP },
          // A shared profile page must never be kept by a proxy or a search engine.
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          // The share token is the page's only secret; it must not leak through a Referer.
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          // The scanner needs the camera; nothing else on the portal needs a device at all.
          { key: "Permissions-Policy", value: "camera=(self), geolocation=(), microphone=(), payment=(), usb=(), serial=(), display-capture=(), clipboard-write=(self)" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          // Not Cross-Origin-Embedder-Policy: approved profile photographs are third-party images and
          // would be blocked unless every host they live on sent CORP headers, which they do not.
          { key: "X-DNS-Prefetch-Control", value: "off" },
        ],
      },
      {
        // HSTS is only meaningful once the site is served over TLS; behind a proxy that header is set.
        source: "/:path*",
        has: [{ type: "header", key: "x-forwarded-proto", value: "https" }],
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        ],
      },
    ];
  },
};

export default nextConfig;
