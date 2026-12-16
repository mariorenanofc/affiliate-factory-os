import type { Metadata } from "next";
import { Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-jakarta",
  weight: ["400", "500", "600", "700", "800"],
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  weight: ["500", "700"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Affiliate Factory OS — Central Guiada Shopee & Mercado Livre",
  description:
    "Plataforma prática de inteligência sazonal, cálculo líquido de comissões e criação semiautônoma de vídeos verticais 9:16 dentro das regras da Shopee e do Mercado Livre.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="pt-BR" className={`${jakarta.variable} ${jetbrainsMono.variable}`}>
      <body className="min-h-screen bg-[#F7F8FA] text-slate-900 dark:bg-[#0B0F17] dark:text-slate-100 antialiased selection:bg-orange-500/20">
        {children}
      </body>
    </html>
  );
}
