'use strict';
/**
 * 🧩 O ComfyUI pago: os nós pagos (Partner Nodes) do ComfyUI do bot, cobrados nos créditos da conta da Comfy.
 *
 * - A chave (de platform.comfy.org) vai junto com cada pedido ao ComfyUI, em extra_data.api_key_comfy_org, e é ele
 *   quem chama o serviço do nó (Kling, Veo, Flux...). Para conferir a chave e ler o saldo, o bot pergunta à
 *   api.comfy.org, que não cobra por isso.
 * - A lista vem do próprio ComfyUI (/api/object_info): cada nó pago que faz imagem, música ou vídeo a partir de um
 *   texto (e, no vídeo com foto, de uma foto) vira um modelo, e o nó com vários modelos vira um por modelo. Os nós
 *   que pedem o que o bot não tem (outro vídeo, um áudio, uma máscara, duas fotos) ficam de fora.
 * - O preço é a etiqueta do nó (uma fórmula JSONata, a mesma que o ComfyUI mostra), calculada com os valores que o
 *   bot manda. É uma estimativa: o valor certo é o da conta na Comfy.
 */
const crypto = require('crypto');
const jsonata = require('jsonata');
const sharp = require('sharp');
const config = require('../../config');
const comfyui = require('../comfyuiClient');
const { CloudError, cloudError, shorten } = require('./errors');
const { poll, request } = require('./http');

const api = () => (process.env.COMFY_API_URL || 'https://api.comfy.org').replace(/\/+$/, '');
const base = () => comfyui.baseUrl();
const INFO_KEEP_MS = 60000; // a lista de nós serve para os três tipos de mídia de uma vez
const BALANCE_KEEP_MS = 10 * 60000;
const NET_DOWN_MS = 45000;
const MAX_PER_NODE = 40; // um nó com uma lista enorme de modelos não enche a página
const MAX_BYTES = { image: 50e6, music: 50e6, video: 200e6 };
const OUT = { image: 'IMAGE', music: 'AUDIO', video: 'VIDEO' };
const MIME = { music: 'audio/mpeg', video: 'video/mp4' };
const DYN = 'COMFY_DYNAMICCOMBO_V3';
const GROW = 'COMFY_AUTOGROW_V3';
const SIMPLE = new Set(['STRING', 'INT', 'FLOAT', 'BOOLEAN', 'COMBO']);
const PROMPT_NAMES = ['prompt', 'text_prompt', 'prompt_text', 'text'];
// onde vai a foto, quando o nó aceita uma sem exigir (a primeira desta lista que ele tiver)
const PHOTO_NAMES = ['image', 'first_frame', 'start_frame', 'input_image', 'image_prompt', 'images', 'reference_image', 'reference_images', 'image_ref', 'init_image', 'keyframes'];
const MAX_SEED = 2147483647;

const lastOf = (input) => input.id.split('.').pop().toLowerCase();

// ===== Os nós =====
/** O que tem dentro de uma escolha dinâmica de duração: a opção com um número (ex.: "custom") ganha de "auto". */
function pickOption(id, options) {
  if (/duration|length/i.test(id.split('.').pop())) {
    const numeric = options.find((o) => Object.values({ ...(o.inputs || {}).required, ...(o.inputs || {}).optional }).some((s) => ['INT', 'FLOAT'].includes(s && s[0])));
    if (numeric) return numeric;
  }
  return options[0];
}

/**
 * As entradas do nó numa lista só, com as escolhas dinâmicas já feitas (picks: id → opção) e os nomes como o
 * ComfyUI espera ("model.resolution"). Cada uma: { id, type, required, opts, options, value (escolha dinâmica),
 * grow (lista que cresce: { names, min, of }) }.
 */
