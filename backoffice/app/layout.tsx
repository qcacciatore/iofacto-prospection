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
            <a href="/review">Relecture</a>
            <a href="/settings">Réglages</a>
          </nav>
          <span className="badge">Phase 2 · relecture manuelle (R11)</span>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
