import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { Suspense } from "react";
import { StoreProvider } from "@/lib/data/store";
import { CashOverrideDialog } from "@/components/CashOverrideDialog";
import { ThemeSync } from "@/components/ThemeToggle";
import { THEME_BOOT_SCRIPT } from "@/lib/themeScript";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export const metadata: Metadata = {
  title: "Nexa Tuckshop",
  description: "Sales, stock and money for your shop",
};

export const viewport: Viewport = { themeColor: "#0b1f3a" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // data-theme is set by the script below before the first paint, so React leaves it alone.
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body className="font-sans antialiased">
        <StoreProvider>
          <Suspense>{children}</Suspense>
          <CashOverrideDialog />
          <ThemeSync />
        </StoreProvider>
      </body>
    </html>
  );
}
