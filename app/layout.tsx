import type { Metadata, Viewport } from "next";
import { Inter, Noto_Sans_Thai } from "next/font/google";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin", "latin-ext"],
  display: "swap",
});

const notoThai = Noto_Sans_Thai({
  variable: "--font-noto-thai",
  subsets: ["thai"],
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "MY LEARNING HUB",
    template: "%s · MY LEARNING HUB",
  },
  description: "Your Knowledge. Anywhere. Anytime. A personal learning and knowledge workspace.",
};

export const viewport: Viewport = {
  themeColor: "#173253",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} ${notoThai.variable} antialiased`}>
      <body>{children}</body>
    </html>
  );
}
