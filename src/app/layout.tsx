import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Skyward Vision — Attendance Portal",
  description: "Internal employee management and QR-based attendance portal for Skyward Vision.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      // The rail script below writes `data-rail` before React hydrates, so the attribute is expected
      // to be on the live element and absent from the server markup.
      suppressHydrationWarning
      className={`${inter.variable} h-full antialiased`}
    >
      <head>
        {/*
         * localStorage is the only place the collapsed rail can live, and it is unreadable on the
         * server. This runs before the dashboard paints so the rail never opens then snaps shut.
         */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{document.documentElement.dataset.rail=localStorage.getItem("skyward.sidebar.collapsed")==="1"?"collapsed":"expanded"}catch(e){document.documentElement.dataset.rail="expanded"}`,
          }}
        />
      </head>
      {/*
       * Browser extensions (ColorZilla's `cz-shortcut-listen`, password managers and the like) add
       * attributes to <body> before React hydrates. That is outside the app's control, so suppress
       * the attribute warning here only; children are still checked normally.
       */}
      <body
        className="min-h-full flex flex-col"
        suppressHydrationWarning
      >
        {children}
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
