-- Historique technique des exécutions planifiées : 7 jours suffisent (≈ 1 700 lignes/jour).
-- Ne touche à rien d'autre : ni sends, ni audit_log, ni suppression_list.
select cron.schedule(
  'iofacto-purge-cron-history',
  '27 3 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '7 days'$$
);
