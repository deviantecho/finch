import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import "./ask-finch.css";

const manrope = localFont({
  src: "./fonts/manrope-latin.woff2",
  weight: "400 800",
  display: "swap",
  variable: "--font-manrope",
});

export const metadata: Metadata = {
  title: "Finch — Personal finance workspace",
  description: "Your personal finance workspace. Track expenses, plan budgets, stay ahead of bills, and investigate your spending with an AI money review.",
  icons: { icon: "/favicon.svg?v=3", apple: "/favicon.svg?v=3" },
};

export const viewport: Viewport = { themeColor: "#edf3fa", colorScheme: "light" };

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={manrope.variable}>
      <body className="antialiased">{children}</body>
    </html>
  );
}
