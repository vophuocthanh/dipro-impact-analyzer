import type { Metadata } from "next";
import { Be_Vietnam_Pro, JetBrains_Mono } from "next/font/google";
import type { ReactNode } from "react";
import { ProjectNav } from "@/features/projects/project-nav";
import { Providers } from "@/lib/providers";
import "./globals.css";

const ui = Be_Vietnam_Pro({
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-ui",
});
const code = JetBrains_Mono({ subsets: ["latin", "vietnamese"], variable: "--font-code" });

export const metadata: Metadata = { title: "DIPRO Impact Analyzer", description: "Thay đổi này ảnh hưởng tới đâu" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi" className={`${ui.variable} ${code.variable}`}>
      {/* Browser extensions (ColorZilla, Grammarly) add attributes to <body> before React loads. */}
      <body suppressHydrationWarning>
        <Providers>
          <div className="grid min-h-dvh grid-cols-[minmax(0,1fr)] md:grid-cols-[15rem_minmax(0,1fr)]">
            <ProjectNav />
            <main className="min-w-0 px-5 py-6 md:px-10 md:py-8">{children}</main>
          </div>
        </Providers>
      </body>
    </html>
  );
}
