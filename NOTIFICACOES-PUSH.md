# Notificações com o app fechado

Todo dia às **8h (Cuiabá)** o Supabase confere as parcelas em aberto e envia uma
notificação para os aparelhos cadastrados quando uma parcela:

* **vence em 7 dias**;
* **vence amanhã**;
* **venceu ontem**.

Funciona com o app fechado e mesmo deslogado. Parcelas pagas, canceladas ou de
despesas canceladas não geram aviso; em pagamento parcial, avisa só o saldo.

## Avisos de alterações (entre os aparelhos)

Quando alguém registra um pagamento, fecha um contrato, mexe na lista de
convidados, no orçamento ou nos compromissos, **os outros aparelhos** recebem um
resumo (quem fez a alteração não recebe). As alterações feitas em ~2 minutos são
juntadas numa notificação só, enviada também ao fechar/minimizar o app.
Exemplo: *"Fábio atualizou o casamento (3 alterações) — +4 convidados: Ana, Bruno…
· Pagamento de R$ 540,00 — Buffet (5ª parcela), pago por Fábio · Contrato fechado:
Fotógrafo Luz — R$ 6.000,00"*.

Usa a mesma função `avisos-parcelas` (pedido `?acao=atividade`), que só aceita o
login do casal (usuário em `usuarios_autorizados`). **Ao atualizar o app, publique
de novo a função** (Passo 2: cole o `index.ts` novo e clique em Deploy). Até lá as
alterações ficam guardadas no aparelho e são enviadas depois.

> Os avisos **ao abrir o app** (camada 1) já funcionam sem nada disto.
> Este guia ativa a camada 2. Nenhuma senha ou chave precisa ser copiada: as
> chaves de envio são geradas pela própria função e ficam guardadas no banco.

## Passo 1 — Tabelas (SQL Editor)

Abra `supabase/push-1-tabelas.sql`, cole no **SQL Editor** e clique em **Run**.

## Passo 2 — Publicar a função

1. Supabase › **Edge Functions** › **Deploy a new function** › **Via Editor**.
2. Nome: `avisos-parcelas` (exatamente assim).
3. Apague o conteúdo de exemplo, cole todo o `supabase/functions/avisos-parcelas/index.ts` e clique em **Deploy**.
4. Na função publicada, abra **Details/Settings** e **desligue** a opção
   **"Verify JWT" / "Enforce JWT verification"** e salve.
   (A função se protege sozinha: só o agendamento, que conhece o segredo, consegue disparar envios.)
5. Conferência: abra no navegador
   `https://axeknmqfwbiuhcvbdzbq.supabase.co/functions/v1/avisos-parcelas?acao=chave`
   — deve aparecer `{"publicKey":"B…"}`.

## Passo 3 — Agendamento (SQL Editor)

1. Supabase › **Database › Extensions**: ative **pg_cron** e **pg_net** (se ainda não estiverem).
2. Cole `supabase/push-2-agendamento.sql` no **SQL Editor** e clique em **Run**.

## Passo 4 — Cadastrar cada celular

No app instalado (iPhone: iOS 16.4 ou mais novo, **com o app instalado na tela inicial**):
**Meu Casamento › Configurações e Notificações › Ativar notificações**.
O status deve mostrar *"inclusive com o app fechado (todo dia às 8h)"*.
Faça isso em cada aparelho.

## Teste imediato (opcional)

No **SQL Editor**:

```sql
select net.http_post(
  url     := 'https://axeknmqfwbiuhcvbdzbq.supabase.co/functions/v1/avisos-parcelas?teste=1',
  headers := jsonb_build_object('Content-Type','application/json',
                                'x-cron-segredo',(select segredo from public.push_config where id = 1)),
  body    := '{}'::jsonb);
```

Em alguns segundos, cada celular cadastrado recebe **"Teste de notificação"**.

## Desfazer

1. SQL Editor: rode `supabase/reverter-notificacoes-push.sql`.
2. Edge Functions: apague `avisos-parcelas`.

Os dados do casamento não são tocados. Os avisos ao abrir o app continuam funcionando.

## O que foi testado e o que não foi

| Item | Situação |
|---|---|
| Cálculo dos avisos (7 dias, amanhã, ontem; pagas, canceladas, parcial) | testado (função rodando no Deno) |
| Chaves geradas uma vez e reaproveitadas; segredo exigido (401 sem ele) | testado |
| Mensagem criptografada, assinada e decifrada corretamente no "celular" simulado | testado |
| Aparelho desinstalado (410) removido automaticamente | testado |
| Tabelas, RLS e reversão (PostgreSQL 16 com `auth` simulado) | testado |
| Cadastro do aparelho no app, sem duplicar; app funciona sem a função publicada | testado (Chromium, push simulado) |
| Service worker recebe o push e monta a notificação | testado (exibição simulada) |
| Agendamento `pg_cron` / `pg_net` | **não testado** (não disponível fora do Supabase) |
| Entrega real pelos servidores do Google/Apple em celular | **não testado** — conferir com o "Teste imediato" |
