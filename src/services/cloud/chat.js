'use strict';
/**
 * Qualquer serviço no formato "compatível com a OpenAI" (Chat Completions): o Gemini, o OpenRouter, a Groq, a
 * DeepSeek, um servidor na rede de casa… Só muda o endereço. Destes, só o OpenRouter busca na internet neste formato.
 */
const { parseArgs } = require('./openai');
const { cloudError } = require('./errors');
const { download, poll, request } = require('./http');

const OTHER_USE = /embed|rerank|whisper|transcri|moderation|imagen|image|imagine|video|nano-banana|veo-|lyria|audio|realtime|robotics|computer-use|deep-research|native|live|guard|(^|[-_./:])(tts|stt|aqa|ocr|bge|clip|omni)([-_./:\d]|$)/i;

/** Preço por milhão de tokens, quando a lista do serviço traz (a do OpenRouter traz, por token). */
function priceOf(m) {
  const [input, output] = [m.pricing && m.pricing.prompt, m.pricing && m.pricing.completion].map(Number);
  return m.pricing && input >= 0 && output >= 0 ? [input * 1e6, output * 1e6] : null;
}

function writesText(m) {
  const out = m.architecture && m.architecture.output_modalities;
  if (Array.isArray(out)) return out.includes('text') && !out.some((kind) => kind !== 'text');
  return !OTHER_USE.test(m.id);
}

