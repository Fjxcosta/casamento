-- =====================================================================
-- NOTIFICAÇÕES COM O APP FECHADO (push) — aplicar no SQL Editor do Supabase
-- Pré-requisito: login pela nuvem e RLS já aplicados (usuarios_autorizados).
-- Passo 1 de 2 (tabelas). Depois publique a função e rode push-2-agendamento.sql.
-- Reversão: reverter-notificacoes-push.sql
-- =====================================================================
begin;

create extension if not exists pgcrypto;

-- Configuração do envio: chaves VAPID (geradas pela própria função na 1ª
-- chamada) e o segredo do agendamento. RLS ligado e SEM políticas: o app não
-- lê nem grava esta tabela; só a função (service role) e o agendamento.
create table if not exists public.push_config (
  id            int primary key check (id = 1),
  vapid_publica text,
  vapid_privada text,
  segredo       text not null default encode(gen_random_bytes(24), 'hex')
);
alter table public.push_config enable row level security;
insert into public.push_config (id) values (1) on conflict (id) do nothing;
revoke all on public.push_config from anon, authenticated;

-- Aparelhos que aceitaram receber notificações (1 linha por aparelho).
create table if not exists public.push_inscricoes (
  endpoint      text primary key,
  p256dh        text not null,
  auth          text not null,
  aparelho      text,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
alter table public.push_inscricoes enable row level security;
revoke all on public.push_inscricoes from anon;
grant select, insert, update, delete on public.push_inscricoes to authenticated;
drop policy if exists casal_gerencia_aparelhos on public.push_inscricoes;
create policy casal_gerencia_aparelhos on public.push_inscricoes for all to authenticated
  using (exists (select 1 from public.usuarios_autorizados u where u.user_id = auth.uid()))
  with check (exists (select 1 from public.usuarios_autorizados u where u.user_id = auth.uid()));

commit;
