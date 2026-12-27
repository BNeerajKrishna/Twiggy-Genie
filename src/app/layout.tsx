/** Plain English: the outer frame of every page (title, font, styles). */
import type { Metadata, Viewport } from "next";
import { Figtree } from "next/font/google";
import "./globals.css";

const figtree = Figtree({ subsets: ["latin"], weight: ["400", "500", "600", "700"], display: "swap", variable: "--font-ui" });

export const metadata: Metadata = {
  title: "Twiggy Genie: order food by chatting",
  description: "Twiggy's AI food-ordering assistant, built on the Twiggy MCP server.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#ffffff" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={figtree.variable}>
      <body>{children}</body>
    </html>
  );
}
