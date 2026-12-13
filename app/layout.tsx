import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono, Noto_Serif_SC } from "next/font/google";
import PwaRegister from "@/components/PwaRegister";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"], display: "swap" });
const mono = JetBrains_Mono({ variable: "--font-mono", subsets: ["latin"], display: "swap" });
const serif = Noto_Serif_SC({
  variable: "--font-serif",
  weight: ["700", "900"],
  display: "swap",
  preload: false,
});

export const metadata: Metadata = {
  title: "觅食雷达 · AI 附近高分美食推荐",
  description:
    "打开即定位，AI 实时联网交叉比对大众点评必吃榜、高德高分与小红书本地口碑，为你挑出附近最值得去的 10 家高分好店，一键高德导航。",
  applicationName: "觅食雷达",
  appleWebApp: { capable: true, title: "觅食雷达", statusBarStyle: "default" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#f7f7f5",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="zh-CN" className={`${inter.variable} ${mono.variable} ${serif.variable}`}>
      <body>
        {children}
        <PwaRegister />
      </body>
    </html>
  );
}