function flatten(inputs, picks, prefix = '') {
  const out = [];
  for (const sec of ['required', 'optional']) {
    for (const [name, spec] of Object.entries((inputs && inputs[sec]) || {})) {
      if (!Array.isArray(spec)) continue;
      const id = prefix + name;
      const required = sec === 'required';
      const opts = spec[1] && typeof spec[1] === 'object' ? spec[1] : {};
      const type = Array.isArray(spec[0]) ? 'COMBO' : String(spec[0]);
      if (type === DYN) {
        const options = (opts.options || []).filter((o) => o && o.key !== undefined);
        if (!options.length) {
          out.push({ id, type: 'BROKEN', required });
          continue;
        }
        const chosen = options.find((o) => String(o.key) === picks[id]) || pickOption(id, options);
        out.push({ id, type, required, value: chosen.key, options: options.map((o) => o.key) });
        out.push(...flatten(chosen.inputs, picks, `${id}.`));
      } else if (type === GROW) {
        const t = opts.template || {};
        const inner = Object.values({ ...(t.input || {}).required, ...(t.input || {}).optional })[0] || [];
        const names = Array.isArray(t.names) ? t.names : Array.from({ length: Number(t.max) || 0 }, (_, i) => `${t.prefix || ''}${i}`);
        const min = Number.isFinite(t.min) ? t.min : Array.isArray(t.names) ? 0 : 1;
        out.push({ id, type, required: min > 0, grow: { names, min, of: Array.isArray(inner[0]) ? 'COMBO' : String(inner[0]) } });
      } else {
        out.push({ id, type, required, opts, options: type === 'COMBO' ? (Array.isArray(spec[0]) ? spec[0] : opts.options || []) : null });
      }
    }
  }
  return out;
}

/** Um nó (com um dos seus modelos) vira um modelo da lista, ou null se o bot não souber usar. */
function classify({ node, def, kind, inputs, model, choice }) {
  const prompt = PROMPT_NAMES.map((n) => inputs.find((i) => i.type === 'STRING' && lastOf(i) === n)).find(Boolean);
  if (!prompt) return null;
  const lyrics = inputs.find((i) => i.type === 'STRING' && lastOf(i) === 'lyrics') || null;
  if (kind === 'music' && !lyrics && !/music|song/i.test(`${node} ${def.display_name || ''}`)) return null; // voz e efeitos não são música
  const images = inputs.filter((i) => i.type === 'IMAGE' || (i.type === GROW && i.grow.of === 'IMAGE'));
  const needed = images.filter((i) => i.required);
  if (needed.length > 1 || needed.some((i) => i.type === GROW && i.grow.min > 1)) return null; // duas fotos (começo e fim)
  const slot = needed[0] || PHOTO_NAMES.map((n) => images.find((i) => lastOf(i) === n)).find(Boolean) || null;
  const fillable = (i) => i === slot || i.type === DYN || (SIMPLE.has(i.type) && !(i.type === 'COMBO' && !i.options.length && i.opts.default === undefined));
  if (inputs.some((i) => i.required && !fillable(i))) return null;
  const needsPhoto = needed.length > 0;
  if (needsPhoto && kind !== 'video') return null; // a imagem e a música também precisam sair sem foto
  const label = String(def.display_name || node).replace(/\s+/g, ' ').trim().slice(0, 80);
  return {
    id: choice === null ? node : `${node}:${choice}`,
    name: choice === null ? label : `${label} (${String(choice).slice(0, 60)})`,
    node, kind, choice, inputs,
    model: model ? model.id : null,
    prompt: prompt.id,
    lyrics: lyrics ? lyrics.id : null,
    slot,
    photo: Boolean(slot),
    needsPhoto,
    out: def.output.indexOf(OUT[kind]),
    badge: def.price_badge && def.price_badge.engine === 'jsonata' && typeof def.price_badge.expr === 'string' ? def.price_badge : null,
    group: String(def.category || '').split('/').pop(),
  };
}

