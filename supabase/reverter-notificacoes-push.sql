-- Desfaz notificacoes-push.sql (não toca nos dados do casamento).
select cron.unschedule('avisos-parcelas-diario')
where exists (select 1 from cron.job where jobname = 'avisos-parcelas-diario');
drop table if exists public.push_inscricoes;
drop table if exists public.push_config;
