import "@fontsource-variable/inter";
import "./globals.css";
import { Analytics } from "@vercel/analytics/next";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

const site = process.env.SITE_URL ?? "https://vyera.dev";
const title = "Vyera: open-source video editing for AI agents";
const description =
  "Vyera is a free, local-first engine that lets your AI agent turn raw talking-head clips into finished vertical shorts with cuts, captions, motion and sound.";

export const metadata: Metadata = {
  metadataBase: new URL(site),
  title,
  description,
  alternates: { canonical: "/" },
  icons: { icon: "/favicon.svg" },
  openGraph: { type: "website", title, description, url: "/" },
  twitter: { card: "summary", title, description },
};

export const viewport: Viewport = {
  themeColor: "#f6f6f5",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        {children}
        <Analytics />
      </body>
    </html>
  );
}
