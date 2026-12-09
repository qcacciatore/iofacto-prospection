// Construit le site statique : site/src -> site/dist, prêt à envoyer par FTP
// dans le dossier « www » de l'hébergement OVH.
//   node site/build.mjs            -> refuse de construire s'il manque une valeur obligatoire
//   node site/build.mjs --preview  -> remplace les valeurs manquantes par « [À COMPLÉTER : …] »
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, "src");
const dist = join(root, "dist");
const preview = process.argv.includes("--preview");
const cfg = JSON.parse(readFileSync(join(root, "config.json"), "utf8"));

const REQUIRED = ["CAL_URL", "CONTACT_EMAIL", "SIEGE", "PRESTATAIRE_ENVOI", "PRIX_ESSENTIEL", "PRIX_VITRINE",
  "PRIX_SUR_MESURE", "PRIX_MAINTENANCE", "SUPABASE_ORIGIN", "UNSUBSCRIBE_ENDPOINT"];
const missing = REQUIRED.filter((k) => !String(cfg[k] ?? "").trim());
if (missing.length && !preview) {
  console.error("Valeurs manquantes dans site/config.json : " + missing.join(", "));
  process.exit(1);
}
if (cfg.CAL_URL && !/^https:\/\//.test(cfg.CAL_URL)) { console.error("CAL_URL doit commencer par https://"); process.exit(1); }
if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(cfg.CONTACT_EMAIL ?? "")) { console.error("CONTACT_EMAIL invalide"); process.exit(1); }

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const now = new Date();
const values = {
  ...Object.fromEntries(Object.entries(cfg).map(([k, v]) => [k, esc(v)])),
  ANNEE: String(now.getFullYear()),
  VERSION: now.toISOString().slice(0, 10).replace(/-/g, ""),
  DATE_MAJ: esc(cfg.DATE_MAJ || now.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })),
  MENTION_TVA: cfg.FRANCHISE_TVA ? "TVA non applicable, article 293 B du CGI." : "Prix hors taxes, TVA en sus au taux en vigueur.",
  TVA_LIGNE: cfg.TVA_INTRACOM ? `<dt>N° de TVA</dt><dd>${esc(cfg.TVA_INTRACOM)}</dd>` : "",
};
for (const k of missing) values[k] = `[À COMPLÉTER : ${k}]`;

const partial = (name) => readFileSync(join(src, "_partials", name + ".html"), "utf8").trimEnd();
const partials = { HEAD: partial("head"), HEADER: partial("header"), FOOTER: partial("footer") };

function render(text, file) {
  let out = text.replace(/\{\{(HEAD|HEADER|FOOTER)\}\}/g, (_, k) => partials[k]);
  out = out.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => {
    if (!(k in values)) throw new Error(`${file} : variable inconnue ${m}`);
    return values[k];
  });
  // En franchise de TVA, on n'affiche pas « HT ».
  if (cfg.FRANCHISE_TVA) out = out.replace(/ <small>HT( \/ mois)?<\/small>/g, (_, m) => (m ? " <small>/ mois</small>" : "")).replace(/ € HT\./, " €.");
  return out;
}

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
const TEXT = new Set([".html", ".xml", ".txt", ".js", ".css", ".svg", ""]);
(function walk(dir, rel = "") {
  for (const name of readdirSync(dir)) {
    if (name === "_partials") continue;
    const from = join(dir, name), to = join(dist, rel, name);
    if (statSync(from).isDirectory()) { mkdirSync(to, { recursive: true }); walk(from, join(rel, name)); continue; }
    if (TEXT.has(extname(name)) || name === ".htaccess") writeFileSync(to, render(readFileSync(from, "utf8"), join(rel, name)));
    else cpSync(from, to);
  }
})(src);

console.log(`Site construit dans ${dist}` + (missing.length ? ` (APERÇU : à compléter → ${missing.join(", ")})` : ""));
