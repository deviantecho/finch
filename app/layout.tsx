import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Finch — Your money, in the clear",
  description: "Your personal finance workspace. Track expenses, plan budgets, stay ahead of bills, and investigate your spending with an AI money review.",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
