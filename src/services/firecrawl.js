'use strict';
/**
 * 🔥 Firecrawl: busca geral na internet (https://firecrawl.dev), pela API deles.
 * É um conector: liga, desliga e recebe a chave na aba Conectores do painel (core/connectors.js).
 */
const connectors = require('../core/connectors');

const API = (process.env.FIRECRAWL_URL || 'https://api.firecrawl.dev').replace(/\/+$/, '');
const TIMEOUT_MS = 12000;
const LIMIT = 10; // o preço é o mesmo de 1 a 10
const RESULTS = 8; // quantos ficam, depois de tirar o que não serve
const MAX_TEXT = 700; // de cada resultado: o trecho que bate com a pergunta já vem primeiro
// vídeo e rede social: título chamativo e quase nenhum texto que sirva de fonte. O filtro é feito aqui:
// com o excludeDomains do serviço, metade dos links volta como redirecionamento do Google
const SOCIAL_RE = /(^|\.)(youtube|instagram|facebook|tiktok|x|twitter|pinterest|kwai|threads)\.(com|net)$/;

const WHY = {
  401: 'a chave do Firecrawl não foi aceita',
  402: 'os créditos do Firecrawl deste mês acabaram',
  403: 'a chave do Firecrawl não foi aceita',
  429: 'o Firecrawl pediu para esperar (muitas buscas em pouco tempo)',
};

const clean = (s) => String(s || '').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '').replace(/\s+/g, ' ').trim();

/** Um resultado limpo, ou null se não serve. Link que só redireciona (google.com/goto...) não vai para o grupo. */
function toResult(r) {
  let url;
  try {
    url = new URL(r.url);
  } catch {
    return null;
  }
  const title = clean(r.title).slice(0, 160);
  const text = clean(r.description).slice(0, MAX_TEXT);
  if (!/^https?:$/.test(url.protocol) || !(title || text)) return null;
  const redirect = /(^|\.)google\.[a-z.]+$/.test(url.hostname) && /^\/(goto|url)\b/.test(url.pathname);
  return { title, text, site: redirect ? '' : url.hostname.replace(/^www\./, ''), url: redirect ? '' : url.href };
}

/** Busca na internet. recent: só páginas da última semana. */
async function search({ query, recent = false }, { key }) {
  let res;
  let body;
  try {
    res = await fetch(`${API}/v2/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify({ query, limit: LIMIT, country: 'BR', ...(recent ? { tbs: 'qdr:w' } : {}) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = await res.json().catch(() => ({}));
  } catch (err) {
    throw new Error(err.name === 'TimeoutError' ? `o Firecrawl não respondeu em ${TIMEOUT_MS / 1000}s` : `sem conexão com o Firecrawl (${err.cause?.code || err.message})`);
  }
  if (!res.ok || body.success === false) throw new Error(WHY[res.status] || `o Firecrawl respondeu HTTP ${res.status}`);
  const all = ((body.data && body.data.web) || []).map(toResult).filter(Boolean);
  const good = all.filter((r) => !SOCIAL_RE.test(r.site));
  const data = (good.length ? good : all).slice(0, RESULTS);
  return { data, cost: Number(body.creditsUsed) || 0 };
}

connectors.define('firecrawl', {
  name: 'Firecrawl',
  site: 'https://www.firecrawl.dev',
  help: 'Busca na internet: fatos, notícias, placares e preços.',
  usedBy: ['pesquisa'],
  sends: 'O texto da pergunta, sem o nome de quem perguntou, sem o grupo e sem menções ou telefones.',
  env: 'FIRECRAWL_API_KEY',
  keyOptional: true,
  keyHelp: 'Crie uma conta grátis no site e copie a chave (começa com fc-). Sem chave também funciona, com um limite bem menor de buscas.',
  unit: 'créditos',
  monthlyFree: 1000,
  actions: { buscar: search },
});

module.exports = { search };
