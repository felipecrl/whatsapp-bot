/**
 * Meta do COD (Warzone, MW4, BO7) via API pública do MetaRadar (gratuita, sem chave).
 * Docs e termos: https://metaradar.gg/developers
 *
 * Termos que respeitamos aqui:
 *  - Crédito "Data by MetaRadar" com link (a própria API devolve em `attribution`)
 *  - Cache — máximo 1 fetch/hora (cache em memória com TTL)
 *  - Uso apenas para exibição
 */
const config = require('../config');

/** Jogos suportados e apelidos (sem diferenciar maiúsculas/acentos). */
const GAMES = [
  { slug: 'warzone', label: 'Warzone', aliases: ['warzone', 'wz', 'zone'] },
  { slug: 'modernwarfare4', label: 'MW4', aliases: ['mw4', 'mw 4', 'modernwarfare4', 'modern warfare 4'] },
  { slug: 'blackops7', label: 'BO7', aliases: ['bo7', 'bo 7', 'blackops7', 'black ops 7'] },
];

const ALIAS_MAP = new Map();
for (const g of GAMES) for (const a of g.aliases) ALIAS_MAP.set(a, g);

/** Resolve um jogo pelo apelido (ex.: "mw4" → { slug, label }). null se desconhecido. */
function resolveGame(input) {
  return ALIAS_MAP.get(norm(String(input).trim())) || null;
}

/** Info do jogo pelo slug (para as mensagens). */
function gameInfo(slug) {
  return GAMES.find((g) => g.slug === String(slug).trim().toLowerCase()) || {
    slug: String(slug),
    label: String(slug),
  };
}

/**
 * Separa o jogo do final de "!Arma <nome> [jogo]".
 * Ex.: "kg7 mw4" → { name: 'kg7', game: MW4 }; "axion" → { name: 'axion', game: null }.
 */
function splitGame(query) {
  const q = norm(String(query).trim());
  if (!q) return { name: '', game: null };
  for (const a of [...ALIAS_MAP.keys()].sort((x, y) => y.length - x.length)) {
    if (q === a) return { name: '', game: ALIAS_MAP.get(a) };
    if (q.endsWith(' ' + a)) {
      return { name: q.slice(0, q.length - a.length).trim(), game: ALIAS_MAP.get(a) };
    }
  }
  return { name: q, game: null };
}

// Cache POR JOGO (termo 3 da API: máx. 1 fetch/hora por feed)
const cache = new Map(); // game → { data, fetchedAt }

