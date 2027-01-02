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

export const viewport: Viewport = { colorScheme: "light dark" };

// Set the palette before first paint, including when the browser blocks storage.
const themeInit = `(() => {
  let theme;
  try { theme = localStorage.getItem('finch-theme'); } catch {}
  document.documentElement.dataset.theme =
    theme === 'light' || theme === 'dark' ? theme : 'system';
  document.documentElement.dataset.palette = theme === 'light' || theme === 'dark'
    ? theme : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={manrope.variable} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeInit }} /></head>
      <body className="antialiased">{children}</body>
    </html>
  );
}
