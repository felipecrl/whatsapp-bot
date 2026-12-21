'use strict';
/**
 * O Gemini. Responde no formato da OpenAI (chat.js), menos quando é para buscar na internet: a busca do Google só
 * existe no formato próprio dele (generateContent).
 */
const chat = require('./chat');
const { cloudError } = require('./errors');
const { request } = require('./http');

const REFUSED = /SAFETY|BLOCKLIST|PROHIBITED|SPII|RECITATION|LANGUAGE/;
const REDIRECT_HOST = 'vertexaisearch.cloud.google.com';

/** O Google devolve links dele, enormes, que levam ao site: troca pelo endereço de verdade, se der. */
async function realUrl(url) {
  if (!URL.canParse(url) || new URL(url).hostname !== REDIRECT_HOST) return url;
  try {
    const res = await fetch(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(4000) });
    return res.headers.get('location') || url;
  } catch {
    return url;
  }
}

async function ask(options) {
  if (!options.search) return chat.ask(options);
  const { url, key, model, system, question, effort, maxTokens, signal, bare } = options;
  const sendsLevel = !bare && !/^gemini-[12]\./.test(model); // os antigos recusam o campo
  const res = await request(`${url.replace(/\/openai$/, '')}/models/${encodeURIComponent(model)}:generateContent`, {
    headers: { 'x-goog-api-key': key },
    key,
    signal,
    body: {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: question }] }],
      tools: [{ googleSearch: {} }],
      generationConfig: { ...(bare ? {} : { maxOutputTokens: maxTokens }), ...(sendsLevel ? { thinkingConfig: { thinkingLevel: effort.toUpperCase() } } : {}) },
    },
  });
  const [choice = {}] = res.candidates || [];
  const { webSearchQueries = [], groundingChunks = [] } = choice.groundingMetadata || {};
  const { promptTokenCount = 0, toolUsePromptTokenCount = 0, candidatesTokenCount = 0, thoughtsTokenCount = 0 } = res.usageMetadata || {};
  const links = [...new Set(groundingChunks.map((c) => c.web && c.web.uri).filter(Boolean))];
  return {
    text: ((choice.content && choice.content.parts) || []).filter((p) => p.text && !p.thought).map((p) => p.text).join('').trim(),
    call: null,
    stop: (res.promptFeedback && res.promptFeedback.blockReason) || REFUSED.test(choice.finishReason) ? 'refused' : choice.finishReason === 'MAX_TOKENS' ? 'cut' : 'ok',
    usage: { in: promptTokenCount + toolUsePromptTokenCount, out: candidatesTokenCount + thoughtsTokenCount },
    searches: new Set(webSearchQueries.filter(Boolean)).size,
    sources: await Promise.all(links.slice(0, 5).map(realUrl)),
  };
}

// ===== Imagem =====
// As imagens saem da Interactions API, no formato próprio do Google. A lista de modelos não diz o que cada um faz: vale o nome.
const IMAGE_MODEL = /nano-banana|-image($|-)/i;
const API_REVISION = '2026-05-20';
const base = (url) => url.replace(/\/openai$/, '');

async function listImages({ url, key, signal }) {
  const body = await request(`${url}/models`, { key, signal });
  const data = Array.isArray(body) ? body : body.data || body.models;
  return (Array.isArray(data) ? data : [])
    .map((m) => String((m && (m.id || m.name)) || '').replace(/^models\//, ''))
    .filter((id) => IMAGE_MODEL.test(id))
    .map((id) => ({ id, name: id, photo: true, created: 0 }));
}

/** Desenha (ou edita a foto). store: false pede que o Google não guarde o pedido. */
async function image({ url, key, model, prompt, photo, aspect, signal }) {
  const res = await request(`${base(url)}/interactions`, {
    headers: { 'x-goog-api-key': key, 'Api-Revision': API_REVISION },
    key,
    signal,
    body: {
      model,
      input: photo ? [{ type: 'image', mime_type: photo.mime, data: photo.data.toString('base64') }, { type: 'text', text: prompt }] : prompt,
      response_format: { type: 'image', mime_type: 'image/png', ...(aspect ? { aspect_ratio: aspect } : {}) },
      store: false,
    },
  });
  const parts = (Array.isArray(res.steps) ? res.steps : []).filter((s) => s && s.type === 'model_output').flatMap((s) => s.content || []);
  const found = parts.find((p) => p && p.type === 'image' && p.data);
  if (!found) throw cloudError('refused');
  return { data: Buffer.from(found.data, 'base64') };
}

module.exports = { ask, listModels: chat.listModels, canSearch: () => true, media: { image: { list: listImages, make: image } } };
