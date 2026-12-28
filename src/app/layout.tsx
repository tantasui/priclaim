import type { Metadata, Viewport } from "next";
import "@fontsource-variable/schibsted-grotesk";
import "./globals.css";
import { Providers } from "@/components/Providers";

export const metadata: Metadata = {
  title: "Priclaim: private payouts, claimed on any chain",
  description: "Send private payouts by link. Recipients choose the chain and get paid straight to their wallet.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0d4a38" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const live = process.env.NEXT_PUBLIC_PRICLAIM_MODE === "live";
  return (
    <html lang="en">
      <body>
        {!live && <p className="simulation">Simulation: no real money moves and nothing is sent onchain.</p>}
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
