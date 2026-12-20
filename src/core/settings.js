'use strict';
/**
 * ⚙️ Opções que o painel muda com o bot rodando: grupos, comandos por grupo, admins, cota,
 * conversas diretas, boas-vindas e os modelos de IA (texto, imagem, música e vídeo).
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

function positiveInt(raw, fallback) {
  return Math.max(1, parseInt(raw || String(fallback), 10) || fallback);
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
  AI_WARMUP_AFTER_MEDIA: {
    build: (raw) => !/^(false|0|nao|não|no)$/i.test(String(raw || 'true').trim()),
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
  MUSIC_MODEL: {
    build: lowerOr('acestep-xl'),
    assign: (c, v) => {
      c.musica.model = v;
    },
  },
  VIDEO_FAST_MODE: {
    build: (raw) => bool(raw, true),
    assign: (c, v) => {
      c.video.fastMode = v;
    },
  },
  VIDEO_PHOTO_MODEL: {
    build: lowerOr('auto'),
    assign: (c, v) => {
      c.video.photoModel = v;
    },
  },
};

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
  bool,
  build,
  describe,
  formatGroupCommands,
  onChange,
  overriddenKeys,
  parseGroupCommands,
  update,
};
