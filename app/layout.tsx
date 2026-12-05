import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "MY AI Council — five AI experts, one Decision Card",
  description:
    "Five frontier models with fixed roles debate your hard decision. Hard budget cap, quorum rules, visible agreement and dissent.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru" data-theme="dark">
      <body>{children}</body>
    </html>
  );
}
