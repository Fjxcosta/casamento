# Segurança do Supabase — login real e regras de acesso (RLS)

> **Situação atual (antes deste procedimento):** o sistema usa a chave pública
> (`sb_publishable_…`) que está no `index.html` — e o repositório é público.
> Se a tabela `dados_casamento` não tiver RLS restritivo, **qualquer pessoa com
> essa chave consegue ler, alterar ou apagar os dados do casamento**, sem passar
> pela tela de senha. A senha da tela de login é verificada só no navegador e
> **não protege o banco**.
>
> Este procedimento move a proteção para o servidor: cada acesso passa a exigir
> um usuário autenticado no Supabase Auth, e o banco recusa todo o resto.

Nada aqui foi executado no banco de produção. Aplique na ordem abaixo.

---

## Passo 0 — Backup

No sistema: **Exportar/Importar › Exportar JSON**. Guarde o arquivo.

## Passo 1 — Criar os usuários

Supabase › **Authentication › Users › Add user** (marque *Auto Confirm User*):

| Pessoa | E-mail (exemplo) | Senha |
|---|---|---|
| Paula | o e-mail real da Paula | senha nova e forte |
| Fábio | o e-mail real do Fábio | senha nova e forte |

Anote o **UID** de cada um (coluna *UID*).

## Passo 2 — Conferir o que lê a tabela fora do sistema

Antes do RLS, confirme **quem mais acessa `dados_casamento`**:

* **Workflow `keep-alive` do GitHub:** continua funcionando. Com RLS, a consulta
  anônima devolve `200` com lista vazia — o banco é consultado do mesmo jeito.
* **Processo que envia os lembretes (linhas `_tipo = 'notificacao'`):** se ele usa
  a chave **`service_role`**, não é afetado (essa chave ignora o RLS). Se usa a
  chave pública, **vai parar de ler** — troque-o para `service_role` (guardada
  só no servidor, nunca no HTML) antes de aplicar o passo 3.

## Passo 3 — Aplicar o RLS (SQL Editor do Supabase)

Substitua os dois UIDs e execute **o bloco inteiro**:

```sql
begin;

-- 3.1 Guarda o estado atual para permitir a reversão exata.
create table if not exists public._backup_rls_dados_casamento as
  select now() as salvo_em, c.relrowsecurity as rls_ativo
  from pg_class c where c.oid = 'public.dados_casamento'::regclass;
create table if not exists public._backup_politicas_dados_casamento as
  select * from pg_policies where schemaname = 'public' and tablename = 'dados_casamento';

-- 3.2 Quem pode acessar os dados do casamento.
create table if not exists public.usuarios_autorizados (
  user_id uuid primary key references auth.users(id) on delete cascade,
  nome    text not null
);
alter table public.usuarios_autorizados enable row level security;
drop policy if exists "ver o proprio cadastro" on public.usuarios_autorizados;
create policy "ver o proprio cadastro" on public.usuarios_autorizados
  for select to authenticated using (user_id = auth.uid());

insert into public.usuarios_autorizados (user_id, nome) values
  ('COLE-AQUI-O-UID-DA-PAULA', 'Paula'),
  ('COLE-AQUI-O-UID-DO-FABIO', 'Fábio')
on conflict (user_id) do update set nome = excluded.nome;

-- 3.3 Remove as políticas antigas (estão salvas em _backup_politicas_dados_casamento).
do $$
declare p record;
begin
  for p in select policyname from pg_policies
           where schemaname = 'public' and tablename = 'dados_casamento' loop
    execute format('drop policy %I on public.dados_casamento', p.policyname);
  end loop;
end $$;

-- 3.4 Liga o RLS: só usuários autorizados leem e gravam. Sem política para "anon".
alter table public.dados_casamento enable row level security;

create policy casal_le on public.dados_casamento for select to authenticated
  using (exists (select 1 from public.usuarios_autorizados u where u.user_id = auth.uid()));
create policy casal_insere on public.dados_casamento for insert to authenticated
  with check (exists (select 1 from public.usuarios_autorizados u where u.user_id = auth.uid()));
create policy casal_altera on public.dados_casamento for update to authenticated
  using (exists (select 1 from public.usuarios_autorizados u where u.user_id = auth.uid()))
  with check (exists (select 1 from public.usuarios_autorizados u where u.user_id = auth.uid()));
create policy casal_apaga on public.dados_casamento for delete to authenticated
  using (exists (select 1 from public.usuarios_autorizados u where u.user_id = auth.uid()));

commit;
```

**Conferência:** com o RLS aplicado, esta chamada **sem login** deve devolver `[]`:

```
https://axeknmqfwbiuhcvbdzbq.supabase.co/rest/v1/dados_casamento?select=id&limit=1
(cabeçalho apikey: a chave pública)
```

## Passo 4 — Ligar o login real no sistema

No `index.html`, em `CONFIG_SISTEMA.seguranca.autenticacaoSupabase`:

```js
autenticacaoSupabase: {
  ativo: true,
  emails: { paula: 'email-da-paula@...', fabio: 'email-do-fabio@...' }
},
```

A partir daí, na tela de login, o **usuário** continua sendo "Paula" ou "Fábio" e a
**senha** passa a ser a do Supabase Auth (passo 1). A senha local antiga deixa de
funcionar no login.

> **Atenção à ordem:** os passos 3 e 4 precisam valer juntos. Com o RLS aplicado e
> o login real desligado, o sistema não consegue ler o banco; com o login real
> ligado e sem os usuários criados, ninguém entra.

---

## Reversão (desfaz o passo 3)

```sql
begin;

drop policy if exists casal_le     on public.dados_casamento;
drop policy if exists casal_insere on public.dados_casamento;
drop policy if exists casal_altera on public.dados_casamento;
drop policy if exists casal_apaga  on public.dados_casamento;

-- Recria as políticas originais exatamente como estavam.
do $$
declare p record; cmd text;
begin
  for p in select * from public._backup_politicas_dados_casamento loop
    cmd := format('create policy %I on public.dados_casamento as %s for %s to %s',
                  p.policyname, p.permissive, p.cmd, array_to_string(p.roles, ', '));
    if p.qual is not null then cmd := cmd || format(' using (%s)', p.qual); end if;
    if p.with_check is not null then cmd := cmd || format(' with check (%s)', p.with_check); end if;
    execute cmd;
  end loop;
end $$;

-- Restaura o estado original do RLS (ligado/desligado).
do $$
begin
  if (select rls_ativo from public._backup_rls_dados_casamento limit 1) then
    execute 'alter table public.dados_casamento enable row level security';
  else
    execute 'alter table public.dados_casamento disable row level security';
  end if;
end $$;

commit;
```

E no `index.html` volte `ativo: false`. As tabelas `_backup_*` e
`usuarios_autorizados` podem ser mantidas (não interferem) ou apagadas depois.

## Limites que continuam existindo

* A senha de **"Limpar dados"** é conferida no navegador: protege contra clique
  acidental, não contra quem já está logado. Com o RLS, só o casal está logado.
* A chave pública no HTML é **esperada** pelo Supabase; com RLS ela deixa de dar
  acesso aos dados. A chave `service_role` **nunca** deve ir para o HTML.
* As senhas antigas continuam visíveis no **histórico do GitHub**. Depois do passo 4
  elas deixam de abrir o sistema; ainda assim, se forem usadas em outro lugar, troque-as.
