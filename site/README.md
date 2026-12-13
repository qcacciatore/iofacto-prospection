# Site iofacto.com

Site statique (HTML + CSS, aucun cookie, aucun script tiers) hébergé sur OVH.

| Page | Rôle |
|---|---|
| `/` | Offre, tarifs, méthode, FAQ — lien de la signature des emails |
| `/vos-donnees/` | Source des données, base légale, durées, droits (RGPD art. 14) — lien « Vos données » du pied de message |
| `/unsubscribe?t=…` | Désinscription : bouton qui appelle la fonction Supabase `unsubscribe` |
| `/mentions-legales/` | Éditeur, hébergeur (LCEN) |

## Modifier

- Textes : `src/*.html` ; en-tête et pied : `src/_partials/`.
- Prix, lien Cal.com, email de contact, adresse du siège, TVA : `config.json`.

## Construire

```bash
node site/build.mjs            # refuse s'il manque une valeur obligatoire
node site/build.mjs --preview  # aperçu avec « [À COMPLÉTER : …] »
```

Le résultat est dans `site/dist/`.

## Mettre en ligne sur OVH (hébergement web)

1. Espace client OVH → Hébergements → iofacto.com → **FTP-SSH** : noter le serveur, l'identifiant, définir un mot de passe.
2. Avec FileZilla (ou `lftp`), envoyer **tout le contenu** de `site/dist/` dans le dossier `www/`, y compris le fichier caché `.htaccess`.
3. Hébergements → iofacto.com → **Multisite** : vérifier que `iofacto.com` et `www.iofacto.com` pointent sur `www/` avec **SSL activé** (certificat Let's Encrypt gratuit).
4. Tester : `https://iofacto.com`, `https://www.iofacto.com` (doit rediriger), `https://iofacto.com/unsubscribe` (message « lien incomplet »).

Exemple en ligne de commande :

```bash
lftp -u IDENTIFIANT ftp.clusterXXX.hosting.ovh.net -e "mirror -R --delete site/dist www; quit"
```
