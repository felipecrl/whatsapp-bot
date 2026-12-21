'use strict';
/**
 * Os serviços de IA da internet, de mentira: a Anthropic, a OpenAI, o Gemini e um serviço qualquer no formato
 * da OpenAI, no mesmo servidor. `reply` decide a resposta e `fail` o defeito; `calls` guarda o que o bot mandou.
 * Os três últimos também desenham: devolvem um PNG verde, cada um no seu formato. O Gemini também canta (Lyria): um MP3.
 * O Gemini (Omni) e o serviço qualquer (no formato do Grok) também fazem vídeo: um MP4, baixado de /armazem.
 */
const http = require('http');
const sharp = require('sharp');

const KEYS = { anthropic: 'ant-SEGREDO-1', openai: 'oai-SEGREDO-2', gemini: 'gem-SEGREDO-3', outro: 'out-SEGREDO-4' };
const effort = (...levels) => ({ supported: true, ...Object.fromEntries(['low', 'medium', 'high', 'max', 'xhigh'].map((l) => [l, { supported: levels.includes(l) }])) });

const MODELS = {
  anthropic: [
    { type: 'model', id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', created_at: '2026-09-01T00:00:00Z', lifecycle: 'active', max_input_tokens: 1000000, max_tokens: 128000, capabilities: { effort: effort('low', 'medium', 'high') } },
    { type: 'model', id: 'claude-haiku-4-5', display_name: 'Claude Haiku 4.5', created_at: '2025-10-01T00:00:00Z', lifecycle: 'active', max_input_tokens: 200000, max_tokens: 64000, capabilities: { effort: { supported: false } } },
    { type: 'model', id: 'claude-velho', display_name: 'Claude Velho', created_at: '2024-01-01T00:00:00Z', lifecycle: 'retired', max_input_tokens: 1, max_tokens: 1, capabilities: null },
  ],
  openai: ['gpt-6.2-sol', 'gpt-6.2-sol-2026-10-01', 'gpt-5.4-mini', 'gpt-realtime-3', 'gpt-image-3', 'text-embedding-4', 'whisper-1', 'gpt-4o-mini-tts'].map((id, n) => ({ id, object: 'model', created: 1790000000 - n })),
  gemini: ['models/gemini-3.8-flash', 'models/gemini-3.1-pro-preview', 'models/gemini-embedding-2', 'models/imagen-5', 'models/gemini-3.8-flash-tts', 'models/gemini-nano-banana-3', 'models/gemini-3-pro-image', 'models/gemini-2.5-flash-image', 'models/gemini-omni-1.2-flash', 'models/lyria-4', 'models/lyria-realtime-exp'].map((id) => ({ id, object: 'model' })),
  outro: [
    { id: 'empresa/modelo-bom', name: 'Modelo <b>Bom</b>', context_length: 200000, pricing: { prompt: '0.000003', completion: '0.000015' }, architecture: { output_modalities: ['text'] }, top_provider: { max_completion_tokens: 9000 } },
    { id: 'empresa/desenho', name: 'Desenho', pricing: { prompt: '0', completion: '0' }, architecture: { output_modalities: ['image', 'text'] } },
    { id: 'empresa/sem-preco', name: 'Sem preço', architecture: { output_modalities: ['text'] } },
  ],
};

// a lista só de imagem do serviço qualquer (no OpenRouter, GET /images/models)
const IMAGE_MODELS = [
  { id: 'empresa/desenho', name: 'Desenho', architecture: { input_modalities: ['text', 'image'], output_modalities: ['image'] } },
  { id: 'empresa/so-texto', name: 'Só texto', architecture: { input_modalities: ['text'], output_modalities: ['image'] } },
  { id: 'empresa/le-imagem', name: 'Lê imagem', architecture: { input_modalities: ['image'], output_modalities: ['text'] } },
];

// a lista só de vídeo do serviço qualquer (no Grok, GET /video-generation-models)
const VIDEO_MODELS = [
  { id: 'grok-imagine-video-1.5', created: 1790000000, input_modalities: ['text', 'image'], output_modalities: ['video'] },
  { id: 'empresa/so-texto-video', created: 1780000000, input_modalities: ['text'], output_modalities: ['video'] },
];

// o erro de cada defeito, como cada serviço escreve o seu: [status, corpo]
const anthropicError = (type, message) => ({ type: 'error', error: { type, message }, request_id: 'req_1' });
const ERRORS = {
  chave: { anthropic: [401, anthropicError('authentication_error', 'invalid x-api-key')], openai: [401, { error: { message: 'Incorrect API key provided: oai-SEGREDO-2', code: 'invalid_api_key' } }], gemini: [400, [{ error: { code: 400, message: 'Please pass a valid API key', status: 'INVALID_ARGUMENT' } }]], outro: [401, { detail: 'Invalid API Key' }] },
  credito: { anthropic: [402, anthropicError('billing_error', 'no credits')], openai: [429, { error: { message: 'You exceeded your current quota', type: 'insufficient_quota', code: 'credit_balance_exhausted' } }], gemini: [429, { error: { message: 'billing account disabled' } }], outro: [402, { error: { message: 'Insufficient credits' } }] },
  limite: { anthropic: [429, { type: 'error', error: { type: 'rate_limit_error', message: 'limit', details: { error_code: 'enforced_spend_limit_reached' } } }] },
  sobrecarga: { anthropic: [529, anthropicError('overloaded_error', 'overloaded')], openai: [503, 'x'], gemini: [503, '<html>'], outro: [500, {}] },
  recusa: { openai: [400, { error: { message: 'Your request was rejected by the safety system.', code: 'moderation_blocked' } }], gemini: [400, { error: { message: 'Blocked by safety filters' } }], outro: [400, { error: { message: 'content policy violation' } }] },
  pedido: { anthropic: [400, anthropicError('invalid_request_error', 'bad thing ant-SEGREDO-1')], openai: [400, { error: { message: "Unsupported parameter: 'reasoning.effort' oai-SEGREDO-2" } }], gemini: [400, { error: { message: 'bad thing gem-SEGREDO-3' } }], outro: [422, { error: 'bad thing out-SEGREDO-4' }] },
};

/** O serviço e o pedido, pelo endereço. */
const routeOf = (url) => (url.startsWith('/openai/v1') ? ['openai', url.slice(10)] : url.startsWith('/gemini') ? ['gemini', url.slice(7)] : url.startsWith('/outro/v1') ? ['outro', url.slice(9)] : ['anthropic', url.replace('/v1', '')]);

/**
 * A resposta de cada formato. reply: texto, ou { text, call: [nome, dados], stop, sources }, com stop 'cut', 'refused' ou
 * 'pause' (a Anthropic para no meio das buscas). Com sources (endereços), o serviço buscou na internet uma vez.
 */
const FORMATS = {
  anthropic: ({ text, call, stop, sources }) => ({
    id: 'msg_1', type: 'message', role: 'assistant', model: 'x',
    content: [
      { type: 'thinking', thinking: '', signature: 's' },
      ...(sources ? [{ type: 'text', text: 'Vou buscar isso.', citations: null }, { type: 'server_tool_use', id: 'b', name: 'web_search', input: { query: 'x' } }, { type: 'web_search_tool_result', tool_use_id: 'b', content: sources.map((url) => ({ type: 'web_search_result', url, title: 't', encrypted_content: 'e', page_age: null })) }] : []),
      ...(text ? [{ type: 'text', text, citations: sources ? sources.map((url) => ({ type: 'web_search_result_location', url, title: 't', cited_text: 'c', encrypted_index: 'i' })) : null }] : []),
      ...(call ? [{ type: 'tool_use', id: 't', name: call[0], input: call[1] }] : []),
    ],
    stop_reason: stop === 'pause' ? 'pause_turn' : stop === 'cut' ? 'max_tokens' : stop === 'refused' ? 'refusal' : call ? 'tool_use' : 'end_turn', stop_sequence: null,
    usage: { input_tokens: 1000, output_tokens: 500, server_tool_use: sources ? { web_search_requests: 1, web_fetch_requests: 0 } : null },
  }),
  openai: ({ text, call, stop, sources }) => ({
    id: 'resp_1', object: 'response', status: stop === 'cut' ? 'incomplete' : 'completed', incomplete_details: stop === 'cut' ? { reason: 'max_output_tokens' } : null, error: null,
    output: [
      { type: 'reasoning', summary: [] },
      ...(sources ? [{ type: 'message', content: [{ type: 'output_text', text: 'Vou buscar isso.', annotations: [] }] }, { type: 'web_search_call', status: 'completed', action: { type: 'search', query: 'x' } }, { type: 'web_search_call', status: 'completed', action: { type: 'open_page' } }] : []),
      ...(stop === 'refused' ? [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] : text ? [{ type: 'message', content: [{ type: 'output_text', text, annotations: (sources || []).map((url) => ({ type: 'url_citation', url, title: 't', start_index: 0, end_index: 1 })) }] }] : []), ...(call ? [{ type: 'function_call', name: call[0], arguments: JSON.stringify(call[1]) }] : []),
    ],
    usage: { input_tokens: 1000, output_tokens: 500, output_tokens_details: { reasoning_tokens: 100 } },
  }),
  google: ({ text, stop, sources = [] }) => ({
    candidates: [{ content: { role: 'model', parts: [{ text: 'pensando', thought: true }, ...(text ? [{ text }] : [])] }, finishReason: stop === 'refused' ? 'SAFETY' : 'STOP', groundingMetadata: { webSearchQueries: sources.length ? ['x'] : [], groundingChunks: sources.map((uri) => ({ web: { uri, title: 't' } })) } }],
    usageMetadata: { promptTokenCount: 600, toolUsePromptTokenCount: 400, candidatesTokenCount: 300, thoughtsTokenCount: 200 },
  }),
  chat: ({ text, call, stop }) => ({
    choices: [{ message: { role: 'assistant', content: text || null, ...(call ? { tool_calls: [{ type: 'function', function: { name: call[0], arguments: JSON.stringify(call[1]) } }] } : {}) }, finish_reason: stop === 'cut' ? 'length' : stop === 'refused' ? 'content_filter' : 'stop' }],
    usage: { prompt_tokens: 1000, completion_tokens: 300, total_tokens: 1500 },
  }),
};

function createCloud() {
  const cloud = {
    calls: [], // { service, path, key, body }, só as perguntas
    lists: 0, // quantas vezes pediram a lista de modelos
    reply: () => 'Resposta da internet',
    fail: null, // (serviço, corpo) → nome em ERRORS, 'queda', ou null
    models: structuredClone(MODELS),
    checksList: true, // a lista de modelos do "outro" confere a chave?
    images: [], // { service, path, body }: os pedidos de imagem (body.photo: a foto que veio junto, em bytes)
    songs: [], // { service, path, body }: os pedidos de música
    videos: [], // { service, path, body }: os pedidos de vídeo (body.photo: a foto, em bytes)
    polls: 0, // quantas vezes perguntaram se o vídeo ficou pronto
    downloads: [], // { path, key }: os vídeos baixados do armazém, e a chave que veio junto (deve vir vazia)
    video: null, // o que o armazém devolve como vídeo (padrão: um MP4)
    videoEnd: null, // como o vídeo do Grok termina: null (pronto), 'moderacao' (filtrado) ou 'falha' (barrado no meio)
    videoTicks: 4000000000, // o custo que o Grok informa (US$ 0,40), ou null
    imageCost: 0.04, // o que o "outro" diz que cobrou
    song: null, // o que o Gemini devolve como música (padrão: um MP3)
    rejectStore: false, // o Gemini recusa o campo "store", como um modelo que não o conhece
  };
  cloud.server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const [service, path] = routeOf(req.url.split('?')[0]);
    const key = req.headers['x-api-key'] || req.headers['x-goog-api-key'] || String(req.headers.authorization || '').replace('Bearer ', '');
    if (req.url.startsWith('/armazem/')) {
      // o armazém de arquivos: não pede chave (e não deve receber nenhuma)
      cloud.downloads.push({ path: req.url, key });
      res.writeHead(200, { 'Content-Type': 'video/mp4' });
      return res.end(cloud.video || MP4);
    }
    const answer = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    };
    const open = path === '/models' && service === 'outro' && !cloud.checksList;
    if (path === '/models') cloud.lists++;
    if (!open && key !== KEYS[service]) return answer(...ERRORS.chave[service]);
    if (path === '/models') return answer(200, { data: cloud.models[service], has_more: false, first_id: null, last_id: null });
    if (path === '/images/models' && service === 'outro') return answer(200, { data: IMAGE_MODELS });
    if (path === '/video-generation-models' && service === 'outro') return answer(200, { models: VIDEO_MODELS });
    if (req.method === 'GET' && (path.startsWith('/videos/') || path.startsWith('/files/'))) return videoStatus(cloud, { service, path, req, res, answer });
    if (MEDIA_PATHS[service] && MEDIA_PATHS[service].includes(path)) return makeMedia(cloud, { service, path, req, raw: Buffer.concat(chunks), answer });
    const body = JSON.parse(Buffer.concat(chunks));
    cloud.calls.push({ service, path, key, body });
    const problem = cloud.fail && cloud.fail(service, body);
    if (problem === 'queda') return req.socket.destroy();
    if (problem) return answer(...ERRORS[problem][service]);
    const reply = await cloud.reply({ service, body, text: questionOf(body), system: systemOf(body) });
    return answer(200, (FORMATS[path.endsWith(':generateContent') ? 'google' : service] || FORMATS.chat)(typeof reply === 'string' ? { text: reply } : reply));
  });
  return cloud;
}

