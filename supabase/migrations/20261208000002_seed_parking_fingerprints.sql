-- Empreintes de pages parking / pages par défaut d'hébergeurs.
-- Sous-chaînes cherchées sans tenir compte de la casse dans le HTML (kind=html)
-- ou dans l'hôte de destination d'une redirection (kind=redirect_host).
--
-- ⚠️ Liste de départ À VÉRIFIER sur des cas réels pendant la phase 1 :
-- le back-office affiche le <title> des pages classées has_site pour affiner.
-- Modifiable à chaud (insert/update), sans redéploiement.
-- Garde-fou côté code : les empreintes html ne s'appliquent qu'aux pages
-- dont le texte visible est court (< 3000 caractères), pour ne pas classer
-- « parked » un vrai site qui contiendrait l'une de ces expressions.

insert into public.parking_fingerprints (provider, kind, pattern, note) values
  -- Plateformes de parking génériques
  ('sedo',        'redirect_host', 'sedoparking.com',            null),
  ('sedo',        'html',          'sedoparking',                null),
  ('bodis',       'html',          'bodis.com',                  null),
  ('parkingcrew', 'html',          'parkingcrew',                null),
  ('afternic',    'redirect_host', 'afternic.com',               'domaine à vendre'),
  ('dan',         'redirect_host', 'dan.com',                    'domaine à vendre'),
  ('godaddy',     'html',          'wsimg.com/parking-lander',   'parking GoDaddy'),
  ('godaddy',     'html',          'this web page is parked',    null),
  ('hostinger',   'html',          'parked domain name on hostinger', null),
  ('generic',     'html',          'domain is parked',           null),
  ('generic',     'html',          'parked domain',              null),
  ('generic',     'html',          'domain parking',             null),
  ('generic',     'html',          'this domain is for sale',    null),
  ('generic',     'html',          'ce nom de domaine est à vendre', null),
  -- Pages par défaut d'hébergeurs / serveurs (domaine sans contenu)
  ('ovh',         'html',          'site en construction',       null),
  ('ionos',       'html',          'ce domaine vient d''être enregistré', 'à vérifier'),
  ('ionos',       'html',          'domain has just been registered',     'à vérifier'),
  ('gandi',       'html',          'gandi.net/parking',          'à vérifier'),
  ('o2switch',    'html',          'o2switch - page par défaut', 'à vérifier'),
  ('plesk',       'html',          'domain default page',        null),
  ('cpanel',      'html',          'default web site page',      null),
  ('apache',      'html',          'apache2 default page',       null),
  ('apache',      'html',          'it works!',                  null),
  ('nginx',       'html',          'welcome to nginx!',          null),
  ('generic',     'html',          'index of /',                 'listing de répertoire vide'),
  ('generic',     'html',          'coming soon',                null),
  ('generic',     'html',          'under construction',         null),
  ('generic',     'html',          'bientôt disponible',         null),
  ('generic',     'html',          'domain for sale',            'vu en phase 1 (Dovendi)'),
  ('one.com',     'html',          'hosted by one.com',          'vu en phase 1')
on conflict (kind, pattern) do nothing;
