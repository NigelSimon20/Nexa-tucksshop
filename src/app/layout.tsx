import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { Suspense } from "react";
import { StoreProvider } from "@/lib/data/store";
import { CashOverrideDialog } from "@/components/CashOverrideDialog";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export const metadata: Metadata = {
  title: "Nexa Tuckshop",
  description: "Sales, stock and money for your shop",
};

export const viewport: Viewport = { themeColor: "#0b1f3a" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="font-sans antialiased">
        <StoreProvider>
          <Suspense>{children}</Suspense>
          <CashOverrideDialog />
        </StoreProvider>
      </body>
    </html>
  );
}
