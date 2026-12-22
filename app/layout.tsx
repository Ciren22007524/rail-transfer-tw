import type { Metadata } from "next";
import "@fontsource-variable/noto-sans-tc";
import "./globals.css";

export const metadata: Metadata = {
  title: "路網｜台鐵、高鐵與捷運行程規劃",
  description: "查台鐵、高鐵和台北捷運班次、轉乘時間，或反查最晚幾點到捷運站。",
  icons: { icon: "/icon.svg" },
};

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-Hant-TW"><body>{children}</body></html>;
}
