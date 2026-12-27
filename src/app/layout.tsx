/** Plain English: the outer frame of every page (title, fonts, styles). */
import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Twiggy Genie: order food by chatting",
  description: "Twiggy's AI food-ordering assistant, built on the Twiggy MCP server.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
