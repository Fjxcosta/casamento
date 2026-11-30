# Relatório de auditoria técnica — Sistema de Gestão de Casamento

**Versão auditada:** `index.html` publicado em 30/11/2026 (commit `e6bf5b2`)
**Versão corrigida:** branch `auditoria-completa`
**Ambiente de teste:** Chromium (Playwright) servido por HTTP, Supabase **simulado** em memória
(nenhum acesso ao banco real), PostgreSQL 16 local para o script SQL.

---

## 1. Resumo

| | Original | Corrigido |
|---|---|---|
| Linhas do `index.html` | 18.058 | 17.690 |
| Funções mortas (substituídas sem uso) | 8 + 1 sobrescrita duplicada | 0 |
| Funções de escape HTML | 12 implementações (várias incompletas) | 1 (`textoHtmlSeguro`) |
| Execuções de código injetado (XSS) nos testes | **114** | **0** |
| Gravação entre abas/dispositivos | sobrescrevia em silêncio | conflito detectado, nada se perde |
| Clique triplo em "Entrar" | 3 cargas e 3 cadeados no banco | 1 |
| Despesa cancelada no painel | contada como dívida | só o que foi pago |
| Testes funcionais (28) | 27 | **28** |
| Robô que clica em todos os botões | 12 erros em "Editar" com registros sem `parenteDeQuem`* | **0 erros** em 237 botões (desktop) e 244 (celular) |

\* Ocorre com registros antigos ou importados sem esse campo; com dados no formato atual o botão funciona.

---

## 2. Problemas identificados e correções

Legenda de situação: **CV** = CORRIGIDO E VALIDADO · **CP** = CORRIGIDO — VALIDAÇÃO PARCIAL ·
**PE** = PENDENTE · **NR** = NÃO REPRODUZIDO · **DE** = DEPENDENTE DE CONFIGURAÇÃO EXTERNA

