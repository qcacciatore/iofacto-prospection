// Génération de requêtes pour l'API Recherche d'entreprises à partir d'un
// nom de domaine dont les mots sont collés (« abcdnuisibles », « 2pconciergerie »).
// La recherche plein texte de l'API a besoin de mots séparés ; le SCORE, lui,
// compare toujours le label complet (compact), donc ces variantes n'élargissent
// que le rappel, pas les critères de rattachement.

/** Mots fréquents dans les noms d'entreprises (min. 3 lettres, sans accents). */
export const BUSINESS_WORDS: string[] = [
  // métiers / secteurs
  "conciergerie", "nuisibles", "plomberie", "plombier", "electricite", "electricien", "chauffage", "climatisation",
  "renovation", "batiment", "construction", "maconnerie", "menuiserie", "charpente", "couverture", "toiture",
  "peinture", "carrelage", "paysage", "paysagiste", "jardin", "jardins", "piscine", "piscines", "nettoyage",
  "proprete", "demenagement", "transport", "transports", "logistique", "taxi", "garage", "auto", "automobile",
  "moto", "location", "immobilier", "immo", "habitat", "maison", "maisons", "agence", "cabinet", "conseil",
  "conseils", "consulting", "expertise", "expert", "comptable", "compta", "avocat", "avocats", "notaire",
  "architecte", "architecture", "design", "studio", "atelier", "creation", "creations", "communication",
  "marketing", "digital", "numerique", "informatique", "web", "tech", "technologies", "solutions", "services",
  "service", "systemes", "data", "lab", "formation", "formations", "academie", "academy", "ecole", "coaching",
  "coach", "sante", "medical", "dentaire", "pharmacie", "kine", "osteo", "osteopathe", "infirmier", "beaute",
  "coiffure", "esthetique", "institut", "spa", "bien", "etre", "sport", "sports", "fitness", "yoga", "danse",
  "restaurant", "resto", "traiteur", "boulangerie", "patisserie", "boucherie", "cafe", "bar", "pizza",
  "cuisine", "cuisines", "vins", "cave", "epicerie", "bio", "ferme", "food", "shop", "boutique", "store",
  "market", "distribution", "import", "export", "commerce", "negoce", "accessoires", "accessoire", "mode",
  "bijoux", "deco", "decoration", "meubles", "evenement", "evenements", "event", "events", "mariage",
  "photo", "photographie", "video", "production", "productions", "musique", "voyage", "voyages", "tourisme",
  "gite", "gites", "hotel", "camping", "energie", "solaire", "environnement", "recyclage", "securite",
  "assurance", "assurances", "courtage", "finance", "finances", "patrimoine", "invest", "gestion",
  "holding", "groupe", "group", "france", "paris", "lyon", "marseille", "bordeaux", "nantes", "lille",
  "toulouse", "nice", "bretagne", "provence", "sud", "nord", "ouest", "est", "pro", "plus", "home", "soiree",
  "nature", "animaux", "canin", "chien", "chat", "equitation", "pet", "enfant", "enfants", "creche", "aide",
  "domicile", "senior", "seniors", "multi", "petanque", "club", "association",
];

const LEGAL = ["sasu", "sarl", "eurl", "sas", "sci", "snc", "selarl", "scop", "eirl"];

/** Segmentation par programmation dynamique : minimise les lettres hors dictionnaire. */
export function segmentLabel(label: string, words: string[] = BUSINESS_WORDS): string {
  const dict = new Set(words);
  const maxLen = Math.max(...words.map((w) => w.length));
  const n = label.length;
  // best[i] = [lettres inconnues, nb segments, découpage] pour label[0..i)
  const best: [number, number, string[]][] = [[0, 0, []]];
  for (let i = 1; i <= n; i++) {
    // lettre inconnue : prolonge le segment inconnu précédent
    const [u, s, parts] = best[i - 1];
    const prev = parts[parts.length - 1];
    const ch = label[i - 1];
    const prevUnknown = prev !== undefined && !dict.has(prev) && /^[a-z0-9]+$/.test(prev) && /[a-z0-9]/.test(ch);
    let cand: [number, number, string[]] = prevUnknown
      ? [u + 1, s, [...parts.slice(0, -1), prev + ch]]
      : [u + 1, s + 1, [...parts, ch]];
    for (let len = 3; len <= Math.min(maxLen, i); len++) {
      const w = label.slice(i - len, i);
      if (!dict.has(w)) continue;
      const [bu, bs, bp] = best[i - len];
      const c: [number, number, string[]] = [bu, bs + 1, [...bp, w]];
      if (c[0] < cand[0] || (c[0] === cand[0] && c[1] < cand[1])) cand = c;
    }
    best.push(cand);
  }
  return best[n][2].join(" ");
}

/** Jusqu'à 3 requêtes distinctes, de la plus fidèle à la plus transformée. */
export function searchQueries(baseQuery: string): string[] {
  const out: string[] = [];
  const add = (q: string) => {
    const t = q.replace(/\s+/g, " ").trim();
    if (t.replace(/[^a-z0-9]/g, "").length >= 3 && !out.includes(t)) out.push(t);
  };
  add(baseQuery);
  const words = baseQuery.split(" ").map((w) => {
    let x = w;
    for (const l of LEGAL) {
      if (x.length > l.length + 2 && x.endsWith(l)) x = x.slice(0, -l.length) + " " + l;
      else if (x.length > l.length + 2 && x.startsWith(l)) x = l + " " + x.slice(l.length);
    }
    return x;
  }).join(" ");
  // sans forme juridique (l'API la trouve mal) + chiffres séparés des lettres
  const noLegal = words.split(" ").filter((t) => !LEGAL.includes(t)).join(" ");
  const segmented = noLegal.split(" ").map((t) => /[a-z]/.test(t) && t.length >= 6 ? segmentLabel(t) : t).join(" ");
  const digitsSplit = segmented.replace(/([0-9])([a-z])/g, "$1 $2").replace(/([a-z])([0-9])/g, "$1 $2");
  add(segmented);
  add(digitsSplit);
  return out.slice(0, 3);
}

/** Retire une forme juridique collée au début ou à la fin d'un mot (« abrialsarl » -> « abrial »). */
export function stripGluedLegalForm(query: string): string {
  return query.split(" ").map((w) => {
    for (const l of LEGAL) {
      if (w.length > l.length + 2 && w.endsWith(l)) return w.slice(0, -l.length);
      if (w.length > l.length + 2 && w.startsWith(l)) return w.slice(l.length);
    }
    return w;
  }).join(" ");
}