/** A lista de nós do ComfyUI ({ nó: definição }) vira { image, music, video }: os modelos de cada tipo. */
function catalog(info) {
  const found = { image: [], music: [], video: [] };
  for (const [node, def] of Object.entries(info || {})) {
    if (!def || !def.api_node || def.deprecated || def.experimental || def.dev_only || !Array.isArray(def.output)) continue;
    const kind = Object.keys(OUT).find((k) => def.output[0] === OUT[k]);
    if (!kind) continue;
    const top = flatten(def.input, {});
    const model = top.find((i) => ['model', 'model_name'].includes(i.id) && (i.type === DYN || i.type === 'COMBO') && i.options.length);
    const choices = model ? model.options.slice(0, MAX_PER_NODE) : [null];
    for (const choice of choices) {
      const inputs = model && model.type === DYN ? flatten(def.input, { [model.id]: String(choice) }) : top;
      const entry = classify({ node, def, kind, inputs, model, choice });
      if (entry) found[kind].push(entry);
    }
  }
  for (const list of Object.values(found)) list.sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
  return found;
}

// ===== Preencher o pedido =====
const ratio = (text) => {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[:x×]\s*(\d+(?:\.\d+)?)/i.exec(String(text));
  return m && Number(m[2]) ? Number(m[1]) / Number(m[2]) : null;
};
const closest = (options, want, measure) => {
  let best;
  for (const o of options) {
    const v = measure(o);
    if (v === null || !Number.isFinite(v)) continue;
    if (!best || Math.abs(Math.log(v / want)) < Math.abs(Math.log(best.v / want))) best = { o, v };
  }
  return best ? best.o : undefined;
};

function defaultOf(input) {
  if (input.type === DYN) return input.value;
  const { opts = {} } = input;
  if (opts.default !== undefined) return opts.default;
  if (input.type === 'COMBO') return input.options[0];
  if (input.type === 'INT' || input.type === 'FLOAT') return Number.isFinite(opts.min) ? Math.max(opts.min, 0) : 0;
  if (input.type === 'BOOLEAN') return false;
  return input.type === 'STRING' ? '' : undefined;
}

/** Os segundos pedidos, no que o campo aceita: o mais perto dentro do mínimo e do máximo, ou da lista. */
function secondsFor(input, seconds) {
  if (input.type === 'COMBO') return closest(input.options, seconds, (o) => parseFloat(o));
  const { min = 0, max = Infinity } = input.opts;
  const value = Math.min(max, Math.max(min, seconds));
  return input.type === 'INT' ? Math.round(value) : value;
}

/** O valor que o bot escolhe para uma entrada, ou undefined (fica o padrão do nó). */
function choose(entry, input, want) {
  const last = lastOf(input);
  const { type } = input;
  if (input.id === entry.prompt) return want.text;
  if (input.id === entry.lyrics) return want.lyrics || '';
  if (last === 'negative_prompt') return undefined;
  if (/seed/.test(last) && type === 'INT') {
    const { min = 0, max = MAX_SEED } = input.opts;
    return min + crypto.randomInt(Math.max(1, Math.min(max, MAX_SEED) - min));
  }
  if (/aspect|ratio/.test(last) && (type === 'COMBO' || type === 'STRING')) {
    if (type === 'STRING') return want.aspect || undefined;
    const free = want.photo ? input.options.find((o) => /auto|match|input|original/i.test(String(o))) : undefined;
    return free !== undefined ? free : want.ratio ? closest(input.options, want.ratio, ratio) : undefined;
  }
  if (last === 'size' && type === 'COMBO' && want.ratio) {
    const free = want.photo ? input.options.find((o) => /auto/i.test(String(o))) : undefined;
    return free !== undefined ? free : closest(input.options, want.ratio, ratio);
  }
  if ((last === 'width' || last === 'height') && type === 'INT' && want.ratio) {
    const pair = Object.fromEntries(['width', 'height'].map((n) => [n, entry.inputs.find((i) => lastOf(i) === n && i.type === 'INT')]));
    if (!pair.width || !pair.height) return undefined;
    const area = (pair.width.opts.default || 1024) * (pair.height.opts.default || 1024);
    const size = { width: Math.sqrt(area * want.ratio), height: Math.sqrt(area / want.ratio) }[last];
    const { min = 64, max = 4096 } = input.opts;
    return Math.min(max, Math.max(min, Math.round(size / 64) * 64));
  }
  if (/duration|seconds|length/.test(last) && want.seconds && ['INT', 'FLOAT', 'COMBO'].includes(type)) return secondsFor(input, want.seconds);
  if (entry.kind === 'video' && last === 'resolution' && type === 'COMBO') {
    return input.options.find((o) => String(o).toLowerCase() === '720p');
  }
  if (entry.kind === 'video' && /^(generate_audio|audio|with_audio|sound|generate_sound)$/.test(last) && type === 'BOOLEAN') return true; // como os outros serviços: com som
  return undefined;
}

