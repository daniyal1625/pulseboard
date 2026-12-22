import "@fontsource-variable/manrope";
import "@fontsource-variable/jetbrains-mono";
import "./globals.css";

import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "PulseBoard — Live product analytics",
  description:
    "Send anonymous events, watch traffic pulse in real time, and slice volume by event and property. No accounts, no cookies to track people, no PII.",
  applicationName: "PulseBoard",
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: "#060a12",
  colorScheme: "dark",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Reading request headers opts the layout into dynamic rendering so the CSP
  // nonce from middleware is applied to Next's scripts on every request.
  const nonce = (await headers()).get("x-nonce") ?? "";
  return (
    <html lang="en" data-csp={nonce ? "nonce" : "none"}>
      <body>{children}</body>
    </html>
  );
}
