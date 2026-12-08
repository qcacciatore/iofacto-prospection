// Liste quotidienne des noms de domaine .fr enregistrés (open data Afnic).
// Source : https://www.afnic.fr/produits-services/services-associes/donnees-partagees/
// (section « Liste quotidienne des noms de domaine enregistrés »).
// Un fichier par jour, disponible 7 jours, UTF-8 : en-tête de commentaires (#),
// puis un domaine par ligne entre « #BOF » et « #EOF ».

export const AFNIC_DAILY_BASE = "https://www.afnic.fr/wp-media/ftp/domaineTLD_Afnic/";
export const AFNIC_RETENTION_DAYS = 7;

/** Nom du fichier pour une date (UTC) : AAAAMMJJ_CREA_fr.txt */
export function afnicDailyFileName(day: Date): string {
  const y = day.getUTCFullYear();
  const m = String(day.getUTCMonth() + 1).padStart(2, "0");
  const d = String(day.getUTCDate()).padStart(2, "0");
  return `${y}${m}${d}_CREA_fr.txt`;
}

export function afnicDailyUrl(day: Date): string {
  return AFNIC_DAILY_BASE + afnicDailyFileName(day);
}

export interface AfnicDailyFile {
  createdOn: string; // AAAA-MM-JJ
  domains: string[];
}

const DOMAIN_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.fr$/;

/**
 * Parse le fichier. Refuse un fichier tronqué (sans #EOF) : mieux vaut
 * réessayer plus tard que d'ingérer une liste partielle.
 */
export function parseAfnicDaily(text: string): AfnicDailyFile {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  const header = lines.find((l) => l.startsWith("# Création"));
  const m = header?.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  if (!m) throw new Error("en-tête « # Création : JJ/MM/AAAA » introuvable");
  const createdOn = `${m[3]}-${m[2]}-${m[1]}`;

  const bof = lines.indexOf("#BOF");
  const eof = lines.indexOf("#EOF");
  if (bof < 0 || eof < 0 || eof < bof) throw new Error("marqueurs #BOF/#EOF absents : fichier incomplet");

  const domains = new Set<string>();
  for (const raw of lines.slice(bof + 1, eof)) {
    const d = raw.trim().toLowerCase().replace(/\.$/, "");
    if (d && DOMAIN_RE.test(d)) domains.add(d);
  }
  return { createdOn, domains: [...domains] };
}