/** Os valores do pedido (id → valor), sem a foto. want: { text, lyrics, aspect, ratio, seconds, photo }. */
function fill(entry, want) {
  const values = {};
  for (const input of entry.inputs) {
    if (input === entry.slot || input.type === GROW || input.type === 'IMAGE') continue; // fotos a mais ficam de fora
    if (input.type === DYN) {
      values[input.id] = input.value;
      continue;
    }
    if (input.id === entry.model) {
      values[input.id] = entry.choice;
      continue;
    }
    const value = choose(entry, input, want);
    if (value !== undefined) values[input.id] = value;
    else if (input.required) values[input.id] = defaultOf(input);
  }
  return values;
}

/** Onde a foto entra: o nome da entrada (numa lista que cresce, a primeira linha dela). */
const slotId = (slot) => (slot.type === GROW ? `${slot.id}.${slot.grow.names[0]}` : slot.id);

// ===== O preço =====
const compiled = new Map(); // fórmula → expressão pronta

/** Como o ComfyUI entrega o valor à fórmula: número, sim/não, ou texto em minúsculas. */
function normalize(raw, type) {
  if (raw === undefined || raw === null) return null;
  const t = String(type || '').toUpperCase();
  if (t === 'INT' || t === 'FLOAT') return Number.isFinite(Number(raw)) ? Number(raw) : null;
  if (t === 'BOOLEAN') return typeof raw === 'boolean' ? raw : /^(true|false)$/i.test(String(raw).trim()) ? /^true$/i.test(String(raw).trim()) : null;
  if (t === 'COMBO' && (typeof raw === 'number' || typeof raw === 'boolean')) return raw;
  return String(raw).trim().toLowerCase();
}

/** O resultado da fórmula em dólares por pedido, ou null (texto, ou por segundo sem saber quantos). */
function usdOf(result, seconds) {
  if (!result || typeof result !== 'object') return null;
  const value = result.type === 'range_usd' ? result.max_usd : result.type === 'list_usd' && Array.isArray(result.usd) ? Math.max(...result.usd) : result.type === 'usd' || !result.type ? result.usd : null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  const unit = String((result.format && result.format.suffix) || '').toLowerCase().replace(/\s+/g, '');
  if (/^\/(s|sec|second)$/.test(unit)) return seconds ? value * seconds : null;
  if (/^\/(min|minute)$/.test(unit)) return seconds ? (value * seconds) / 60 : null;
  if (!unit || /\/(run|image|img|video|song|request|generation)\b/.test(unit)) return value; // "x images/Run", "/Image (1K)": o bot pede um só
  return null; // por segundo de GPU, por mil caracteres...: não dá para saber antes
}