// ===== Imagem e música =====
const MEDIA_PATHS = { openai: ['/images/generations', '/images/edits'], gemini: ['/interactions'], outro: ['/images', '/videos/generations'] };

/** Lê um multipart/form-data simples (o /images/edits da OpenAI): os campos de texto e o arquivo da foto. */
function readForm(raw, type) {
  const boundary = `--${/boundary=(.+)$/.exec(type)[1]}`;
  const fields = {};
  let photo = null;
  for (const part of raw.toString('latin1').split(boundary).slice(1, -1)) {
    const [head, ...rest] = part.split('\r\n\r\n');
    const value = rest.join('\r\n\r\n').replace(/\r\n$/, '');
    const name = /name="([^"]+)"/.exec(head)[1];
    if (/filename=/.test(head)) photo = Buffer.from(value, 'latin1');
    else fields[name] = value;
  }
  return { ...fields, photo };
}

/** A foto que veio no pedido, em bytes, no formato de cada serviço. */
function photoIn(service, body) {
  if (service === 'gemini') return Array.isArray(body.input) ? Buffer.from(body.input.find((p) => p.type === 'image').data, 'base64') : null;
  if (service === 'outro' && body.image) return Buffer.from(body.image.url.split(',')[1], 'base64');
  if (service === 'outro') return body.input_references ? Buffer.from(body.input_references[0].image_url.url.split(',')[1], 'base64') : null;
  return body.photo;
}

