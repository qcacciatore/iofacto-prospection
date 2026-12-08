import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "IOfacto — Prospection", robots: { index: false, follow: false } };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <body>
        <header>
          <strong>IOfacto · Prospection</strong>
          <nav>
            <a href="/">Tableau de bord</a>
            <a href="/leads">Leads</a>
            <a href="/domains">Domaines</a>
          </nav>
          <span className="badge">Phase 1 · lecture seule</span>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