/** Quanto o pedido custa, pela etiqueta do nó, ou null. Nunca lança. */
async function priceOf(entry, values, seconds) {
  const { badge } = entry;
  if (!badge) return null;
  try {
    if (!compiled.has(badge.expr)) compiled.set(badge.expr, jsonata(badge.expr));
    const deps = badge.depends_on || {};
    const widgets = {};
    for (const dep of deps.widgets || []) {
      const input = entry.inputs.find((i) => i.id === dep.name);
      const raw = dep.name in values ? values[dep.name] : input ? defaultOf(input) : undefined;
      widgets[dep.name] = normalize(raw, dep.type); // o que não vale para o modelo escolhido vai vazio, como no ComfyUI
    }
    const slot = entry.slot && values.__photo ? entry.slot.id : null;
    const inputs = Object.fromEntries((deps.inputs || []).map((name) => [name, { connected: name === slot }]));
    const inputGroups = Object.fromEntries((deps.input_groups || []).map((name) => [name, name === slot ? 1 : 0]));
    return usdOf(await compiled.get(badge.expr).evaluate({ widgets, inputs, inputGroups }), seconds);
  } catch {
    return null;
  }
}

// ===== A lista do ComfyUI =====
let cache = null; // { at, promise }

/** A lista de nós do ComfyUI e os modelos de cada tipo, guardados por um minuto. */
function load(signal) {
  if (cache && Date.now() - cache.at < INFO_KEEP_MS) return cache.promise;
  const promise = (async () => {
    let res;
    try {
      res = await fetch(`${base()}/api/object_info`, { signal });
    } catch {
      throw cloudError('down', 'o ComfyUI não respondeu');
    }
    if (!res.ok) throw cloudError('down', `o ComfyUI respondeu erro ${res.status}`);
    const info = await res.json().catch(() => null);
    if (!info || typeof info !== 'object') throw cloudError('params', 'o ComfyUI mandou uma lista de nós estragada');
    return { info, models: catalog(info) };
  })();
  cache = { at: Date.now(), promise };
  promise.catch(() => { if (cache && cache.promise === promise) cache = null; });
  return promise;
}

/** O pedido típico de cada tipo, para o preço da lista. */
const sample = (kind) => ({
  image: { aspect: '1:1', ratio: 1 },
  video: { aspect: '16:9', ratio: 16 / 9, seconds: Number(config.video.durationSec) || 5 },
  music: { seconds: Number(config.musica.durationSec) || 75 },
})[kind];

/** Os modelos de um tipo, com o preço (no vídeo, por segundo) e uma nota quando o nó não chega no pedido. */
async function list(kind, { key, signal }) {
  refreshBalance(key);
  const { models } = await load(signal);
  return Promise.all(models[kind].map(async (entry) => {
    const want = { ...sample(kind), text: 'x', lyrics: 'x' };
    const values = fill(entry, want);
    const length = Object.entries(values).find(([id]) => /duration|seconds|length/.test(id.split('.').pop()) && id !== entry.prompt);
    const seconds = length ? parseFloat(length[1]) || want.seconds : want.seconds;
    const price = await priceOf(entry, values, seconds);
    const short = kind === 'video' && length && seconds < want.seconds ? `até ${seconds} s` : null;
    return {
      id: entry.id, name: entry.name, photo: entry.photo, needsPhoto: entry.needsPhoto,
      price: price === null ? null : kind === 'video' ? price / seconds : price,
      note: [entry.needsPhoto ? 'só com foto' : null, short].filter(Boolean).join(' · ') || null,
    };
  }));
}

// ===== Fazer =====
/** O erro do ComfyUI (o nó repassa o do serviço) na explicação de sempre. */
function failure(text, key) {
  const t = String(text || '');
  if (/unauthori[sz]ed|login first|api.?key|\b401\b/i.test(t)) return cloudError('key');
  if (/payment required|add credits|insufficient|budget|\b402\b/i.test(t)) return cloudError('credits');
  if (/rate limit|too many|concurrency|\b429\b/i.test(t)) return cloudError('busy');
  if (/moderat|content.?(policy|filter)|safety|prohibited|violat|nsfw|inappropriate|sensitive|blocked/i.test(t)) return cloudError('refused');
  if (/service.?unavailable|\b50[234]\b|timed? ?out|timeout/i.test(t)) return cloudError('down', shorten(t, key).slice(0, 120));
  return cloudError('params', `o nó falhou${t ? `: ${shorten(t, key)}` : ''}`);
}