const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(4096, 1)]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(8192, 2)]);

/**
 * Perguntas sobre o vídeo: no Grok, GET /videos/{id}; no Gemini, GET /files/{id} e o download, que redireciona para o
 * armazém. Na primeira pergunta, ainda não ficou pronto.
 */
function videoStatus(cloud, { service, path, req, res, answer }) {
  const host = `http://${req.headers.host}`;
  if (service === 'gemini' && path.endsWith(':download')) {
    res.writeHead(302, { Location: `/armazem/${path.split('/')[2].replace(':download', '')}.mp4` });
    return res.end();
  }
  const ready = ++cloud.polls % 2 === 0;
  if (service === 'gemini') return answer(200, { name: `files/${path.split('/')[2]}`, mimeType: 'video/mp4', state: ready ? 'ACTIVE' : 'PROCESSING' });
  if (!ready) return answer(200, { status: 'pending', progress: 40 });
  if (cloud.videoEnd === 'falha') return answer(200, { status: 'failed', error: { code: 'invalid_argument', message: 'Content blocked by moderation' } });
  return answer(200, {
    status: 'done', model: 'grok-imagine-video-1.5',
    video: { url: `${host}/armazem/${path.split('/')[2]}.mp4`, duration: 5, respect_moderation: cloud.videoEnd !== 'moderacao' },
    ...(cloud.videoTicks ? { usage: { cost_in_usd_ticks: cloud.videoTicks } } : {}),
  });
}

