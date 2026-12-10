import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "随抄帖 · 所爱皆可临",
  description:
    "拍下教案、范文或诗句，即刻化作标准硬笔电子字帖。支持米字格/田字格/回宫格/申论格、自适应满屏分页、单字精析试写与跨端传屏。",
  icons: {
    icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' fill='%231b1b19'/%3E%3Ctext x='50%25' y='54%25' dominant-baseline='middle' text-anchor='middle' fill='%23f8f8f6' font-family='serif' font-size='36'%3E%E9%9A%8F%3C/text%3E%3C/svg%3E",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" data-theme="feibai" data-grid-strength="standard" data-font="kaishu" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
