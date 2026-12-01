// Função agendada: envia notificações de vencimento de parcelas (app fechado).
//
// GET  ?acao=chave      -> devolve a chave pública VAPID (o app usa para se inscrever).
// POST (agendamento)    -> calcula as parcelas que vencem em 7 dias, amanhã ou
//                          venceram ontem e envia para todos os aparelhos inscritos.
//                          Exige o cabeçalho x-cron-segredo (guardado em push_config).
// POST ?teste=1         -> envia uma notificação de teste (mesmo segredo).
// POST ?acao=atividade  -> o app avisa os OUTROS aparelhos sobre alterações
//                          (pagamento, contrato, convidados...). Exige o login do
//                          casal (token do Supabase Auth + usuarios_autorizados);
//                          o aparelho de origem ("origem") não recebe.
//
// As chaves VAPID são geradas na primeira chamada e guardadas em push_config,
// tabela sem acesso pelo app (RLS sem políticas): só esta função (service role) lê.
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const CONTATO = Deno.env.get('VAPID_CONTATO') ?? 'mailto:casamentopaulaefabiojr@gmail.com';
const FUSO = 'America/Cuiaba';
const db = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } });

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type, x-cron-segredo, authorization, apikey, x-client-info', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

type Config = { vapid_publica: string; vapid_privada: string; segredo: string };
async function obterConfig(): Promise<Config> {
  const { data, error } = await db.from('push_config').select('vapid_publica, vapid_privada, segredo').eq('id', 1).single();
  if (error) throw new Error('push_config indisponível: ' + error.message);
  if (data.vapid_publica && data.vapid_privada) return data as Config;
  const k = webpush.generateVAPIDKeys();
  // Só grava se ainda estiver vazio (evita duas chaves em chamadas simultâneas).
  await db.from('push_config').update({ vapid_publica: k.publicKey, vapid_privada: k.privateKey }).eq('id', 1).is('vapid_publica', null);
  const releitura = await db.from('push_config').select('vapid_publica, vapid_privada, segredo').eq('id', 1).single();
  if (releitura.error) throw new Error(releitura.error.message);
  return releitura.data as Config;
}

// ---- Regras de vencimento (mesmas do app: saldo > 0, ignora pagas e canceladas) ----
const dataValida = (t: string) => /^\d{2}\/\d{2}\/\d{4}$/.test(t || '') && (() => { const [d, m, a] = t.split('/').map(Number); return m >= 1 && m <= 12 && d >= 1 && d <= new Date(a, m, 0).getDate(); })();
const numero = (v: unknown): number => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const s = String(v ?? '').trim(); if (!s) return 0;
  if (/R\$|,/.test(s) || /^\d{1,3}(\.\d{3})+$/.test(s)) { const n = Number(s.replace(/[^\d,]/g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0; }
  const n = Number(s); return Number.isFinite(n) ? n : 0;
};
// deno-lint-ignore no-explicit-any
const pagoParcela = (p: any) => { if (!p || p.cancelada) return 0; const v = numero(p.valorPago); if (v > 0) return v; return p.pagamento && dataValida(p.pagamento) ? numero(p.valor) : 0; };
const moeda = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export function hojeNoFuso(agora = new Date()): [number, number, number] {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora).split('-').map(Number);
  return [p[0], p[1], p[2]];
}
export function diasAte(venc: string, hoje: [number, number, number]): number | null {
  if (!dataValida(venc)) return null;
  const [d, m, a] = venc.split('/').map(Number);
  return Math.round((Date.UTC(a, m - 1, d) - Date.UTC(hoje[0], hoje[1] - 1, hoje[2])) / 86400000);
}
// Dias exatos (a função roda 1x por dia): 7 dias antes, 1 dia antes, 1 dia depois.
// deno-lint-ignore no-explicit-any
export function avisosDoDia(dados: any, hoje: [number, number, number]) {
  const avisos: { dias: number; texto: string }[] = [];
  for (const despesa of (dados?.despesas ?? [])) {
    if (!despesa || /cancel/i.test(String(despesa.status ?? ''))) continue;
    (despesa.parcelas ?? []).forEach((p: any, i: number) => { // deno-lint-ignore no-explicit-any
      if (!p || p.cancelada) return;
      const saldo = Math.max(0, Math.round((numero(p.valor) - pagoParcela(p)) * 100) / 100);
      if (saldo <= 0.009) return;
      const dias = diasAte(p.vencimento, hoje);
      if (dias !== 7 && dias !== 1 && dias !== -1) return;
      const rotulo = p.rotulo || (i === 0 && p.entrada ? 'Entrada' : `${i + 1}ª parcela`);
      const quando = dias === 7 ? 'vence em 7 dias' : dias === 1 ? 'vence amanhã' : 'venceu ontem';
      avisos.push({ dias, texto: `${despesa.descricao || 'Despesa'} — ${rotulo} de ${moeda(saldo)} ${quando} (${p.vencimento}).` });
    });
  }
  return avisos.sort((a, b) => a.dias - b.dias);
}