| ID | Grav. | Módulo | Função / trecho | Problema | Causa raiz | Consequência | Correção | Teste | Resultado | Situação |
|---|---|---|---|---|---|---|---|---|---|---|
| A-01 | P0 | Convidados, Fornecedores, Categorias, Lista de espera, Crianças, Padrinhos, listas por lado | `preencherSelectsDoConfig`, `renderizarMetasCategorias`, `listarFornecedores`, `atualizarResumoParentesco*`, listagens legadas (36 pontos) | Textos cadastrados eram inseridos como HTML | Interpolação sem escape; 12 escapes locais, vários sem aspas | Código gravado no banco (que aceita escrita com a chave pública) executava no navegador do casal | Escape centralizado em `textoHtmlSeguro` em todos os pontos | Robô com payload em todos os campos (desktop + celular) + telas extras | 114 → 0 execuções | CV |
| A-02 | P0 | Fornecedores | `listarFornecedores` | Link do contrato aceitava `javascript:` | `href` montado sem validar protocolo (a função `urlSeguraContrato` existia e não era usada) | Clique no link executava código | Reutiliza `urlSeguraContrato` (só http/https) | `link.js` | link malicioso não é exibido; link válido mantido | CV |
| A-03 | P0 | Supabase / autenticação | `SUPABASE_KEY`, tabela `dados_casamento` | Qualquer pessoa com a chave pública (repositório público) lê/grava/apaga os dados | Senha validada só no navegador; proteção do banco depende de RLS | Exposição e perda de dados pessoais e financeiros | Script SQL de RLS + reversão; login pelo Supabase Auth implementado e **desligado por padrão** (`autenticacaoSupabase.ativo`) | SQL executado em PostgreSQL 16 com `auth` simulado; login com Auth simulado (7 testes) | anon: 0 linhas e escrita recusada; casal: lê/grava; reversão restaura | DE |
| A-04 | P1 | Persistência / Supabase | `executarSalvamentoNuvem` | Duas abas/dispositivos: a última gravação apagava a anterior sem aviso | Gravação do documento inteiro sem controle de versão | Perda silenciosa de cadastros | Revisão (`_revisao`) com gravação condicional; conflito gera backup "conflito" e aviso | `abas.js` | gravação da aba A preservada; aba B recusada com backup | CV |
| A-05 | P1 | Autenticação | `entrarNoSistema` | Cliques repetidos em "Entrar" disparavam várias entradas | Função assíncrona reentrante | 3 cadeados duplicados no banco, 3 inicializações | Entrada única (trava + botão desativado) | `duplo-login.js` | 3 → 1 | CV |
| A-06 | P1 | Financeiro / Painel | `calcularTotalDevidoDespesaRapida` | Despesa **cancelada** somava no "Total contratado" e "Total pendente" | Status ignorado na fonte única do valor devido | R$ 5.000 cancelados apareciam como dívida em painel, relatórios e PDF | Cancelada: devido = valor efetivamente pago | `financeiro.js` | painel R$ 6.100,30 → R$ 1.100,30 | CV |
| A-07 | P1 | Persistência | `migrarEstrutura` (versão original) | Gravava a linha principal fora da fila de salvamento | Função antiga substituída pela V4 e mantida no código | Caminho que furaria o controle de versão | Removida (código morto) | regressão completa | — | CV |
| A-08 | P2 | Convidados | `atualizarResumoParentescoConvidado/Acompanhante` | "Editar" quebrava em registros sem `parenteDeQuem` | Acesso a propriedade sem verificação | Botão Editar sem resposta para registros antigos/importados | Verificação + texto alternativo | robô | 12 erros → 0 | CV |
| A-09 | P2 | Interface | listener de teclado | Esc não fechava janelas no computador | Tratamento restrito ao celular | Navegação por teclado | Reaproveita o mesmo handler (respeita alterações não salvas) | `excecoes.js` | fecha o modal do topo | CV |
| A-10 | P3 | Backups / PDF | `fazerBackupAutomatico`, `exportarPdfFinanceiroV6` | Data em UTC | `toISOString()` | Após 20h (Cuiabá) o "dia" virava o seguinte | `dataHojeIsoLocal()` | verificação estática | — | CP |
| A-11 | P3 | Código | 8 funções + 1 sobrescrita | 504 linhas mortas | Camadas V4–V8 substituíam funções sem remover as originais | Manutenção confusa, risco de edição no lugar errado | Removidas; substituições explícitas em `window` | robô + 28 funcionais + regressão | sem regressão | CV |
| A-12 | P3 | Código | 4 blocos `catch {}` | Erros silenciados | — | Falhas invisíveis | Registram o motivo (`console.warn`) | estático | — | CV |
| A-13 | P3 | Código | `elContr`, `mostraStatus`, `COR_SUCESSO`, `COR_ERRO`, `esc` | Variáveis nunca usadas | — | — | Removidas | ESLint | 0 avisos | CV |
| A-14 | — | Persistência | F5 após importar | Dados "voltavam" após recarregar | **Ambiente de teste** (`file://` perde o armazenamento no Chromium automatizado); o sistema usa o Supabase | — | Testes passaram a usar HTTP | 36 ciclos + 4×28 testes | sem perda | NR |
| A-15 | P1 | Autenticação (código novo) | `entrarNoSistema` com Auth ativo | Ao expirar a sessão da nuvem, o próprio aparelho era bloqueado por 150 s | Limpeza apagava o token do aparelho | Encontrado na **auditoria final** da própria correção | Mantém o token do aparelho | `auth.js` | entra de novo sem bloqueio | CV |

---

## 3. Verificado e mantido (sem alteração necessária)