async function makeMedia(cloud, { service, path, req, raw, answer }) {
  const multipart = /multipart\/form-data/.test(req.headers['content-type']);
  const body = multipart ? readForm(raw, req.headers['content-type']) : JSON.parse(raw);
  const music = /^lyria/.test(body.model);
  const video = path === '/videos/generations' || /omni/.test(body.model);
  (music ? cloud.songs : video ? cloud.videos : cloud.images).push({ service, path, body: music ? body : { ...body, photo: photoIn(service, body) }, multipart });
  if (service === 'gemini' && cloud.rejectStore && 'store' in body) return answer(400, { error: { code: 400, message: 'Invalid JSON payload received. Unknown name "store": Cannot find field.', status: 'INVALID_ARGUMENT' } });
  const problem = cloud.fail && cloud.fail(service, body);
  if (problem === 'queda') return req.socket.destroy();
  if (problem) return answer(...ERRORS[problem][service]);
  if (music) return answer(200, { id: 'i2', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: '[Verse] ...' }, { type: 'audio', mime_type: 'audio/mpeg', data: (cloud.song || MP3).toString('base64') }] }] });
  if (video && service === 'gemini') return answer(200, { id: 'i3', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'video', mime_type: 'video/mp4', uri: `https://generativelanguage.googleapis.com/v1beta/files/vid${cloud.videos.length}:download?alt=media` }] }] });
  if (video) return answer(200, { request_id: `req${cloud.videos.length}` });
  const png = (cloud.png ||= await sharp({ create: { width: 512, height: 512, channels: 3, background: '#2a6' } }).png().toBuffer()).toString('base64');
  if (service === 'gemini') return answer(200, { id: 'i1', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: 'pronto' }, { type: 'image', mime_type: 'image/png', data: png }] }] });
  if (service === 'outro') return answer(200, { created: 1, data: [{ b64_json: png }], usage: { cost: cloud.imageCost } });
  return answer(200, { created: 1, data: [{ b64_json: png }], usage: { input_tokens: 300, input_tokens_details: { text_tokens: 100, image_tokens: 200 }, output_tokens: 1000 } });
}

const questionOf = (body) => (body.contents ? body.contents[0].parts[0].text : typeof body.input === 'string' ? body.input : body.messages.findLast((m) => m.role === 'user').content);
const systemOf = (body) => (body.systemInstruction ? body.systemInstruction.parts[0].text : '') || body.system || body.instructions || body.messages[0].content;

/** As variáveis que apontam o bot para estes serviços. */
const cloudEnv = (port) => ({ ANTHROPIC_URL: `http://127.0.0.1:${port}`, OPENAI_URL: `http://127.0.0.1:${port}/openai/v1`, GEMINI_URL: `http://127.0.0.1:${port}/gemini` });

module.exports = { KEYS, cloudEnv, createCloud, questionOf, systemOf };
