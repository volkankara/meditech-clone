import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { headers } from "next/headers";
import "./globals.css";
// Belge Merkezi stilleri portal stillerinden sonra yüklenir; aynı özgüllükteki geçersiz kılmalar böylece etkin olur.
import "./dms.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

// A CSP script nonce is unique per request; no static/ISR HTML may reuse a prior nonce.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host")?.split(",")[0]?.trim()
    || requestHeaders.get("host")
    || "localhost:3000";
  const protocol = requestHeaders.get("x-forwarded-proto")?.split(",")[0]?.trim()
    || (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https");
  const origin = `${protocol}://${host}`;
  const title = "Buray File Hub";
  const description = "Buray Demiryolu ekipleri için güvenli kurumsal dosya paylaşım merkezi.";

  return {
    title,
    description,
    icons: { icon: { url: "/favicon.png", type: "image/png" } },
    openGraph: {
      title,
      description,
      type: "website",
      url: origin,
    },
    twitter: { card: "summary", title, description },
  };
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="tr">
      <body className={`${geistSans.variable} ${geistMono.variable}`}>{children}</body>
    </html>
  );
}
