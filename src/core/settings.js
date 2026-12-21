'use strict';
/**
 * ⚙️ Opções que o painel muda com o bot rodando: grupos, comandos por grupo, admins, cota,
 * conversas diretas, boas-vindas, os modelos de IA (texto, imagem, música e vídeo) e seus ajustes, o nome de
 * cada comando, o tempo dos jogos, os avisos e a galeria.
 *
 * O valor salvo no painel fica em data/painel.json e vale por cima do .env; "voltar ao .env"
 * apaga o valor do painel. config.js monta essas opções por aqui (build), então o .env e o
 * painel passam pelo mesmo leitor. Este módulo não lê config.js (config.js é quem o usa).
 */
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', '..', 'data', 'painel.json');

// ===== Leitores (texto do .env → valor) =====
function bool(raw, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  return String(raw).trim().toLowerCase() === 'true';
}

function list(raw) {
  return String(raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Ligado, a não ser que diga o contrário (false, 0, não). */
function onUnlessOff(raw) {
  return !/^(false|0|nao|não|no)$/i.test(String(raw || 'true').trim());
}

/** Número inteiro entre min e max (texto vazio ou inválido = padrão). */
function intBetween(min, max, fallback) {
  return (raw) => {
    const n = parseInt(String(raw ?? '').trim(), 10);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
}

function positiveInt(raw, fallback) {
  return Math.max(1, parseInt(raw || String(fallback), 10) || fallback);
}

/** Número inteiro de no mínimo `min` (texto vazio ou inválido = padrão). */
function intAtLeast(min, fallback) {
  return (raw) => {
    const n = parseInt(String(raw ?? '').trim() || String(fallback), 10);
    return Math.max(min, Number.isFinite(n) ? n : fallback);
  };
}

/** Texto minúsculo e sem espaços nas pontas, com padrão quando vazio (nomes de modelo). */
function lowerOr(fallback) {
  return (raw) => String(raw || '').trim().toLowerCase() || fallback;
}

/**
 * Permissões de comandos por grupo (GROUP_COMMANDS).
 * Formato:  grupo1:cmd1,cmd2;grupo2:all
 *   - comandos sem "!", minúsculos: pesquisa, resumo, meta, arma
 *   - "all" = libera tudo naquele grupo
 *   - grupo fora da lista = todos os comandos liberados (padrão)
 * Retorna Map<string, Set<string>> (id do grupo → conjunto de comandos).
 */
function parseGroupCommands(raw) {
  const map = new Map();
  for (const entry of String(raw || '').split(';')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const idx = trimmed.indexOf(':');
    if (idx <= 0) {
      console.warn(`⚠️  GROUP_COMMANDS: entrada ignorada (falta ":") — "${trimmed}"`);
      continue;
    }
    const id = trimmed.slice(0, idx).trim().toLowerCase();
    const cmds = trimmed
      .slice(idx + 1)
      .split(',')
      .map((s) => s.trim().toLowerCase().replace(/^!/, ''))
      .filter(Boolean);
    if (!id) continue;
    map.set(id, new Set(cmds));
  }
  return map;
}

/** Map de GROUP_COMMANDS → texto no formato do .env. */
function formatGroupCommands(map) {
  return [...map.entries()].map(([id, cmds]) => `${id}:${[...cmds].join(',')}`).join(';');
}

/**
 * O nome de cada comando: [opção do .env, campo do config, nome padrão, chave em GROUP_COMMANDS].
 * O config guarda minúsculo (a comparação ignora maiúsculas); o painel mostra como foi escrito.
 */
const COMMANDS = [
  ['COMMAND', 'command', '!Pesquisa', 'pesquisa'],
  ['RESUMO_COMMAND', 'resumoCommand', '!Resumo', 'resumo'],
  ['ZOA_COMMAND', 'zoaCommand', '!Zoa', 'zoa'],
  ['DUELO_COMMAND', 'dueloCommand', '!Duelo', 'duelo'],
  ['TRADUZA_COMMAND', 'traduzaCommand', '!Traduza', 'traduza'],
  ['MELHORA_COMMAND', 'melhoraCommand', '!Melhora', 'melhora'],
  ['DECISAO_COMMAND', 'decisaoCommand', '!Decisão', 'decisao'],
  ['PIADA_COMMAND', 'piadaCommand', '!Piada', 'piada'],
  ['HOROSCOPO_COMMAND', 'horoscopoCommand', '!Horóscopo', 'horoscopo'],
  ['RECEITA_COMMAND', 'receitaCommand', '!Receita', 'receita'],
  ['DRINK_COMMAND', 'drinkCommand', '!Drink', 'drink'],
  ['MEME_COMMAND', 'memeCommand', '!Meme', 'meme'],
  ['FIGURINHA_COMMAND', 'figurinhaCommand', '!Figurinha', 'figurinha'],
  ['MUSICA_COMMAND', 'musicaCommand', '!Musica', 'musica'],
  ['VIDEO_COMMAND', 'videoCommand', '!Video', 'video'],
  ['SEG10_COMMAND', 'seg10Command', '!10seg', 'seg10'],
  ['QUIZ_COMMAND', 'quizCommand', '!Quiz', 'quiz'],
  ['VOTACAO_COMMAND', 'votacaoCommand', '!Votação', 'votacao'],
  ['IMPOSTOR_COMMAND', 'impostorCommand', '!Impostor', 'impostor'],
  ['META_COMMAND', 'metaCommand', '!Meta', 'meta'],
  ['ARMA_COMMAND', 'armaCommand', '!Arma', 'arma'],
  ['DIFF_COMMAND', 'diffCommand', '!Diff', 'diff'],
  ['TOP10_COMMAND', 'top10Command', '!Top10', 'top10'],
  ['QUEMDISSE_COMMAND', 'quemDisseCommand', '!QuemDisse', 'quemdisse'],
  ['CLIMA_COMMAND', 'climaCommand', '!Clima', 'clima'],
  ['MEGA_COMMAND', 'megaCommand', '!Mega', 'mega'],
  ['DOLAR_COMMAND', 'dolarCommand', '!Dolar', 'dolar'],
  ['HELP_COMMAND', 'helpCommand', '!Comandos', null],
  ['LIST_GROUPS_COMMAND', 'listGroupsCommand', '!Grupos', null],
];

/** Opções de número inteiro: [opção, mínimo, padrão, onde fica no config]. */
const NUMBERS = [
  ['SEG10_WINDOW_SEC', 3, 10, (c, v) => { c.seg10WindowSec = v; }],
  ['QUIZ_WINDOW_SEC', 5, 60, (c, v) => { c.quizWindowSec = v; }],
  ['VOTACAO_WINDOW_SEC', 10, 300, (c, v) => { c.votacaoWindowSec = v; }],
  ['IMPOSTOR_WINDOW_SEC', 10, 45, (c, v) => { c.impostorWindowSec = v; }],
  ['RESUMO_MAX_MESSAGES', 20, 150, (c, v) => { c.resumoMaxMessages = v; }],
  ['HISTORIA_MAX_MESSAGES', 100, 5000, (c, v) => { c.historiaMaxMessages = v; }],
  ['AI_TIMEOUT_MS', 5000, 180000, (c, v) => { c.ai.timeoutMs = v; }],
  ['AI_CLOUD_LIMIT_USD', 1, 20, (c, v) => { c.ai.cloudLimitUsd = v; }],
  ['GALERIA_DIAS', 0, 7, (c, v) => { c.galeria.days = v; }],
];

// ===== As opções =====
// build: texto → valor | assign: põe o valor no objeto de config (o código lê na hora do uso)
const DEFS = {
  ALLOWED_GROUPS: {
    build: list,
    assign: (c, v) => {
      c.groups = v;
    },
  },
  GROUP_COMMANDS: {
    build: parseGroupCommands,
    assign: (c, v) => {
      c.groupCommands = v;
    },
  },
  ADMIN_IDS: {
    build: list,
    assign: (c, v) => {
      c.adminIds = v;
    },
  },
  MAX_PER_DAY: {
    build: (raw) => positiveInt(raw, 10),
    assign: (c, v) => {
      c.rateLimit.maxPerDay = v;
    },
  },
  MAX_PENDING_PER_PERSON: {
    build: (raw) => positiveInt(raw, 1),
    assign: (c, v) => {
      c.rateLimit.maxPendingPerPerson = v;
    },
  },
  ALLOW_DIRECT: {
    build: (raw) => bool(raw, false),
    assign: (c, v) => {
      c.allowDirect = v;
    },
  },
  WELCOME_GOODBYE: {
    build: (raw) => bool(raw, true),
    assign: (c, v) => {
      c.welcomeGoodbye = v;
    },
  },
  // ===== Modelos =====
  AI_MODEL: {
    build: (raw) => String(raw || '').trim(),
    assign: (c, v) => {
      c.ai.model = v;
    },
  },
  // "serviço/modelo" de um serviço da internet (core/aiServices.js); vazio = só a IA local
  AI_CLOUD_MODEL: {
    build: (raw) => String(raw || '').trim(),
    assign: (c, v) => {
      c.ai.cloudModel = v;
    },
  },
  // os comandos que leem a conversa do grupo também usam o serviço da internet?
  AI_CLOUD_GROUP_MESSAGES: {
    build: (raw) => bool(raw, true),
    assign: (c, v) => {
      c.ai.cloudGroupMessages = v;
    },
  },
  // o serviço da internet pode usar a busca dele? (cobrada à parte)
  AI_CLOUD_SEARCH: {
    build: (raw) => bool(raw, true),
    assign: (c, v) => {
      c.ai.cloudSearch = v;
    },
  },
  // "serviço/modelo" que desenha o !Meme e a !Figurinha (core/aiServices.js); vazio = só o ComfyUI
  IMAGE_CLOUD_MODEL: {
    build: (raw) => String(raw || '').trim(),
    assign: (c, v) => {
      c.ai.cloudImageModel = v;
    },
  },
  // "serviço/modelo" que canta o !Musica (core/aiServices.js); vazio = só o ComfyUI
  MUSIC_CLOUD_MODEL: {
    build: (raw) => String(raw || '').trim(),
    assign: (c, v) => {
      c.ai.cloudMusicModel = v;
    },
  },
  // "serviço/modelo" que faz o !Video, e o que faz o !Video com foto (core/aiServices.js); vazio = só o ComfyUI
  VIDEO_CLOUD_MODEL: {
    build: (raw) => String(raw || '').trim(),
    assign: (c, v) => {
      c.ai.cloudVideoModel = v;
    },
  },
  VIDEO_PHOTO_CLOUD_MODEL: {
    build: (raw) => String(raw || '').trim(),
    assign: (c, v) => {
      c.ai.cloudVideoPhotoModel = v;
    },
  },
  // as fotos (!Meme com foto) também vão para o serviço da internet?
  AI_CLOUD_PHOTOS: {
    build: (raw) => bool(raw, true),
    assign: (c, v) => {
      c.ai.cloudPhotos = v;
    },
  },
  AI_MAX_TOKENS: {
    build: (raw) => Math.max(64, parseInt(raw || '512', 10) || 512),
    assign: (c, v) => {
      c.ai.maxTokens = v;
    },
  },
  AI_TEMPERATURE: {
    build: (raw) => {
      const n = parseFloat(String(raw || '0.7').replace(',', '.'));
      return Number.isFinite(n) ? Math.min(2, Math.max(0, n)) : 0.7;
    },
    assign: (c, v) => {
      c.ai.temperature = v;
    },
  },
  // false = responde direto, sem raciocinar antes (ver askAI)
  AI_REASONING: {
    build: onUnlessOff,
    assign: (c, v) => {
      c.ai.reasoning = v;
    },
  },
  AI_WARMUP_AFTER_MEDIA: {
    build: onUnlessOff,
    assign: (c, v) => {
      c.ai.warmAfterMedia = v;
    },
  },
  IMAGE_MODEL: {
    build: lowerOr('qwen21'),
    assign: (c, v) => {
      c.comfyui.imageModel = v;
    },
  },
  // um dos nomes do ResolutionSelector do ComfyUI: "1:1 (Square)", "3:4 (Portrait Standard)"...
  IMAGE_ASPECT_RATIO: {
    build: (raw) => String(raw || '').trim() || '1:1 (Square)',
    assign: (c, v) => {
      c.comfyui.aspectRatio = v;
    },
  },
  MUSIC_MODEL: {
    build: lowerOr('acestep-xl'),
    assign: (c, v) => {
      c.musica.model = v;
    },
  },
  // vazio = automática, pelo ritmo e pela letra
  MUSICA_DURATION_SEC: {
    build: intBetween(15, 180, null),
    assign: (c, v) => {
      c.musica.durationSec = v;
    },
  },
  VIDEO_FAST_MODE: {
    build: (raw) => bool(raw, true),
    assign: (c, v) => {
      c.video.fastMode = v;
    },
  },
  VIDEO_DURATION_SEC: {
    build: intBetween(1, 8, 5),
    assign: (c, v) => {
      c.video.durationSec = v;
    },
  },
  // quadrado | vertical | horizontal; "personalizado" = o VIDEO_WIDTH x VIDEO_HEIGHT do .env
  VIDEO_FORMAT: {
    build: (raw) => {
      const v = String(raw || '').trim().toLowerCase();
      if (['quadrado', 'vertical', 'horizontal'].includes(v)) return v;
      return process.env.VIDEO_WIDTH || process.env.VIDEO_HEIGHT ? 'personalizado' : 'quadrado';
    },
    assign: (c, v) => {
      c.video.format = v;
    },
  },
  VIDEO_PHOTO_MODEL: {
    build: lowerOr('auto'),
    assign: (c, v) => {
      c.video.photoModel = v;
    },
  },
  // ===== Diversos =====
  PIX_KEY: {
    build: (raw) => String(raw || '').trim(),
    assign: (c, v) => {
      c.pixKey = v;
    },
  },
  VERBOSE: {
    build: (raw) => bool(raw, false),
    assign: (c, v) => {
      c.verbose = v;
    },
  },
  // ===== Avisos quando algo cai (core/health.js) =====
  // off | bot (conversa do próprio número do bot) | admins (cada admin no privado)
  ALERT_WHATSAPP: {
    build: (raw) => {
      const v = String(raw || '').trim().toLowerCase();
      return ['off', 'bot', 'admins'].includes(v) ? v : 'bot';
    },
    assign: (c, v) => {
      c.alerts.whatsapp = v;
    },
  },
  // no privado de cada admin do Telegram (ADMIN_IDS terminado em @tg)
  ALERT_TELEGRAM: {
    build: (raw) => bool(raw, true),
    assign: (c, v) => {
      c.alerts.telegram = v;
    },
  },
  ALERT_MAC: {
    build: (raw) => bool(raw, true),
    assign: (c, v) => {
      c.alerts.mac = v;
    },
  },
};
for (const [key, min, fallback, assign] of NUMBERS) DEFS[key] = { build: intAtLeast(min, fallback), assign };
for (const [key, field, fallback] of COMMANDS) {
  DEFS[key] = {
    build: (raw) => (String(raw || '').trim() || fallback).toLowerCase(),
    assign: (c, v) => {
      c[field] = v;
    },
  };
}

// ===== Valores salvos pelo painel =====
function load() {
  try {
    const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    const overrides = {};
    for (const [key, value] of Object.entries(saved.overrides || {})) {
      if (DEFS[key] && typeof value === 'string') overrides[key] = value;
    }
    return overrides;
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn(`⚠️  Painel: não consegui ler ${FILE} (${err.message}); usando só o .env`);
    return {};
  }
}
let overrides = load();

function save() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ updatedAt: new Date().toISOString(), overrides }, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}

/** Texto em vigor da opção: o do painel, senão o do .env. */
function raw(key) {
  if (Object.prototype.hasOwnProperty.call(overrides, key)) return overrides[key];
  return process.env[key] ?? '';
}

/** Valor da opção para o config.js (na partida). */
function build(key) {
  return DEFS[key].build(raw(key));
}

const listeners = [];
/** Avisa quando uma opção muda (ex.: recalcular os admins). */
function onChange(fn) {
  listeners.push(fn);
}

function apply(config, key) {
  DEFS[key].assign(config, build(key));
  for (const fn of listeners) {
    try {
      fn(key);
    } catch (err) {
      console.warn(`⚠️  Painel: falha ao aplicar ${key} (${err.message})`);
    }
  }
}

/**
 * Muda opções e salva. changes = { CHAVE: 'texto no formato do .env' | null (volta ao .env) }.
 * Valida tudo antes (validate(key, texto) lança Error com a explicação) e aplica junto.
 */
function update(config, changes, validate = () => {}) {
  const keys = Object.keys(changes || {});
  for (const key of keys) {
    if (!DEFS[key]) throw new Error(`opção desconhecida: ${key}`);
    const value = changes[key];
    if (value !== null && typeof value !== 'string') throw new Error(`${key}: valor inválido`);
    if (value !== null) validate(key, value);
  }
  const before = { ...overrides };
  for (const key of keys) {
    if (changes[key] === null) delete overrides[key];
    else overrides[key] = changes[key].trim();
  }
  try {
    save();
  } catch (err) {
    overrides = before;
    throw new Error(`não consegui salvar ${FILE} (${err.message})`);
  }
  for (const key of keys) apply(config, key);
  return keys;
}

/** Para o painel: o texto em vigor, o do .env e de onde vem cada opção. */
function describe() {
  const out = {};
  for (const key of Object.keys(DEFS)) {
    const fromPanel = Object.prototype.hasOwnProperty.call(overrides, key);
    const envRaw = process.env[key];
    out[key] = {
      value: raw(key),
      env: envRaw ?? null,
      source: fromPanel ? 'painel' : envRaw !== undefined && envRaw !== '' ? 'env' : 'padrao',
    };
  }
  return out;
}

/** Opções que o painel está sobrescrevendo (para avisar no terminal na partida). */
function overriddenKeys() {
  return Object.keys(overrides);
}

module.exports = {
  KEYS: Object.keys(DEFS),
  COMMANDS,
  bool,
  build,
  describe,
  formatGroupCommands,
  onChange,
  overriddenKeys,
  parseGroupCommands,
  update,
};
