import type { MetadataRoute } from "next";

/** Il gestionale si installa sul telefono come un'app: icona IOSTRANIERO, a schermo intero, senza barra del browser. */
export default function manifest(): MetadataRoute.Manifest {
  const nome = process.env.NEXT_PUBLIC_NOME_STUDIO || "IOSTRANIERO";
  return {
    name: `${nome} gestionale`,
    short_name: nome,
    description: "Gestionale clienti, pratiche e documenti",
    lang: "it",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#ffffff",
    theme_color: "#eb670d",
    icons: [
      { src: "/icona-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icona-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icona-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
