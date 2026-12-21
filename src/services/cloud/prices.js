'use strict';
/**
 * Preço dos modelos, em dólares por milhão de tokens: [entrada, saída]. As listas dos serviços não trazem
 * o preço (só a do OpenRouter), então ele fica aqui. Conferido em 21/12/2026 nas páginas de preço de cada um.
 * Vale o começo mais comprido que casar: "claude-opus-4-5-20251101" usa o de "claude-opus-4-5".
 */
const PRICES = {
  anthropic: {
    'claude-fable-5-2': [8, 40],
    'claude-fable-5-1': [10, 50],
    'claude-fable-5': [10, 50],
    'claude-opus-5': [5, 25],
    'claude-opus-5-5': [4, 20],
    'claude-opus-5-6': [4, 20],
    'claude-opus-4-5': [5, 25],
    'claude-opus-4-6': [5, 25],
    'claude-opus-4-7': [5, 25],
    'claude-opus-4-8': [5, 25],
    'claude-sonnet-5': [2, 10],
    'claude-sonnet-5-5': [2, 10],
    'claude-sonnet-5-6': [2, 10],
    'claude-sonnet-4-6': [3, 15],
    'claude-haiku-5-5': [0.1, 0.5],
    'claude-haiku-4-5': [1, 5],
  },
  openai: {
    'gpt-6.3-astra': [8, 40],
    'gpt-6.2-astra': [8, 40],
    'gpt-6-astra': [10, 50],
    'gpt-6.2-sol': [2, 10],
    'gpt-6.1-sol': [2, 10],
    'gpt-6-sol': [2, 10],
    'gpt-6.1-terra': [1, 5],
    'gpt-6-luna': [0.1, 0.5],
    'gpt-5.6-sol': [5, 30],
    'gpt-5.6-terra': [2, 12],
    'gpt-5.6-luna': [0.2, 1.2],
    'gpt-5.5': [5, 30],
    'gpt-5.5-pro': [30, 180],
    'gpt-5.4': [2.5, 15],
    'gpt-5.4-pro': [30, 180],
  },
  gemini: {
    'gemini-3.1-pro': [2, 12],
    // até 31/12/2026 custam a metade
    'gemini-3.8-flash': [1.5, 7.5],
    'gemini-3.6-flash': [1.5, 7.5],
    'gemini-3-flash': [0.5, 3],
    'gemini-3.5-flash-lite': [0.3, 2.5],
    'gemini-3.1-flash-lite': [0.25, 1.5],
    'gemini-2.5-flash-lite': [0.1, 0.4],
  },
};

// o que pode vir depois do nome sem ser outro modelo: a data ou o tipo da versão
const VERSION = /^(-(\d{4,8}|\d{4}-\d{2}-\d{2}|\d{2}-\d{4}|preview|latest|exp))*$/;

/** [entrada, saída] por milhão de tokens, ou null se não sabemos. */
function lookup(service, model) {
  const name = Object.keys(PRICES[service] || {})
    .filter((known) => model.startsWith(known) && VERSION.test(model.slice(known.length)))
    .sort((a, b) => b.length - a.length)[0];
  return name ? PRICES[service][name] : null;
}

// sem preço conhecido, conta como um modelo caro: o limite do mês para antes, nunca depois
const UNKNOWN = [10, 50];

const SEARCH = { anthropic: 0.01, openai: 0.01, gemini: 0.014 }; // cada busca na internet

const costOf = (price, usage) => ((usage.in || 0) * price[0] + (usage.out || 0) * price[1]) / 1e6;

// ===== Mídia: imagem, música e vídeo =====
// dólares por imagem (no tamanho padrão, 1K), por música e por segundo de vídeo (em 720p). Conferido em 21/12/2026 nas
// páginas de preços do Gemini e do Grok. '*': vale para qualquer serviço (o Grok entra pelo "Adicionar outra").
const MEDIA = {
  image: {
    gemini: {
      'gemini-nano-banana-3': 0.0336,
      'gemini-nano-banana-2.1': 0.0336,
      'gemini-3.1-flash-lite-image': 0.0336,
      'gemini-3.1-flash-image': 0.067,
      'gemini-3-pro-image': 0.134,
      'gemini-2.5-flash-image': 0.039,
    },
  },
  music: {
    gemini: { 'lyria-4': 0.1, 'lyria-3.5': 0.08, 'lyria-3-pro-preview': 0.08, 'lyria-3-clip-preview': 0.04 },
  },
  video: {
    gemini: { 'gemini-omni-1.2-flash': 0.0695, 'gemini-omni-1.1-flash': 0.0695 },
    '*': { 'grok-imagine-video-1.5-lite': 0.02, 'grok-imagine-video-1.5': 0.08, 'grok-imagine-video': 0.05 },
  },
};
const PER_SECOND = ['video']; // o preço é por segundo de vídeo
// a OpenAI cobra a imagem por token: [texto do pedido, foto mandada, imagem feita], em dólares por milhão
const MEDIA_TOKENS = { image: { openai: [5, 8, 30] } };
// sem preço conhecido, conta como caro: o limite do mês para antes, nunca depois
const UNKNOWN_MEDIA = { image: 0.25, music: 0.5, video: 0.25 };

/**
 * Dólares por imagem, por música ou por segundo de vídeo (kind), ou null quando o preço depende do uso (OpenAI) ou não
 * sabemos.
 */
function mediaPrice(kind, service, model) {
  for (const table of [(MEDIA[kind] || {})[service] || {}, (MEDIA[kind] || {})['*'] || {}]) {
    const name = Object.keys(table)
      .filter((known) => model.startsWith(known) && VERSION.test(model.slice(known.length)))
      .sort((a, b) => b.length - a.length)[0];
    if (name) return table[name];
  }
  return null;
}

/** Quanto custou. usage: { text, photo, out } em tokens (imagem da OpenAI), ou { seconds } (vídeo). */
function mediaCost(kind, service, model, usage) {
  const rate = (MEDIA_TOKENS[kind] || {})[service];
  if (rate && usage) return ((usage.text || 0) * rate[0] + (usage.photo || 0) * rate[1] + (usage.out || 0) * rate[2]) / 1e6;
  const price = mediaPrice(kind, service, model);
  const unit = price === null ? UNKNOWN_MEDIA[kind] : price;
  return PER_SECOND.includes(kind) ? unit * ((usage && usage.seconds) || 10) : unit;
}

module.exports = { PER_SECOND, SEARCH, UNKNOWN, UNKNOWN_MEDIA, costOf, lookup, mediaCost, mediaPrice };
