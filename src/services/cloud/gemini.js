'use strict';
/**
 * O Gemini. Responde no formato da OpenAI (chat.js), menos quando é para buscar na internet: a busca do Google só
 * existe no formato próprio dele (generateContent).
 */
const chat = require('./chat');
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

module.exports = { ask, listModels: chat.listModels, canSearch: () => true };
