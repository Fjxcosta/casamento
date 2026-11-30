-- =====================================================================
-- NOTIFICAÇÕES COM O APP FECHADO — passo 2 de 2: agendamento diário
-- Rode DEPOIS de publicar a função "avisos-parcelas".
-- =====================================================================
-- ---------------------------------------------------------------------
-- AGENDAMENTO DIÁRIO — 12:00 UTC = 08:00 em Cuiabá.
-- Execute DEPOIS de publicar a função "avisos-parcelas" (veja o guia).
-- Requer as extensões pg_cron e pg_net (Database › Extensions).
-- ---------------------------------------------------------------------
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('avisos-parcelas-diario')
where exists (select 1 from cron.job where jobname = 'avisos-parcelas-diario');

select cron.schedule(
  'avisos-parcelas-diario',
  '0 12 * * *',
  $$
  select net.http_post(
    url     := 'https://axeknmqfwbiuhcvbdzbq.supabase.co/functions/v1/avisos-parcelas',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-cron-segredo', (select segredo from public.push_config where id = 1)),
    body    := '{}'::jsonb
  );
  $$
);