async function comfyFetch(path, init, signal) {
  try {
    return await fetch(`${base()}${path}`, { ...init, signal });
  } catch {
    throw cloudError('down', signal.aborted ? 'demorou demais' : 'o ComfyUI não respondeu');
  }
}

/** Tira o pedido da fila do ComfyUI e interrompe, se for ele que está rodando. */
async function cancel(id) {
  const post = (path, body) => fetch(`${base()}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) }).catch(() => null);
  await post('/api/queue', { delete: [id] });
  await post('/api/interrupt', { prompt_id: id });
}

/** O nó que guarda o resultado: a imagem fica só na pasta temporária do ComfyUI; vídeo e música, na pasta do bot. */
function saver(kind, from, info) {
  const prefix = `${comfyui.BOT_SUBFOLDER}/pago`;
  if (kind === 'image') return { class_type: 'PreviewImage', inputs: { images: from } };
  if (kind === 'video') return { class_type: 'SaveVideo', inputs: { video: from, filename_prefix: prefix, format: 'mp4', 'format.codec': 'h264' } };
  if (info.SaveAudioAdvanced) return { class_type: 'SaveAudioAdvanced', inputs: { audio: from, filename_prefix: prefix, format: 'mp3', 'format.quality': 'V0' } };
  return { class_type: 'SaveAudioMP3', inputs: { audio: from, filename_prefix: prefix, quality: 'V0' } };
}

/** Espera o pedido terminar no ComfyUI e devolve o arquivo que o nó de saída guardou. */
async function finished(id, key, signal) {
  let downSince = null;
  return poll(async () => {
    let body;
    try {
      const res = await fetch(`${base()}/api/history/${id}`, { signal });
      body = res.ok ? await res.json() : null;
      downSince = null;
    } catch (err) {
      if (signal.aborted) throw err;
      downSince = downSince || Date.now();
      if (Date.now() - downSince > NET_DOWN_MS) throw cloudError('down', 'o ComfyUI parou de responder');
      return null;
    }
    const run = body && body[id];
    if (!run) return null;
    const status = run.status || {};
    if (status.status_str === 'error') {
      const error = (status.messages || []).find((m) => Array.isArray(m) && m[0] === 'execution_error');
      throw failure(error && error[1] ? error[1].exception_message : '', key);
    }
    const saved = run.outputs && run.outputs['3'];
    const file = saved && Object.values(saved).flat().find((f) => f && typeof f === 'object' && f.filename);
    if (file) return file;
    if (status.completed) throw cloudError('params', 'o nó terminou sem mandar o arquivo');
    return null;
  }, signal);
}

async function make(kind, { key, model, prompt, photo, aspect, seconds, style, lyrics, signal }) {
  const { info, models } = await load(signal);
  const entry = models[kind].find((e) => e.id === model);
  if (!entry) throw cloudError('model', 'o nó não está mais no seu ComfyUI');
  const bytes = photo ? (Buffer.isBuffer(photo) ? photo : photo.data) : null; // a foto vem como { data, mime }
  if (entry.needsPhoto && !bytes) throw cloudError('params', 'esse nó só funciona com foto');
  const meta = bytes ? await sharp(bytes).metadata().catch(() => ({})) : {};
  const sung = kind === 'music' && entry.lyrics && style;
  const want = {
    text: sung ? `${style}\n\nSung in Brazilian Portuguese with clear diction. Length: about ${seconds} seconds.` : prompt,
    lyrics: sung ? lyrics : '',
    aspect,
    ratio: ratio(aspect) || (meta.width && meta.height ? meta.width / meta.height : null),
    seconds,
    photo: Boolean(bytes && entry.slot),
  };
  const values = fill(entry, want);
  const graph = { 1: { class_type: entry.node, inputs: { ...values } }, 3: saver(kind, ['1', entry.out], info) };
  if (want.photo) {
    let name;
    try {
      name = await comfyui.uploadBytes(bytes, `pago-${Date.now()}.jpg`, 'image/jpeg');
    } catch (err) {
      throw cloudError('down', `não consegui mandar a foto ao ComfyUI (${err.message})`);
    }
    graph[2] = { class_type: 'LoadImage', inputs: { image: name } };
    graph[1].inputs[slotId(entry.slot)] = ['2', 0];
  }
  const id = crypto.randomUUID();
  const res = await comfyFetch('/api/prompt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // front: o nó pago não usa a GPU; passa na frente de quem espera na fila do ComfyUI
    body: JSON.stringify({ prompt: graph, client_id: 'whatsapp-bot', prompt_id: id, extra_data: { api_key_comfy_org: key }, front: true }),
  }, signal);
  if (!res.ok) {
    const text = shorten(await res.text().catch(() => ''), key);
    throw /node_type|does not exist|not found|missing_node/i.test(text) ? cloudError('model', 'o nó não está no seu ComfyUI') : cloudError('params', `o ComfyUI recusou o pedido: ${text.slice(0, 160)}`);
  }
  let file;
  try {
    file = await finished(id, key, signal);
  } catch (err) {
    if (!(err instanceof CloudError) || err.kind === 'down') await cancel(id); // não pode ficar ocupando o ComfyUI
    throw err instanceof CloudError ? err : cloudError('down', 'demorou demais');
  }
  const query = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder || '', type: file.type || 'output' });
  const got = await comfyFetch(`/api/view?${query}`, {}, signal);
  if (!got.ok) throw cloudError('down', `não consegui baixar o arquivo do ComfyUI (erro ${got.status})`);
  const data = Buffer.from(await got.arrayBuffer());
  if (!data.length) throw cloudError('params', 'o ComfyUI mandou um arquivo vazio');
  if (data.length > MAX_BYTES[kind]) throw cloudError('params', 'o arquivo veio grande demais');
  const length = Object.entries(values).find(([name]) => /duration|seconds|length/.test(name.split('.').pop()));
  const used = length ? parseFloat(length[1]) || seconds : seconds;
  const cost = await priceOf(entry, { ...values, __photo: want.photo }, used);
  return { data, mime: MIME[kind] || null, usage: { seconds: used }, cost };
}

// ===== A chave e o saldo =====
let balance = null; // { key, at, usd }

/** Confere a chave na Comfy e guarda o saldo. Uma conta que nunca usou nada ainda não tem saldo (404). */
async function checkKey({ key, signal }) {
  try {
    const body = await request(`${api()}/customers/balance`, { key, headers: { 'X-API-Key': key }, signal });
    const cents = Number(body && body.amount_cents);
    balance = { key, at: Date.now(), usd: Number.isFinite(cents) ? cents / 100 : null };
  } catch (err) {
    if (!(err instanceof CloudError) || err.kind !== 'model') throw err;
    balance = { key, at: Date.now(), usd: 0 };
  }
  return [];
}

/** O saldo na Comfy, de até 10 min atrás (null: ainda não leu). Lê de novo em segundo plano. */
function refreshBalance(key) {
  if (!key || (balance && balance.key === key && Date.now() - balance.at < BALANCE_KEEP_MS)) return;
  checkKey({ key, signal: AbortSignal.timeout(15000) }).catch(() => {});
}
const balanceOf = (key) => (balance && balance.key === key ? balance.usd : null);

const kindOf = (kind) => ({ list: (args) => list(kind, args), make: (args) => make(kind, args) });

module.exports = {
  listModels: async () => [], // só mídia: o texto fica com os outros serviços
  checkKey,
  balance: balanceOf,
  media: { image: kindOf('image'), music: kindOf('music'), video: kindOf('video') },
  __catalog: catalog, // para os testes
  __fill: fill,
  __priceOf: priceOf,
};
