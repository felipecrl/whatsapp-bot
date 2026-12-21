'use strict';
/** Confere cada opção que o painel quer mudar e descreve a mudança para o terminal. */
const config = require('../config');
const aiServices = require('../core/aiServices');
const { ADMIN_ID_RE, GROUP_ID_RE } = require('../core/ids');
const { GROUP_COMMAND_DEFS } = require('../core/permissions');
const settings = require('../core/settings');
const { MEDIA_CHOICES } = require('./routes/modelos');

const COMMAND_NAME_RE = /^![\p{L}\p{N}_-]{2,24}$/u;
const COMMAND_KEYS = new Set(settings.COMMANDS.map(([key]) => key));
// grafias extras que alguns comandos aceitam: nenhum nome novo pode roubar uma delas
const FIXED_ALIASES = ['!vote', '!voto', '!sticker', '!música', '!vídeo', '!dólar', '!decisao', '!horoscopo'];
// [mínimo, máximo, nome para a mensagem de erro]
const NUMBER_LIMITS = {
  SEG10_WINDOW_SEC: [3, 300, 'tempo do !10seg (segundos)'],
  QUIZ_WINDOW_SEC: [5, 600, 'tempo do !Quiz (segundos)'],
  VOTACAO_WINDOW_SEC: [10, 3600, 'tempo da !Votação (segundos)'],
  IMPOSTOR_WINDOW_SEC: [10, 600, 'tempo do !Impostor (segundos)'],
  RESUMO_MAX_MESSAGES: [20, 1000, 'mensagens lidas pelo !Resumo'],
  HISTORIA_MAX_MESSAGES: [100, 5000, 'mensagens lidas pelo !Top10 e pelo !QuemDisse'],
  AI_TIMEOUT_MS: [5000, 900000, 'tempo máximo de espera pela IA (ms)'],
  AI_CLOUD_LIMIT_USD: [1, 1000, 'limite de gasto por mês (US$)'],
  GALERIA_DIAS: [0, 90, 'dias na galeria'],
};

/** Os nomes de comando depois das mudanças: dois comandos não podem ter o mesmo nome. */
function checkCommandNames(changes) {
  const seen = new Map();
  for (const [key, field, fallback] of settings.COMMANDS) {
    let name;
    if (typeof changes[key] === 'string') name = changes[key].trim().toLowerCase();
    else if (changes[key] === null) name = (String(process.env[key] || '').trim() || fallback).toLowerCase();
    else name = config[field];
    if (FIXED_ALIASES.includes(name)) throw new Error(`o nome ${name} já é usado por outro comando`);
    if (seen.has(name)) throw new Error(`dois comandos ficariam com o mesmo nome (${name})`);
    seen.set(name, key);
  }
}