| Área | Teste | Resultado |
|---|---|---|
| Cálculo em centavos | 33,33+33,33+33,34; 0,10+0,20; 29 parcelas | valores exatos |
| Pagamento acima do saldo | `financeiro.js` | bloqueado com mensagem |
| Clique duplo em pagamento / fornecedor | `financeiro.js`, `excecoes.js` | 1 registro |
| Mesas | capacidade, duas mesas, recusa, exclusão | sem duplicidade nem vínculo órfão |
| Importação | não-JSON, estrutura errada, IDs duplicados, valor inválido | rejeitadas sem alterar dados |
| Importação/restauração | backup prévio, validação, rollback | já implementados corretamente |
| Nuvem fora do ar | `excecoes.js` | erro claro, sem "sucesso" falso; regrava ao voltar |
| Biblioteca de PDF fora do ar | `excecoes.js` | mensagem clara |
| Banco vazio, texto longo, acentos, emoji | `excecoes.js` | sem erro, sem rolagem horizontal |
| Datas | bissexto, validação dd/mm/aaaa | corretos |
| Console | busca por `console.log/info` | nenhum dado pessoal exposto |
| Desempenho | 1.500 convidados, 300 despesas | listas 9–100 ms, salvar 12–37 ms |
| Responsividade | 320, 375, 768, 1024, 1920 px, todas as telas | sem rolagem horizontal |
| Identidade visual | comparação pixel a pixel | idêntica (diferença só no relógio da contagem) |

---

## 4. Funções centralizadas ou eliminadas

* **Escape HTML:** `escaparRelatorioPagamento`, `escV4` e 9 `esc` locais → delegam a `textoHtmlSeguro`; 1 `esc` sem uso removida.
* **Removidas (substituídas pela camada V4/V8 sem reaproveitamento):** `mostrarSecao`, `salvarConvidado`, `listarConvidados` (original **e** a 1ª substituição V4), `calcularConvidadosPagantes`, `renderizarParcelasApagar`, `lerParcelasApagarDoForm`, `situacaoParcela`, `migrarEstrutura`.
* **Reaproveitadas em vez de duplicadas:** `urlSeguraContrato` (links), handler de Esc do celular (agora também no computador), `fazerBackupAutomatico` (backup de conflito), `calcularTotalPagoDespesaRapida` (despesa cancelada).

---

## 5. Pendências e limitações (declaradas)

| Item | Motivo |
|---|---|
| **RLS e login real (A-03)** | Exige criar usuários e aplicar o SQL no Supabase (`SUPABASE-SEGURANCA.md`). Até lá, a chave pública continua dando acesso ao banco. |
| Supabase real | Bloqueado neste ambiente: todos os testes usaram simulação. Teste login e um salvamento após publicar. |
| Safari/iPhone e Firefox | Só o Chromium estava disponível. Responsividade validada por tamanho de tela, não por navegador. |
| Processo que envia lembretes | Não está no repositório. Se usar a chave pública, o RLS o bloqueará (ver passo 2 do guia). |
| 21 sobrescritas restantes (V4–V8) | Reaproveitam a função original (decoradores). Consolidá-las é refatoração ampla, sem defeito associado encontrado. |
| Datas em UTC (A-10) | Corrigido, mas validado só por leitura do código. |
| Senhas antigas | Continuam no histórico do GitHub. Deixam de valer após ativar o login real. |
| Regra de negócio | Despesa cancelada (A-06) alterou indicadores: confirme se é o comportamento desejado. |

---

## 6. Instruções de atualização sem perda de dados

1. No sistema atual: **Exportar/Importar › Exportar JSON** (cópia de segurança).
2. Publicar o novo `index.html` (merge da branch `auditoria-completa` na `main`).
3. Abrir o site, **Ctrl+Shift+R**, entrar normalmente. Nenhuma migração de estrutura é
   necessária: o único campo novo (`_revisao`) é criado no primeiro salvamento e
   ignorado por backups antigos. Backups e JSONs anteriores continuam importáveis.
4. Se algo der errado: reverter a `main` para `e6bf5b2` e restaurar pelo menu
   *Backups automáticos* ou importar o JSON do passo 1.
5. Quando quiser a proteção do banco: seguir `SUPABASE-SEGURANCA.md` (passos 1–4).
