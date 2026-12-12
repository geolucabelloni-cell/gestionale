import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: process.env.NEXT_PUBLIC_NOME_STUDIO || "IOSTRANIERO",
  description: "Gestionale clienti, pratiche e documenti per studi di diritto dell'immigrazione",
  // installato sul telefono («Aggiungi a schermata Home»): a schermo intero, con il suo nome
  appleWebApp: { capable: true, title: process.env.NEXT_PUBLIC_NOME_STUDIO || "IOSTRANIERO", statusBarStyle: "default" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#eb670d",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="it" className="h-full">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