async function enviarParaTodos(cfg: Config, mensagem: { titulo: string; corpo: string; tag: string }, exceto = '') {
  webpush.setVapidDetails(CONTATO, cfg.vapid_publica, cfg.vapid_privada);
  const { data: todas, error } = await db.from('push_inscricoes').select('endpoint, p256dh, auth');
  if (error) throw new Error(error.message);
  const inscricoes = (todas ?? []).filter((s) => !exceto || s.endpoint !== exceto);
  let enviados = 0, removidos = 0, falhas = 0;
  for (const s of inscricoes) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(mensagem), { TTL: 60 * 60 * 12, urgency: 'normal' });
      enviados++;
    } catch (erro) {
      const status = (erro as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) { await db.from('push_inscricoes').delete().eq('endpoint', s.endpoint); removidos++; }
      else { falhas++; console.error('Falha ao enviar para um aparelho:', status, (erro as Error).message); }
    }
  }
  return { aparelhos: inscricoes.length, enviados, removidos, falhas };
}

// Alterações feitas no app: só o casal logado pode pedir o envio.
async function avisarAtividade(req: Request, cfg: Config) {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return json({ erro: 'Não autorizado' }, 401);
  const { data: u, error: erroUsuario } = await db.auth.getUser(token);
  if (erroUsuario || !u?.user) return json({ erro: 'Não autorizado' }, 401);
  const { data: autorizado, error: erroLista } = await db.from('usuarios_autorizados').select('user_id').eq('user_id', u.user.id).maybeSingle();
  if (erroLista) throw new Error(erroLista.message);
  if (!autorizado) return json({ erro: 'Sem permissão' }, 403);
  // deno-lint-ignore no-explicit-any
  const corpo: any = await req.json().catch(() => ({}));
  const titulo = String(corpo?.titulo ?? '').trim().slice(0, 120);
  const texto = String(corpo?.corpo ?? '').trim().slice(0, 700);
  if (!titulo) return json({ erro: 'Mensagem vazia' }, 400);
  const origem = String(corpo?.origem ?? '').slice(0, 1000);
  return json(await enviarParaTodos(cfg, { titulo, corpo: texto, tag: 'atividade-' + Date.now() }, origem));
}

if (import.meta.main) Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  const url = new URL(req.url);
  try {
    const cfg = await obterConfig();
    if (req.method === 'GET' && url.searchParams.get('acao') === 'chave') return json({ publicKey: cfg.vapid_publica });
    if (req.method !== 'POST') return json({ erro: 'Método não permitido' }, 405);
    if (url.searchParams.get('acao') === 'atividade') return await avisarAtividade(req, cfg);
    if (req.headers.get('x-cron-segredo') !== cfg.segredo) return json({ erro: 'Não autorizado' }, 401);
    if (url.searchParams.get('teste') === '1') {
      return json(await enviarParaTodos(cfg, { titulo: 'Teste de notificação', corpo: 'As notificações do casamento estão funcionando.', tag: 'teste' }));
    }
    const { data: linhas, error } = await db.from('dados_casamento').select('id, "Dados"').is('Dados->>_tipo', null).order('id', { ascending: true }).limit(1);
    if (error) throw new Error(error.message);
    const avisos = avisosDoDia(linhas?.[0]?.Dados, hojeNoFuso());
    if (!avisos.length) return json({ avisos: 0, enviados: 0 });
    const vencidas = avisos.filter((a) => a.dias < 0).length;
    const titulo = avisos.length === 1 ? 'Parcela do casamento' : `Parcelas do casamento: ${avisos.length} aviso(s)` + (vencidas ? ` · ${vencidas} vencida(s)` : '');
    const corpo = avisos.slice(0, 4).map((a) => a.texto).join('\n') + (avisos.length > 4 ? `\n… e mais ${avisos.length - 4}.` : '');
    return json({ avisos: avisos.length, ...(await enviarParaTodos(cfg, { titulo, corpo, tag: 'parcelas-' + hojeNoFuso().join('-') })) });
  } catch (erro) {
    console.error(erro);
    return json({ erro: (erro as Error).message }, 500);
  }
});
