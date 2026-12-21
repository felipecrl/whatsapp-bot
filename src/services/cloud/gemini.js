'use strict';
/**
 * O Gemini. Responde no formato da OpenAI (chat.js), menos quando é para buscar na internet: a busca do Google só
 * existe no formato próprio dele (generateContent).
 */
const chat = require('./chat');
const { cloudError } = require('./errors');
const { download, poll, request } = require('./http');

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

// ===== Imagem, música e vídeo =====
// Saem da Interactions API, no formato próprio do Google. A lista de modelos não diz o que cada um faz (vale o nome) e
// nem sempre mostra os de imagem e música: os documentados entram sempre, na ordem de recomendação (21/12/2026).
const API_REVISION = '2026-05-20';
const base = (url) => url.replace(/\/openai$/, '');
const KINDS = {
  image: { pattern: /nano-banana|-image($|-)/i, known: ['gemini-nano-banana-3', 'gemini-nano-banana-2.1', 'gemini-3.1-flash-image', 'gemini-3.1-flash-lite-image', 'gemini-3-pro-image'] },
  music: { pattern: /^lyria-(?!realtime)/i, known: ['lyria-4', 'lyria-3.5', 'lyria-3-clip-preview'] }, // o Lyria RealTime foi desligado
  video: { pattern: /^gemini-omni-[\d.]+-flash/i, known: ['gemini-omni-1.2-flash'] }, // o Veo saiu da API do Gemini
};
// a duração que cada Lyria faz (o tempo vai pedido no texto, e o modelo fica nesses limites), e o formato do Omni
const NOTES = { 'lyria-4': 'de 45 s a 5 min', 'lyria-3.5': 'até uns 3 min', 'lyria-3-clip-preview': 'sempre 30 s' };
const noteOf = (kind, id) => NOTES[id] || (kind === 'video' ? 'só em pé ou deitado' : null);