async function listModels({ url, key, signal }) {
  const body = await request(`${url}/models`, { key, signal });
  const data = Array.isArray(body) ? body : body.data;
  return (Array.isArray(data) ? data : [])
    .filter((m) => m && m.id && writesText(m))
    .map((m) => {
      const id = String(m.id).replace(/^models\//, ''); // o Gemini põe esse começo em todos
      return {
        id,
        name: String(m.name || m.display_name || id).replace(/^models\//, ''),
        context: Number(m.context_length || m.context_window || m.max_context_length) || null,
        maxOutput: Number((m.top_provider && m.top_provider.max_completion_tokens) || m.max_completion_tokens) || null,
        created: (Number(m.created) || 0) * 1000,
        price: priceOf(m),
      };
    });
}

/** O texto da resposta: alguns serviços mandam em partes, com o raciocínio numa delas. */
function textOf(content) {
  const text = Array.isArray(content) ? content.filter((p) => p && p.type === 'text').map((p) => p.text).join('') : String(content || '');
  return text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();
}

/** O serviço busca na internet? O OpenRouter tem uma busca que serve para qualquer modelo dele. */
const canSearch = ({ url }) => /(^|\.)openrouter\.ai$/.test(new URL(url).hostname);

async function ask({ url, key, model, system, question, tools, search, effort, maxTokens, signal, bare, sendsEffort }) {
  const res = await request(`${url}/chat/completions`, {
    key,
    signal,
    body: {
      model,
      messages: [{ role: 'system', content: system }, { role: 'user', content: question }],
      ...(bare ? {} : { max_tokens: maxTokens }),
      ...(!bare && sendsEffort ? { reasoning_effort: effort } : {}),
      ...(tools ? { tools: tools.map((t) => ({ type: 'function', function: t })), tool_choice: 'auto' } : {}),
      ...(search ? { tools: [{ type: 'openrouter:web_search', parameters: { max_uses: search } }] } : {}),
    },
  });
  const choice = (res.choices && res.choices[0]) || {};
  const message = choice.message || {};
  const used = ((message.tool_calls || [])[0] || {}).function;
  const args = used && (typeof used.arguments === 'string' ? parseArgs(used.arguments) : used.arguments);
  const { prompt_tokens: input = 0, completion_tokens: output = 0, total_tokens: total = 0, cost, server_tool_use_details: server } = res.usage || {};
  return {
    text: textOf(message.content),
    call: args ? { name: used.name, args } : null,
    stop: message.refusal || /content_filter|safety|prohibited|blocklist/i.test(choice.finish_reason) ? 'refused' : choice.finish_reason === 'length' ? 'cut' : 'ok',
    // há serviço que conta o raciocínio só no total, mas ele também é cobrado
    usage: { in: input, out: Math.max(output, total - input) },
    cost: typeof cost === 'number' && cost >= 0 ? cost : null, // o OpenRouter diz quanto cobrou, com as buscas
    searches: (server && server.web_search_requests) || 0,
    sources: (message.annotations || []).map((a) => (a.url_citation || a).url).filter(Boolean),
  };
}

// ===== Imagem =====
// O OpenRouter tem uma lista e um pedido só para imagem. Os outros serviços não: a lista deles vem vazia.
const MAX_IMAGE_BYTES = 30 * 1024 * 1024;
const modalities = (m, side) => (m.architecture && Array.isArray(m.architecture[side]) ? m.architecture[side] : []);

async function listImages({ url, key, signal }) {
  let body;
  try {
    body = await request(`${url}/images/models`, { key, signal });
  } catch (err) {
    if (['model', 'params', 'key'].includes(err.kind)) return []; // o serviço não tem esse endereço
    throw err;
  }
  const data = Array.isArray(body) ? body : body && body.data;
  return (Array.isArray(data) ? data : [])
    .filter((m) => m && m.id && modalities(m, 'output_modalities').includes('image'))
    .map((m) => ({ id: String(m.id), name: String(m.name || m.id), photo: modalities(m, 'input_modalities').includes('image'), created: (Number(m.created) || 0) * 1000 }));
}

async function image({ url, key, model, prompt, photo, aspect, signal }) {
  const res = await request(`${url}/images`, {
    key,
    signal,
    paid: true,
    body: {
      model,
      prompt,
      n: 1,
      response_format: 'b64_json',
      ...(aspect ? { aspect_ratio: aspect } : {}),
      ...(photo ? { input_references: [{ type: 'image_url', image_url: { url: `data:${photo.mime};base64,${photo.data.toString('base64')}` } }] } : {}),
    },
  });
  const [first = {}] = Array.isArray(res.data) ? res.data : [];
  // a imagem que veio por endereço (o OpenRouter guarda por 24 h)
  const data = first.b64_json ? Buffer.from(first.b64_json, 'base64') : first.url ? await download(first.url, { signal, from: url, max: MAX_IMAGE_BYTES, what: 'a imagem' }) : null;
  if (!data) throw cloudError('refused');
  const cost = res.usage && res.usage.cost;
  return { data, cost: typeof cost === 'number' && cost >= 0 ? cost : null };
}

// ===== Vídeo =====
// O formato do Grok (xAI): uma lista só de vídeo, o pedido devolve um número, e o vídeo fica pronto depois.
// Os outros serviços não têm a lista: ela vem vazia.
const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
const DOLLAR_TICKS = 1e10; // o xAI conta o custo em "ticks"
const VIDEO_ASPECTS = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'];

async function listVideos({ url, key, signal }) {
  let body;
  try {
    body = await request(`${url}/video-generation-models`, { key, signal });
  } catch (err) {
    if (['model', 'params', 'key'].includes(err.kind)) return []; // o serviço não tem esse endereço
    throw err;
  }
  const data = Array.isArray(body) ? body : body && (body.models || body.data);
  const sides = (m, side) => (Array.isArray(m[side]) ? m[side] : modalities(m, side));
  return (Array.isArray(data) ? data : [])
    .filter((m) => m && m.id && (sides(m, 'output_modalities').length === 0 || sides(m, 'output_modalities').includes('video')))
    .map((m) => ({ id: String(m.id), name: String(m.name || m.id), photo: sides(m, 'input_modalities').includes('image'), created: (Number(m.created) || 0) * 1000 }));
}

/** O erro de um vídeo que falhou no meio: o filtro de conteúdo vem como invalid_argument. */
function videoError(error = {}) {
  const text = `${error.code || ''} ${error.message || ''}`;
  if (/moderat|safety|content|policy|prohibited|violat/i.test(text)) return cloudError('refused');
  if (/service_unavailable|internal_error/i.test(text)) return cloudError('down', 'o vídeo falhou no serviço');
  return cloudError('params', `o vídeo falhou${error.message ? `: ${String(error.message).slice(0, 200)}` : ''}`);
}

/** Faz o vídeo (ou anima a foto). aspect: "1:1", "9:16"… (com foto, o vídeo segue a foto). seconds: a duração. */
async function video({ url, key, model, prompt, photo, aspect, seconds, signal }) {
  const start = await request(`${url}/videos/generations`, {
    key,
    signal,
    paid: true,
    body: {
      model,
      prompt,
      duration: seconds,
      resolution: '720p',
      ...(photo ? { image: { url: `data:${photo.mime};base64,${photo.data.toString('base64')}` } } : VIDEO_ASPECTS.includes(aspect) ? { aspect_ratio: aspect } : {}),
    },
  });
  if (!start || !start.request_id) throw cloudError('params', 'o serviço não devolveu o número do pedido');
  const done = await poll(async () => {
    const res = await request(`${url}/videos/${encodeURIComponent(start.request_id)}`, { key, signal });
    if (res.status === 'failed') throw videoError(res.error);
    if (res.status === 'expired') throw cloudError('params', 'o pedido do vídeo expirou');
    return res.status === 'done' ? res : null;
  }, signal);
  const out = done.video || {};
  if (out.respect_moderation === false || !out.url) throw cloudError('refused');
  const data = await download(out.url, { signal, from: url, max: MAX_VIDEO_BYTES, what: 'o vídeo' });
  const ticks = done.usage && Number(done.usage.cost_in_usd_ticks);
  return { data, mime: 'video/mp4', usage: { seconds }, cost: ticks > 0 ? ticks / DOLLAR_TICKS : null };
}

module.exports = { ask, listModels, canSearch, media: { image: { list: listImages, make: image }, video: { list: listVideos, make: video } } };
