import { assertEquals, assertThrows } from "jsr:@std/assert@1";
import { afnicDailyFileName, afnicDailyUrl, parseAfnicDaily } from "../_shared/afnic.ts";

// Extrait au format réel du fichier 20261207_CREA_fr.txt
const SAMPLE = `# Création : 07/12/2026 / Create : 12/07/2026
# TLD : .fr

# La collecte des informations ainsi que leur mise à disposition seront effectuées selon l'usage professionnel.

#BOF
11e1.fr
123tango.fr
152-ppf.fr
2APRESTA.fr
123tango.fr
pas un domaine
zybrivo.fr
#EOF
`;

Deno.test("parse le fichier quotidien Afnic", () => {
  const r = parseAfnicDaily(SAMPLE);
  assertEquals(r.createdOn, "2026-12-07");
  assertEquals(r.domains, ["11e1.fr", "123tango.fr", "152-ppf.fr", "2apresta.fr", "zybrivo.fr"]);
});

Deno.test("refuse un fichier tronqué (sans #EOF)", () => {
  assertThrows(() => parseAfnicDaily(SAMPLE.replace("#EOF", "")), Error, "incomplet");
});

Deno.test("URL du fichier quotidien", () => {
  const d = new Date(Date.UTC(2026, 11, 7));
  assertEquals(afnicDailyFileName(d), "20261207_CREA_fr.txt");
  assertEquals(afnicDailyUrl(d), "https://www.afnic.fr/wp-media/ftp/domaineTLD_Afnic/20261207_CREA_fr.txt");
});
