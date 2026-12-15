import type { Metadata } from "next";
import "@fontsource-variable/noto-sans-tc";
import "./globals.css";

export const metadata: Metadata = {
  title: "接上了｜捷運與台鐵轉乘查詢",
  description: "查可搭車次、轉乘時間，或反查最晚幾點到捷運站。",
  icons: { icon: "/icon.svg" },
};

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-Hant-TW"><body>{children}</body></html>;
}
