"use client";

import type { CSSProperties } from "react";

/**
 * Last-resort screen for a failure in the root layout itself — the only case `error.tsx` cannot
 * catch. Next renders this file as a whole document of its own, replacing the root layout, which
 * means `globals.css`, the Tailwind utilities derived from it and the next/font Inter family never
 * reach it. So every colour here is written out by hand, in the same brand values the tokens hold
 * (navy `#101727`, surface `#ffffff`, cyan `#0196C8`), and the font stack names Inter first and
 * then falls back to the system UI, because the self-hosted family is not registered in this
 * document. This is the one screen where raw hex is acceptable — the tokens are unreachable.
 */
const body: CSSProperties = {
  margin: 0,
  minHeight: "100dvh",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: 24,
  padding: "48px 20px",
  background: "#101727",
  color: "#ffffff",
  fontFamily: "Inter, ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif",
  textAlign: "center",
  WebkitFontSmoothing: "antialiased",
};

const column: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: 16,
  maxWidth: 460,
};

const rule: CSSProperties = {
  display: "block",
  width: 48,
  height: 2,
  border: 0,
  borderRadius: 999,
  background: "#0196C8",
};

const heading: CSSProperties = {
  margin: 0,
  fontSize: 24,
  fontWeight: 600,
  letterSpacing: "-0.015em",
  lineHeight: 1.25,
};

const copy: CSSProperties = {
  margin: 0,
  fontSize: 15,
  lineHeight: 1.6,
  color: "rgba(255, 255, 255, 0.72)",
};

const digest: CSSProperties = {
  margin: 0,
  fontSize: 13,
  fontVariantNumeric: "tabular-nums",
  color: "rgba(255, 255, 255, 0.55)",
};

const actions: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  justifyContent: "center",
  gap: 10,
  marginTop: 8,
};

const primary: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  minHeight: 40,
  padding: "0 18px",
  border: 0,
  borderRadius: 8,
  background: "#0196C8",
  color: "#ffffff",
  font: "inherit",
  fontSize: 14,
  fontWeight: 600,
  cursor: "pointer",
};

const secondary: CSSProperties = {
  ...primary,
  background: "transparent",
  color: "#ffffff",
  border: "1px solid rgba(255, 255, 255, 0.28)",
  textDecoration: "none",
};

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    // This component is the document: root layout, `<head>` and `<body>` all come from here.
    // `suppressHydrationWarning` because browser extensions add attributes to `<html>` and `<body>`
    // before React runs, and a mismatch inside a broken boundary would be the only thing on screen.
    <html lang="en" suppressHydrationWarning style={{ background: "#101727" }}>
      <body style={body} suppressHydrationWarning>
        {/* React hoists this into the document head; `metadata` is not allowed in this file. */}
        <title>This screen could not load — Skyward Vision</title>

        <main style={column}>
          <h1 style={heading}>This screen could not load</h1>

          {/* The same cyan hairline the rest of the portal uses, drawn by hand for the same reason
              the colours are: no stylesheet reaches this document. */}
          <span aria-hidden style={rule} />

          <p style={copy}>
            The portal stopped before the page could be built. Nothing was changed — try again, and
            if it keeps happening, pass the reference below to whoever administers Skyward Vision.
          </p>

          {/* Only the digest is shown: `error.message` can carry a connection string or a token. */}
          {error.digest ? <p style={digest}>Reference: {error.digest}</p> : null}

          <div style={actions}>
            <button type="button" style={primary} onClick={reset}>
              Try again
            </button>
            {/*
              A plain anchor on purpose, not `next/link`: the root layout is what failed here, so a
              client-side transition would re-render the same broken layout. A full navigation
              rebuilds the document from a fresh server response. The rule below is about ordinary
              pages, which have a working router to keep.
            */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/" style={secondary}>
              Employee directory
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
