import type { Metadata } from "next";
import { Bricolage_Grotesque, Inter } from "next/font/google";
import { BottomNav } from "../components/BottomNav.tsx";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const bricolage = Bricolage_Grotesque({
  variable: "--font-bricolage",
  subsets: ["latin"],
  axes: ["opsz"],
});

export const metadata: Metadata = {
  title: "Outpredict — can you out-predict the AI?",
  description:
    "Three AI forecasters from three labs predict real-world questions. Try to beat them.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} ${bricolage.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col bg-night font-sans text-ink">
        {children}
        <BottomNav />
      </body>
    </html>
  );
}