/** Busca a meta (com cache em memória para respeitar o limite de 1 fetch/hora). */
async function getMeta(game = config.warzone.game) {
  const slug = String(game).trim().toLowerCase();
  const ttl = config.warzone.cacheTtlMs;
  const hit = cache.get(slug);
  if (hit && Date.now() - hit.fetchedAt < ttl) {
    return hit.data;
  }
  const url = `${config.warzone.apiBase}/meta/${slug}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`MetaRadar respondeu HTTP ${res.status} (jogo: ${slug})`);
    const data = await res.json();
    if (!Array.isArray(data.weapons) || data.weapons.length === 0) {
      throw new Error(`MetaRadar não retornou armas para o jogo "${slug}"`);
    }
    cache.set(slug, { data, fetchedAt: Date.now() });
    return data;
  } catch (err) {
    if (hit && hit.data) {
      console.warn(`⚠️  MetaRadar falhou (${err.message}); usando cache antigo para "${slug}".`);
      return hit.data;
    }
    throw err;
  }
}

/** Normaliza texto: minúsculas, sem acentos, espaços colapsados. */
function norm(s) {
  return String(s)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Normalização agressiva: também remove hífen/barras ("kg7" casa com "KG-7 Vulcan"). */
function normAggr(s) {
  return norm(s).replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
}

/**
 * Acha a arma que melhor casa com a consulta (sem diferenciar maiúsculas/acentos/hífens/espaços).
 * Ex.: "axion", "csg 35", "kg7", "vel46" → arma certa.
 * As armas já chegam ordenadas por rank: em empate, vence a mais ranqueada.
 */
function findWeapon(meta, query) {
  const q = normAggr(query);
  if (!q) return null;
  const qns = q.replace(/ /g, ''); // consulta sem espaços

  let best = null;
  let bestScore = 0;

  for (const w of meta.weapons || []) {
    const name = normAggr(w.name);
    const nns = name.replace(/ /g, '');
    let score = 0;
    if (name === q || nns === qns) score = 100;
    else if (qns.length < 3) score = 0; // consulta muito curta: só aceite match exato
    else if (nns.startsWith(qns)) score = 80; // "kg7" → KG-7 Vulcan; "vel46" → VEL 46
    else if (nns.includes(qns)) score = 60;
    else if (name.startsWith(q)) score = 75;
    else if (name.includes(q)) score = 55;
    else {
      // Consulta por tokens: "kg 7 vulcan" casa com "KG-7 Vulcan"
      const tokens = q.split(' ').filter(Boolean);
      if (tokens.length > 1 && tokens.every((t) => name.includes(t))) score = 50;
      else if (tokens.length > 1 && name.includes(tokens[0])) score = 40; // ex.: "axion ar" → Axion
    }
    if (score > bestScore) {
      best = w;
      bestScore = score;
    }
  }
  return best;
}

/** Armas parecidas (para a dica quando o nome não é encontrado). */
function similarWeapons(meta, query, limit = 6) {
  const q = normAggr(query);
  const tokens = q.split(' ').filter((t) => t.length >= 3);
  const cands = (meta.weapons || [])
    .filter((w) => {
      const name = normAggr(w.name);
      return name.includes(q) || tokens.some((t) => name.includes(t));
    })
    .slice(0, limit);
  const list = (cands.length ? cands : (meta.weapons || []).slice(0, limit))
    .map((w) => w.name)
    .join(', ');
  return list;
}

function changeTag(w) {
  if (!w.change) return '';
  if (w.change === 'buff') return ' ⬆buff';
  if (w.change === 'nerf') return ' ⬇nerf';
  return ' 🔧ajustada';
}

/**
 * A API do MetaRadar NÃO oferece PT-BR (testado: ?lang, ?locale e Accept-Language
 * não mudam nada). Nomes de armas/acessórios já vêm como no jogo (mesmo na BR),
 * então traduzimos aqui apenas as palavras de "interface" (slots e labels).
 * Palavras novas/ignoradas caem de volta para o texto original em inglês.
 */
const SLOT_PT = {
  optic: 'Lente',
  muzzle: 'Calote',
  barrel: 'Canhão',
  underbarrel: 'Braço',
  magazine: 'Pente',
  'rear grip': 'Grip traseiro',
  stock: 'Coronha',
  laser: 'Laser',
};

function ptSlot(slot) {
  return SLOT_PT[String(slot).toLowerCase()] || slot;
}

function ptLabel(label) {
  if (!label) return label;
  return String(label)
    .replace(/close range/gi, 'Curta distância')
    .replace(/long range/gi, 'Longo alcance')
    .replace(/\baggressive\b/gi, 'Agressiva')
    .replace(/\bsniper\b/gi, 'Sniper')
    .replace(/\butility\b/gi, 'Utilitária')
    .replace(/\bbalanced\b/gi, 'Equilibrada');
}

function attribution(meta) {
  const a = meta.attribution || {};
  return `📊 ${a.text || 'Data by MetaRadar'} — ${a.url || 'https://metaradar.gg/'}`;
}

/** Cabeçalho da meta (temporada/patch + crédito único) — usado na mensagem de intro do !Meta.
 * O crédito aparece SÓ AQUI (termo 1 da API: "credit MetaRadar com link visível"),
 * assim os cards das armas ficam limpos e curtos.
 */
function metaIntro(meta) {
  const lines = [`🎯 META ${meta.game?.name || 'WARZONE'} — ${meta.season || 'temporada atual'}`];
  if (meta.latestPatch?.title) lines.push(`Patch: ${meta.latestPatch.title}`);
  lines.push('');
  lines.push(attribution(meta));
  return lines.join('\n');
}

/** Corpo do card de uma arma (papel, build, código) — compartilhado por card e arma única */
function weaponBody(w) {
  const lines = [];
  if (w.role) lines.push(`Papel: ${ptLabel(w.role)}`);
  lines.push('');
  if (w.build?.attachments?.length) {
    lines.push(`Build recomendada — ${ptLabel(w.build.label)}:`);
    for (const a of w.build.attachments) lines.push(`• ${ptSlot(a.slot)}: ${a.name}`);
    if (w.build.shareCode) {
      lines.push('');
      lines.push(`🎮 Código: ${w.build.shareCode}`);
      lines.push('(copia, cola no jogo e bora)');
    }
  } else {
    lines.push('Build ainda não disponível — a IA do MetaRadar ainda não calculou essa arma. 🤖');
  }
  return lines;
}

/** Build de uma arma específica — usado pelo !Arma <nome> */
function formatWeapon(w, meta) {
  const lines = [
    `🔫 ${w.name} (${w.class}) — Tier ${w.tierLetter}${changeTag(w)}`,
    ...weaponBody(w),
    '',
    attribution(meta),
  ];
  return lines.join('\n');
}

const RANK_LABELS = ['🥇 1º lugar', '🥈 2º lugar', '🥉 3º lugar', '4º lugar', '5º lugar'];

/** Card de UMA arma com posição no ranking — uma mensagem por card (layout do !Meta).
 * Sem crédito aqui: ele já foi mostrado na intro (metaIntro).
 */
function formatCard(w, meta, rank = 0) {
  const lines = [
    `${RANK_LABELS[rank] || `${w.rank}º lugar`} — 🔫 ${w.name} (${w.class}) · Tier ${w.tierLetter}${changeTag(w)}`,
    ...weaponBody(w),
  ];
  return lines.join('\n');
}

/** Top N (padrão 5) como ARRAY de cards — o bot envia 1 mensagem por arma */
function top5Cards(meta, n = 5) {
  return (meta.weapons || []).slice(0, n).map((w, i) => formatCard(w, meta, i));
}

/**
 * !Diff — buff/nerf/ajuste do último patch.
 * A API já devolve w.change ('buff' | 'nerf' | outro) em cada arma — zero fetch extra.
 * Uma única mensagem (igual ao !Arma): o crédito vai aqui (termo 1 da API).
 */
function diffList(meta) {
  const weapons = meta.weapons || [];
  const buffs = weapons.filter((w) => w.change === 'buff');
  const nerfs = weapons.filter((w) => w.change === 'nerf');
  const tweaked = weapons.filter((w) => w.change && w.change !== 'buff' && w.change !== 'nerf');

  const lines = [`📊 DIFF do último patch — ${meta.game?.name || 'WARZONE'}`];
  if (meta.latestPatch?.title) lines.push(`Patch: ${meta.latestPatch.title}`);
  lines.push('');

  const section = (emoji, titulo, lista) =>
    lista.length
      ? `${emoji} ${titulo}: ${lista.map((w) => `${w.name} (Tier ${w.tierLetter})`).join(', ')}`
      : null;

  const secoes = [
    section('⬆', 'BUFF (ficou mais forte)', buffs),
    section('⬇', 'NERF (ficou mais fraca)', nerfs),
    section('🔧', 'Ajustada', tweaked),
  ].filter(Boolean);

  if (!secoes.length) {
    lines.push('🕊️ Patch pacífico: nenhum buff/nerf registrado.\nOu a Activision está dormindo, ou tudo já é perfeito. 😌');
  } else {
    lines.push(...secoes);
    lines.push('');
    lines.push('Seu loadout sofreu? Manda !Arma <nome> que eu te mostro o build novo 😉');
  }
  lines.push('');
  lines.push(attribution(meta));
  return lines.join('\n');
}

module.exports = {
  getMeta,
  findWeapon,
  similarWeapons,
  metaIntro,
  top5Cards,
  formatWeapon,
  diffList,
  resolveGame,
  gameInfo,
  splitGame,
};