/** ctx.serverModels: os modelos do servidor de IA, para conferir o AI_MODEL (o POST busca antes). */
function validate(key, raw, ctx = {}) {
  const value = String(raw).trim();
  const items = value ? value.split(',').map((s) => s.trim()).filter(Boolean) : [];
  switch (key) {
    case 'ALLOWED_GROUPS':
      for (const id of items) if (!GROUP_ID_RE.test(id)) throw new Error(`"${id}" não é um ID de grupo (termina em @g.us ou @tg)`);
      return;
    case 'GROUP_COMMANDS': {
      const valid = new Set(['all', ...GROUP_COMMAND_DEFS.map(([k]) => k)]);
      for (const entry of value.split(';').map((s) => s.trim()).filter(Boolean)) {
        const idx = entry.indexOf(':');
        const id = idx > 0 ? entry.slice(0, idx).trim() : '';
        if (!GROUP_ID_RE.test(id)) throw new Error(`comandos por grupo: "${entry.slice(0, 60)}" não começa com um ID de grupo`);
        for (const cmd of entry.slice(idx + 1).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) {
          if (!valid.has(cmd)) throw new Error(`comandos por grupo: "${cmd}" não é um comando conhecido`);
        }
      }
      return;
    }
    case 'ADMIN_IDS':
      for (const id of items) if (!ADMIN_ID_RE.test(id)) throw new Error(`"${id}" não é um número de WhatsApp (ex.: 5511999999999) nem um ID do Telegram (ex.: 123456789@tg)`);
      return;
    case 'MAX_PER_DAY':
    case 'MAX_PENDING_PER_PERSON': {
      const max = key === 'MAX_PER_DAY' ? 10000 : 20;
      if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > max) throw new Error(`${key}: use um número de 1 a ${max}`);
      return;
    }
    case 'ALLOW_DIRECT':
    case 'WELCOME_GOODBYE':
    case 'AI_REASONING':
    case 'AI_WARMUP_AFTER_MEDIA':
    case 'AI_CLOUD_GROUP_MESSAGES':
    case 'AI_CLOUD_SEARCH':
    case 'AI_CLOUD_PHOTOS':
    case 'VIDEO_FAST_MODE':
      if (value !== 'true' && value !== 'false') throw new Error(`${key}: use true ou false`);
      return;
    case 'AI_MODEL':
      if (!/^[\w.:@/-]{1,120}$/.test(value)) throw new Error('escolha um modelo de texto');
      if (ctx.serverModels && !ctx.serverModels.includes(value)) {
        throw new Error(`o modelo "${value}" não existe no servidor de IA`);
      }
      return;
    case 'AI_CLOUD_MODEL':
    case 'IMAGE_CLOUD_MODEL':
    case 'MUSIC_CLOUD_MODEL':
    case 'VIDEO_CLOUD_MODEL':
    case 'VIDEO_PHOTO_CLOUD_MODEL':
      if (value && (!/^[\x21-\x7e]{3,200}$/.test(value) || !aiServices.parse(value))) throw new Error('escolha um modelo da lista');
      return;
    case 'AI_MAX_TOKENS':
      if (!/^\d+$/.test(value) || Number(value) < 64 || Number(value) > 32768) {
        throw new Error('teto de tokens: use um número de 64 a 32768');
      }
      return;
    case 'AI_TEMPERATURE': {
      const n = Number(value.replace(',', '.'));
      if (!/^\d+([.,]\d+)?$/.test(value) || n < 0 || n > 2) throw new Error('temperatura: use um número de 0 a 2 (ex.: 0.7)');
      return;
    }
    case 'IMAGE_MODEL':
    case 'IMAGE_ASPECT_RATIO':
    case 'MUSIC_MODEL':
    case 'MUSICA_DURATION_SEC':
    case 'VIDEO_FORMAT':
    case 'VIDEO_DURATION_SEC':
    case 'VIDEO_PHOTO_MODEL':
      if (!MEDIA_CHOICES[key].some((c) => c.value === value)) throw new Error(`${key}: "${value}" não é uma das opções`);
      return;
    case 'PIX_KEY':
      if (value.length > 140 || /[\u0000-\u001f]/.test(value)) throw new Error('chave Pix: até 140 caracteres, numa linha só');
      return;
    case 'VERBOSE':
    case 'ALERT_TELEGRAM':
    case 'ALERT_MAC':
      if (value !== 'true' && value !== 'false') throw new Error(`${key}: use true ou false`);
      return;
    case 'ALERT_WHATSAPP':
      if (!['off', 'bot', 'admins'].includes(value)) throw new Error('avisos no WhatsApp: escolha uma das opções');
      return;
    default:
      if (NUMBER_LIMITS[key]) {
        const [min, max, label] = NUMBER_LIMITS[key];
        if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) {
          throw new Error(`${label}: use um número de ${min} a ${max}`);
        }
        return;
      }
      if (COMMAND_KEYS.has(key)) {
        if (!COMMAND_NAME_RE.test(value)) {
          throw new Error(`"${value.slice(0, 30)}" não serve como nome de comando: comece com ! e use de 2 a 24 letras ou números, sem espaço`);
        }
        return;
      }
      throw new Error(`opção desconhecida: ${key}`);
  }
}

function describeChange(key, value) {
  if (value === null) return `${key} voltou ao valor do .env`;
  if (key === 'ALLOWED_GROUPS') return `grupos permitidos: ${value ? `${value.split(',').length} grupo(s)` : 'todos'}`;
  if (key === 'GROUP_COMMANDS') return `comandos por grupo: ${value ? `${value.split(';').length} grupo(s) com regra` : 'sem regras'}`;
  if (key === 'ADMIN_IDS') return `admins: ${value ? `${value.split(',').length} número(s)` : 'só o dono do bot'}`;
  if (key === 'AI_MODEL') return `modelo de texto → ${value}`;
  if (key === 'AI_CLOUD_MODEL') return value ? `modelo de texto na internet → ${value}` : 'modelo de texto: só a IA local';
  if (key === 'MUSICA_DURATION_SEC' && !value) return `${key} → automática`;
  if (key === 'PIX_KEY') return value ? 'chave Pix alterada' : 'chave Pix apagada';
  const cmd = settings.COMMANDS.find(([k]) => k === key);
  if (cmd) return `o comando ${cmd[2]} agora se chama ${value}`;
  return `${key} → ${value}`;
}

module.exports = { COMMAND_KEYS, checkCommandNames, describeChange, validate };