async function listOf(kind, { url, key, signal }) {
  const { pattern, known } = KINDS[kind];
  const body = await request(`${url}/models`, { key, signal });
  const data = Array.isArray(body) ? body : body.data || body.models;
  const listed = (Array.isArray(data) ? data : []).map((m) => String((m && (m.id || m.name)) || '').replace(/^models\//, '')).filter((id) => pattern.test(id));
  return [...new Set([...known, ...listed])].map((id) => ({ id, name: id, photo: kind !== 'music', note: noteOf(kind, id), created: known.includes(id) ? known.length - known.indexOf(id) : 0 }));
}

const noStore = new Set(); // modelos que não aceitaram o "store": false

/**
 * Um pedido à Interactions API, que só responde com a mídia pronta. store: false pede que o Google não guarde o pedido;
 * se o modelo recusar o campo, vai de novo sem ele (pedido recusado não é cobrado). keep: sem o store: false (o vídeo
 * por endereço precisa ficar guardado).
 */
async function interact({ url, key, model, body, signal, keep = false }) {
  const send = (extra) => request(`${base(url)}/interactions`, { headers: { 'x-goog-api-key': key, 'Api-Revision': API_REVISION }, key, signal, long: true, paid: true, body: { model, ...body, ...extra } });
  if (keep || noStore.has(model)) return send({});
  try {
    return await send({ store: false });
  } catch (err) {
    if (err.kind !== 'params') throw err;
    const res = await send({});
    noStore.add(model);
    return res;
  }
}

/** O que o modelo devolveu: as partes da saída (texto, imagem, áudio). */
const outputOf = (res) => (Array.isArray(res.steps) ? res.steps : []).filter((s) => s && s.type === 'model_output').flatMap((s) => s.content || []);

/** Desenha (ou edita a foto). aspect: "1:1", "3:4"… ou null (segue a foto). */
async function image({ url, key, model, prompt, photo, aspect, signal }) {
  const res = await interact({
    url, key, model, signal,
    body: {
      input: photo ? [{ type: 'image', mime_type: photo.mime, data: photo.data.toString('base64') }, { type: 'text', text: prompt }] : prompt,
      response_format: { type: 'image', mime_type: 'image/png', ...(aspect ? { aspect_ratio: aspect } : {}) },
    },
  });
  const found = outputOf(res).find((p) => p && p.type === 'image' && p.data);
  if (!found) throw cloudError('refused');
  return { data: Buffer.from(found.data, 'base64') };
}

/** Compõe e canta. prompt: o estilo, a duração e a letra, em texto; o Lyria devolve um MP3. */
async function music({ url, key, model, prompt, signal }) {
  const res = await interact({ url, key, model, signal, body: { input: prompt } });
  const found = outputOf(res).find((p) => p && p.type === 'audio' && p.data);
  if (!found) throw cloudError('refused');
  return { data: Buffer.from(found.data, 'base64'), mime: found.mime_type || 'audio/mpeg' };
}

const MAX_VIDEO_BYTES = 200 * 1024 * 1024;

/**
 * O vídeo que veio por endereço: o arquivo fica no Google, espera ele ficar pronto (ACTIVE) e baixa. O download
 * redireciona para outro endereço do Google, que já não precisa da chave.
 */
async function fetchVideoFile({ url, key, uri, signal }) {
  const match = /files\/([^/:?]+)/.exec(uri);
  if (!match) throw cloudError('params', 'o serviço mandou um endereço estranho para o vídeo');
  const file = `${base(url)}/files/${match[1]}`;
  const headers = { 'x-goog-api-key': key };
  await poll(async () => {
    const res = await request(file, { headers, key, signal });
    const state = String((res && (res.state || (res.file && res.file.state))) || '');
    if (/FAILED/i.test(state)) throw cloudError('params', 'o serviço não terminou o vídeo');
    return /ACTIVE/i.test(state) || !state ? res : null;
  }, signal);
  let res;
  try {
    res = await fetch(`${file}:download?alt=media`, { headers, redirect: 'manual', signal });
  } catch {
    throw cloudError('down', signal.aborted ? 'demorou demais' : 'não consegui baixar o vídeo');
  }
  const next = res.headers.get('location');
  if (res.status >= 300 && res.status < 400 && next) return download(new URL(next, file).href, { signal, from: url, max: MAX_VIDEO_BYTES, what: 'o vídeo' });
  if (!res.ok) throw cloudError('down', `não consegui baixar o vídeo (erro ${res.status})`);
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > MAX_VIDEO_BYTES) throw cloudError('params', 'o vídeo veio grande demais');
  return data;
}

/**
 * Faz o vídeo (ou anima a foto), com som. O Omni só faz em pé (9:16) ou deitado (16:9): quadrado vira deitado.
 * seconds: de 3 a 15. Vídeo acima de 4 MB só vem por endereço, então pede sempre assim.
 */
async function video({ url, key, model, prompt, photo, aspect, seconds, signal }) {
  const res = await interact({
    url, key, model, signal, keep: true,
    body: {
      input: photo ? [{ type: 'image', mime_type: photo.mime, data: photo.data.toString('base64') }, { type: 'text', text: prompt }] : prompt,
      response_format: { type: 'video', aspect_ratio: aspect === '9:16' ? '9:16' : '16:9', resolution: '720p', duration: `${Math.min(15, Math.max(3, Math.round(seconds)))}s`, delivery: 'uri' },
    },
  });
  if (res.status === 'failed') throw cloudError('refused');
  const found = outputOf(res).find((p) => p && p.type === 'video' && (p.data || p.uri));
  if (!found) throw cloudError('refused');
  const data = found.data ? Buffer.from(found.data, 'base64') : await fetchVideoFile({ url, key, uri: found.uri, signal });
  return { data, mime: 'video/mp4', usage: { seconds } };
}

module.exports = {
  ask, listModels: chat.listModels, canSearch: () => true,
  media: {
    image: { list: (o) => listOf('image', o), make: image },
    music: { list: (o) => listOf('music', o), make: music },
    video: { list: (o) => listOf('video', o), make: video },
  },
};
