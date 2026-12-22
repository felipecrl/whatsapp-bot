'use strict';
/**
 * ☁️ Serviços de IA da internet: Anthropic, OpenAI, Gemini e qualquer outro no formato da OpenAI, adicionado
 * no painel pelo endereço.
 *
 * Aqui ficam a chave de cada um, a lista de modelos, o gasto do mês e a pausa depois de uma falha, em
 * data/ia-servicos.json. Conectar não manda nada para o serviço: quem liga é a escolha do modelo
 * (AI_CLOUD_MODEL = "serviço/modelo"). Quem decide quando usar é o services/ai.js.
 *
 * Alguns serviços também desenham, compõem e fazem vídeo (media.image, media.music e media.video no driver): a escolha
 * é o IMAGE_CLOUD_MODEL, o MUSIC_CLOUD_MODEL, o VIDEO_CLOUD_MODEL e o VIDEO_PHOTO_CLOUD_MODEL, e quem usa é o
 * media/cloudImage.js, o media/cloudMusic.js e o media/cloudVideo.js. O ComfyUI pago (mediaOnly) só faz mídia: ele não
 * tem modelos de texto, e a chave se confere pelo saldo.
 *
 * A chave vem do painel ou do .env e só sai daqui para o próprio serviço: list() nunca a devolve.
 */
const fs = require('fs');
const path = require('path');
const config = require('../config');
const anthropic = require('../services/cloud/anthropic');
const chat = require('../services/cloud/chat');
const comfy = require('../services/cloud/comfy');
const gemini = require('../services/cloud/gemini');
const openai = require('../services/cloud/openai');
const { CloudError, cloudError } = require('../services/cloud/errors');
const prices = require('../services/cloud/prices');
const { checkUrl, isPrivate } = require('../services/mcp');

const FILE = path.join(__dirname, '..', '..', 'data', 'ia-servicos.json');
const MAX_KEY = 1000;
const MAX_SERVICES = 30;
const LIST_TIMEOUT_MS = 15000;
const LIST_KEEP_MS = 10 * 60 * 1000;
const LIST_RETRY_MS = 30 * 1000;
// depois de uma falha, os pedidos vão direto para a IA local por este tempo, em vez de esperar a mesma falha
const PAUSE_MS = { key: 600000, credits: 600000, model: 600000, busy: 30000, down: 60000 };
// falhou um pedido com busca na internet: pode ser só ela (desligada na conta, fora do plano). Para a busca, não o serviço
const SEARCH_PAUSE_MS = { params: 600000, credits: 600000, busy: 30000 };

const BUILT_IN = [
  {
    id: 'anthropic', name: 'Anthropic', help: 'Os modelos Claude.', driver: anthropic, env: 'ANTHROPIC_API_KEY',
    site: 'https://platform.claude.com/keys/api-keys',
    keyHelp: 'Crie uma em platform.claude.com. A assinatura do Claude não serve de chave, mas os planos Max, Ultra e Team dão um crédito mensal para usar aqui.',
  },
  {
    id: 'openai', name: 'OpenAI', help: 'Os modelos GPT.', driver: openai, env: 'OPENAI_API_KEY',
    site: 'https://platform.openai.com/api-keys',
    keyHelp: 'Crie uma em platform.openai.com. É cobrada à parte da assinatura do ChatGPT.',
  },
  {
    id: 'gemini', name: 'Google Gemini', help: 'Os modelos Gemini.', driver: gemini, env: 'GEMINI_API_KEY', sendsEffort: true,
    url: (process.env.GEMINI_URL || 'https://generativelanguage.googleapis.com/v1beta/openai').replace(/\/+$/, ''),
    site: 'https://aistudio.google.com/apikey',
    keyHelp: 'Crie uma no Google AI Studio.',
  },
  {
    id: 'comfy', name: 'ComfyUI pago', help: 'Os nós pagos do seu ComfyUI: Kling, Veo, Flux e outros.', driver: comfy, env: 'COMFY_API_KEY', mediaOnly: true,
    site: 'https://platform.comfy.org',
    keyHelp: 'Crie uma em platform.comfy.org. Os créditos são comprados lá, e quem faz o pedido é o seu ComfyUI.',
  },
];

// ===== O que fica salvo =====
let state = load(); // { services: { id: { key, custom: { name, url }, usage, last } }, spend: { month, cost, kinds: { text, image } } }

function load() {
  try {
    const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    const services = {};
    for (const [id, s] of Object.entries((saved && saved.services) || {})) {
      if (!s || (s.custom && !URL.canParse(s.custom.url))) console.warn(`⚠️  IA na internet: o serviço "${id}" está estragado em ${FILE} e foi ignorado`);
      else services[id] = s;
    }
    return { services, spend: (saved && saved.spend) || null };
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn(`⚠️  IA na internet: não consegui ler ${FILE} (${err.message}); nenhum serviço conectado`);
    return { services: {}, spend: null };
  }
}

/** Troca o estado e salva. Se não der para salvar, nada muda. */
function commit(next) {
  const before = state;
  state = next;
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = `${FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ updatedAt: new Date().toISOString(), ...state }, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, FILE);
  } catch (err) {
    state = before;
    throw new Error(`não consegui salvar ${FILE} (${err.message})`);
  }
}

const patch = (id, changes) => ({ ...state, services: { ...state.services, [id]: { ...state.services[id], ...changes } } });
const month = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

// ===== Os serviços =====
function customDef(id) {
  const { name, url } = state.services[id].custom;
  return {
    id, name, url, driver: chat, custom: true, keyOptional: isPrivate(url), free: isPrivate(url),
    help: new URL(url).host, site: new URL(url).origin, keyHelp: 'Crie uma no site do serviço.',
  };
}

const all = () => [...BUILT_IN, ...Object.keys(state.services).filter((id) => state.services[id].custom).map(customDef)];

function info(id) {
  const def = all().find((d) => d.id === id);
  if (!def) throw new Error(`serviço de IA desconhecido: ${String(id).slice(0, 40)}`);
  return def;
}

const envKey = (def) => (def.env ? String(process.env[def.env] || '').trim() : '');
const keyOf = (def) => (state.services[def.id] || {}).key || envKey(def);
const connected = (def) => Boolean(def.custom || keyOf(def));

/** "serviço/modelo" → { service, model }, ou null se o texto não for isso. O modelo pode ter barras. */
function parse(ref) {
  const at = String(ref || '').indexOf('/');
  const [service, model] = [String(ref).slice(0, at), String(ref).slice(at + 1)];
  return at > 0 && model && all().some((d) => d.id === service) ? { service, model } : null;
}

// ===== Gasto do mês =====
const spent = () => (state.spend && state.spend.month === month() ? state.spend.cost : 0);
/** O gasto do mês por tipo: { text, image }. O arquivo de antes só tinha o total, que era todo de texto. */
const spentByKind = () => (!state.spend || state.spend.month !== month() ? {} : state.spend.kinds || { text: state.spend.cost });
const overLimit = () => spent() >= config.ai.cloudLimitUsd;
const usageOf = (id) => {
  const u = (state.services[id] || {}).usage;
  return u && u.month === month() ? u : { month: month(), calls: 0, cost: 0 };
};

/** Anota o resultado de um pedido. Não conseguir salvar não pode derrubar a resposta. */
function note(id, cost, error, kind = 'text') {
  const usage = usageOf(id);
  const next = patch(id, {
    usage: { month: usage.month, calls: usage.calls + (error ? 0 : 1), cost: usage.cost + cost },
    last: { at: Date.now(), error: error || null },
  });
  try {
    const kinds = spentByKind();
    commit({ ...next, spend: { month: month(), cost: spent() + cost, kinds: { ...kinds, [kind]: (kinds[kind] || 0) + cost } } });
  } catch (err) {
    console.warn(`⚠️  IA na internet: ${err.message}`);
  }
}

// ===== Modelos =====
const lists = new Map(); // id → { key, at, models, error }: a última lista de cada serviço
const mediaLists = new Map(); // "tipo:id" → o mesmo, dos modelos de imagem, de música e de vídeo (com os que só vão com foto)

const fetchModels = (def, key) => def.driver.listModels({ url: def.url, key, signal: AbortSignal.timeout(LIST_TIMEOUT_MS), timeoutMs: LIST_TIMEOUT_MS });
const priceOf = (def, model) => model.price || (def.free ? [0, 0] : prices.lookup(def.id, model.id));

function keep(def, key, models) {
  lists.set(def.id, { key, at: Date.now(), models: models.map((m) => ({ ...m, price: priceOf(def, m) })), error: null });
}

/** Os modelos de um serviço: { models, error }. Se a busca falhar, vale a última lista. Nunca lança. */
async function models(id) {
  const def = info(id);
  const key = keyOf(def);
  const old = lists.get(id);
  const same = old && old.key === key;
  if (same && Date.now() - old.at < (old.error ? LIST_RETRY_MS : LIST_KEEP_MS)) return old;
  try {
    keep(def, key, await fetchModels(def, key));
  } catch (err) {
    lists.set(id, { key, at: Date.now(), models: same ? old.models : [], error: err.message });
  }
  return lists.get(id);
}

// O que cada tipo de mídia é: o verbo e o nome para as mensagens, a opção do painel (field em config.ai) e quanto
// esperar (há modelo que leva uns 2 min numa imagem caprichada, e mais numa música ou num vídeo).
// source: o tipo usa a lista de outro, só com os modelos que aceitam foto (o vídeo com foto vem da lista de vídeo).
const KINDS = {
  image: { does: 'desenha', what: 'de imagem', label: 'Imagem', setting: 'IMAGE_CLOUD_MODEL', field: 'cloudImageModel', timeout: 180000 },
  music: { does: 'compõe', what: 'de música', label: 'Música', setting: 'MUSIC_CLOUD_MODEL', field: 'cloudMusicModel', timeout: 300000 },
  video: { does: 'faz vídeo', what: 'de vídeo', label: 'Vídeo', setting: 'VIDEO_CLOUD_MODEL', field: 'cloudVideoModel', timeout: 900000 },
  videoPhoto: { source: 'video', does: 'anima foto', what: 'de vídeo com foto', label: 'Vídeo com foto', setting: 'VIDEO_PHOTO_CLOUD_MODEL', field: 'cloudVideoPhotoModel', timeout: 900000 },
};
const sourceOf = (kind) => KINDS[kind].source || kind;
const LISTED = Object.keys(KINDS).filter((kind) => !KINDS[kind].source); // os tipos com lista própria
const makes = (def, kind) => Boolean(def.driver.media && def.driver.media[sourceOf(kind)]);
const forgetMedia = (id) => LISTED.forEach((kind) => mediaLists.delete(`${kind}:${id}`));
// needsPhoto: o modelo só funciona com foto (há vídeo que só anima uma): fica só na lista do vídeo com foto
const fits = (kind, m) => (KINDS[kind].source ? m.photo : !m.needsPhoto);

/**
 * Os modelos de um tipo de mídia (kind: image, music, video, videoPhoto) de um serviço: { models, error }, com o preço
 * de cada (null: depende do uso). Se a busca falhar, vale a última lista. Nunca lança.
 */
async function mediaModels(kind, id) {
  const found = await mediaList(sourceOf(kind), id);
  return { ...found, models: found.models.filter((m) => fits(kind, m)) };
}

/** A lista inteira de um tipo com lista própria, guardada por 10 min. */
async function mediaList(kind, id) {
  const def = info(id);
  const key = keyOf(def);
  if (!makes(def, kind) || !connected(def)) return { models: [], error: null };
  const slot = `${kind}:${id}`;
  const old = mediaLists.get(slot);
  const same = old && old.key === key;
  if (same && Date.now() - old.at < (old.error ? LIST_RETRY_MS : LIST_KEEP_MS)) return old;
  try {
    const found = await def.driver.media[kind].list({ url: def.url, key, signal: AbortSignal.timeout(LIST_TIMEOUT_MS) });
    // o preço vem do driver quando ele sabe (o ComfyUI pago calcula pela etiqueta de cada nó)
    const priced = found.map((m) => ({ ...m, price: def.free ? 0 : m.price !== undefined ? m.price : prices.mediaPrice(kind, id, m.id) }));
    mediaLists.set(slot, { key, at: Date.now(), models: priced, error: null });
  } catch (err) {
    mediaLists.set(slot, { key, at: Date.now(), models: same ? old.models : [], error: err.message });
  }
  return mediaLists.get(slot);
}

// ===== Conectar =====
function cleanKey(text) {
  const key = String(text || '').trim().replace(/^bearer\s+/i, '');
  if (key.length > MAX_KEY || /[^\x21-\x7e]/.test(key)) throw new Error('essa chave não parece certa: copie de novo, sem espaços');
  return key;
}

/** Busca os modelos com a chave nova. Só guarda a chave se o serviço a aceitar. O que só faz mídia confere de outro jeito. */
async function tryKey(def, key) {
  if (def.mediaOnly) return def.driver.checkKey({ key, signal: AbortSignal.timeout(LIST_TIMEOUT_MS) });
  const found = await fetchModels(def, key);
  if (!found.length) throw new Error('o serviço respondeu, mas não tem nenhum modelo de texto');
  return found;
}

/** Salva a chave de um serviço, depois de conferir com ele. */
async function connect(id, text) {
  const def = info(id);
  const key = cleanKey(text);
  if (!key) throw new Error('cole a chave de acesso');
  const found = await tryKey(def, key);
  commit(patch(id, { key, last: null }));
  keep(def, key, found);
  forgetMedia(id);
  resume(id);
  for (const kind of LISTED) mediaList(kind, id); // já para a aba Conectores dizer o que mais ele faz
  return found.length;
}

/** Adiciona um serviço no formato da OpenAI. Devolve { id, keyTested }: há serviço que mostra os modelos sem conferir a chave. */
async function add({ name, url, key: text }) {
  const address = checkUrl(url).replace(/\/+$/, '').replace(/\/(chat\/completions|models)$/, '');
  const key = cleanKey(text);
  if (all().some((d) => d.url === address)) throw new Error('esse serviço já está na lista');
  if (all().filter((d) => d.custom).length >= MAX_SERVICES) throw new Error(`já são ${MAX_SERVICES} serviços: remova um antes`);
  if (!key && !isPrivate(address)) throw new Error('cole a chave de acesso');
  const label = String(name || '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40) || new URL(address).host.slice(0, 40);
  const slug = label.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'servico';
  const found = await tryKey({ url: address, driver: chat }, key);
  let id = slug;
  for (let n = 2; all().some((d) => d.id === id); n++) id = `${slug}-${n}`;
  commit(patch(id, { custom: { name: label, url: address }, ...(key ? { key } : {}) }));
  keep(info(id), key, found);
  const keyTested = !key || (await fetchModels(info(id), '').then(() => false, () => true));
  return { id, keyTested };
}

/** Apaga a chave salva no painel; um serviço adicionado sai da lista. O gasto do mês continua contando. */
function disconnect(id) {
  const def = info(id);
  const { [id]: old, ...rest } = state.services;
  if (!def.custom && !(old && old.key)) throw new Error(envKey(def) ? `a chave está no .env (${def.env}): apague lá` : 'esse serviço não está conectado');
  commit({ ...state, services: def.custom ? rest : { ...rest, [id]: { usage: old.usage } } });
  lists.delete(id);
  forgetMedia(id);
  resume(id);
  return def;
}

// ===== Usar =====
const paused = new Map(); // id → até quando os pedidos vão direto para a IA local
const searchPaused = new Map(); // "serviço/modelo" → { until, why }: responde, mas sem a busca na internet
const essentials = new Set(); // "serviço/modelo" que só aceita o pedido sem os campos opcionais
const mediaPaused = new Map(); // "tipo:id" → { until, why }: aquele tipo de mídia vai direto para a GPU
const keyBroken = new Map(); // id → até quando: a chave ou o saldo falharam, e isso vale para tudo o que o serviço faz
const KEY_PAUSE = ['key', 'credits'];

/** A chave mudou: tenta de novo tudo o que estava parado. */
function resume(id) {
  paused.delete(id);
  for (const kind of Object.keys(KINDS)) mediaPaused.delete(`${kind}:${id}`);
  keyBroken.delete(id);
  for (const ref of searchPaused.keys()) if (ref.startsWith(`${id}/`)) searchPaused.delete(ref);
}

/** O serviço que pode responder agora com o modelo escolhido, ou null: desconectado, em pausa ou no limite do mês. */
function ready(ref) {
  const target = parse(ref);
  if (!target || !connected(info(target.service))) return null;
  return overLimit() || (paused.get(target.service) || 0) > Date.now() ? null : target;
}

/** O serviço tem uma busca própria na internet? */
const hasSearch = (def) => Boolean(def.driver.canSearch && def.driver.canSearch(def));

/** A busca na internet do modelo escolhido: { ready, why }, com why = por que não. */
function searchOf({ service, model }) {
  const def = info(service);
  const stopped = searchPaused.get(`${service}/${model}`);
  const why = !hasSearch(def) ? 'este serviço não busca na internet' : !config.ai.cloudSearch ? 'desligada nos ajustes do modelo' : stopped && stopped.until > Date.now() ? stopped.why : null;
  return { ready: !why, why };
}

/** Para o painel: o modelo escolhido e se é ele que está respondendo. `why`: por que não. Sem modelo escolhido, null. */
function status(ref) {
  if (!ref) return null;
  const target = parse(ref);
  if (!target) return { name: '', model: ref, ready: false, why: 'o serviço não está mais conectado' };
  const def = info(target.service);
  const { last } = state.services[def.id] || {};
  const search = searchOf(target);
  const why = !connected(def) ? 'o serviço está sem chave' : overLimit() ? 'o limite de gasto do mês acabou' : (paused.get(def.id) || 0) > Date.now() ? (last && last.error) || 'o serviço falhou' : null;
  return { name: def.name, model: target.model, ready: !why, why, search };
}

/**
 * Faz um pedido. Devolve { text, call, stop, usage, cost, name }:
 * - stop: 'ok' | 'cut' (parou no teto de tokens) | 'refused' (o serviço não quis responder)
 * - call: { name, args } quando a IA escolheu uma das tools ([{ name, description, parameters }])
 * - com search (o máximo de buscas; ver searchOf), o serviço busca na internet: searches (quantas) e sources (os links)
 * Falhou? Lança CloudError com a explicação e, conforme o motivo, deixa o serviço em pausa. Com searchFailed, o
 * problema pode ser só a busca: vale repetir sem ela.
 */
async function ask({ service, model }, { timeoutMs, ...question }) {
  const def = info(service);
  const key = keyOf(def);
  const ref = `${service}/${model}`;
  // a lista velha serve: quem pediu no grupo não espera a busca de uma nova
  const seen = lists.get(service);
  const { models: found } = seen && seen.models.length ? seen : await models(service);
  const known = found.find((m) => m.id === model) || null;
  const signal = AbortSignal.timeout(timeoutMs);
  const maxTokens = known && known.maxOutput ? Math.min(question.maxTokens, known.maxOutput) : question.maxTokens;
  const send = (bare) => def.driver.ask({ url: def.url, key, model, info: known, sendsEffort: def.sendsEffort, ...question, maxTokens, timeoutMs, signal, bare });
  try {
    let answer;
    try {
      answer = await send(essentials.has(ref));
    } catch (err) {
      // cada modelo aceita uns campos e recusa outros: tenta de novo só com o que é obrigatório
      if (err.kind !== 'params' || essentials.has(ref)) throw err;
      answer = await send(true);
      essentials.add(ref);
    }
    const cost = typeof answer.cost === 'number' ? answer.cost : prices.costOf(priceOf(def, known || { id: model }) || prices.UNKNOWN, answer.usage) + (answer.searches || 0) * (prices.SEARCH[service] || 0);
    note(service, cost, null);
    paused.delete(service);
    return { ...answer, cost, name: def.name };
  } catch (err) {
    const why = err instanceof CloudError ? err : cloudError('params', err.message);
    note(service, 0, why.message);
    if (question.search && SEARCH_PAUSE_MS[why.kind]) {
      searchPaused.set(ref, { until: Date.now() + SEARCH_PAUSE_MS[why.kind], why: why.message });
      why.searchFailed = true;
    } else if (PAUSE_MS[why.kind]) paused.set(service, Date.now() + PAUSE_MS[why.kind]);
    if (KEY_PAUSE.includes(why.kind)) keyBroken.set(service, Date.now() + PAUSE_MS[why.kind]);
    throw why;
  }
}

/** Confere um modelo antes de o bot passar a usá-lo: um pedido mínimo, que também mostra se a conta tem crédito. */
async function check(ref) {
  const target = parse(ref);
  if (!target) throw new Error('escolha um modelo da lista');
  if (!connected(info(target.service))) throw new Error(`conecte o ${info(target.service).name} antes, na aba Conectores`);
  await ask(target, { system: 'Responda só com a palavra ok.', question: 'Tudo certo?', effort: 'low', maxTokens: 2000, timeoutMs: 60000 });
}

/** Para o painel. A chave não vai: só se existe e de onde vem. */
function list() {
  return all().map((def) => {
    const s = state.services[def.id] || {};
    return {
      id: def.id,
      name: def.name,
      help: def.help,
      site: def.site,
      keyHelp: def.keyHelp,
      keyOptional: Boolean(def.keyOptional),
      custom: Boolean(def.custom),
      free: Boolean(def.free) && !usageOf(def.id).cost,
      connected: connected(def),
      key: s.key ? 'painel' : envKey(def) ? 'env' : null,
      env: def.env || null,
      usage: usageOf(def.id),
      last: s.last || null,
      search: hasSearch(def),
      mediaOnly: Boolean(def.mediaOnly),
      models: lists.has(def.id) ? lists.get(def.id).models.length : null,
      // quantos modelos de imagem, de música e de vídeo (null: a lista ainda não veio)
      media: Object.fromEntries(LISTED.map((kind) => {
        const seen = mediaLists.get(`${kind}:${def.id}`);
        return [kind, !makes(def, kind) ? 0 : seen ? seen.models.filter((m) => fits(kind, m)).length : null];
      })),
      // o saldo da conta, para quem mostra (o ComfyUI pago); null: ainda não leu
      balance: def.driver.balance && connected(def) ? def.driver.balance(keyOf(def)) : null,
    };
  });
}

// ===== Mídia (imagem e música) =====
const stopped = (map, slot) => { const p = map.get(slot); return p && p.until > Date.now() ? p : null; };

/** Por que o modelo de mídia escolhido não pode trabalhar agora, ou null. */
function mediaWhy(kind, target) {
  const def = info(target.service);
  if (!makes(def, kind)) return `este serviço não ${KINDS[kind].does}`;
  if (!connected(def)) return 'o serviço está sem chave';
  if (overLimit()) return 'o limite de gasto do mês acabou';
  const p = stopped(mediaPaused, `${kind}:${def.id}`);
  if (p) return p.why;
  const { last } = state.services[def.id] || {};
  return (keyBroken.get(def.id) || 0) > Date.now() ? (last && last.error) || 'o serviço falhou' : null;
}

/** O modelo escolhido para o tipo de mídia ("serviço/modelo"), ou '' (o ComfyUI faz). */
const mediaRef = (kind) => config.ai[KINDS[kind].field] || '';

/**
 * O modelo de mídia escolhido, se pode trabalhar agora: { service, model, photo }, ou null (a GPU faz).
 * photo: o modelo aceita uma foto para editar (sem a lista ainda, o bot tenta).
 */
function mediaReady(kind, ref = mediaRef(kind)) {
  const target = parse(ref);
  if (!target || mediaWhy(kind, target)) return null;
  const seen = mediaLists.get(`${sourceOf(kind)}:${target.service}`);
  const known = seen && seen.models.find((m) => m.id === target.model);
  return { ...target, photo: known ? known.photo : true };
}

/** Para o painel, como status(): o modelo de mídia escolhido e se é ele que está trabalhando. */
function mediaStatus(kind, ref = mediaRef(kind)) {
  if (!ref) return null;
  const target = parse(ref);
  if (!target) return { name: '', model: ref, ready: false, why: 'o serviço não está mais conectado' };
  const why = mediaWhy(kind, target);
  return { name: info(target.service).name, model: target.model, ready: !why, why };
}

/**
 * Faz a mídia. request: o que o driver pede (imagem: { prompt, photo, aspect }; música: { prompt, style, lyrics, title, seconds };
 * vídeo: { prompt, photo, aspect, seconds }). Devolve { data, mime, cost, name }. Falhou? Lança CloudError e, conforme o motivo, deixa aquele tipo de mídia do
 * serviço em pausa (a chave e o saldo valem para tudo, o texto também).
 */
async function makeMedia(kind, { service, model }, request) {
  const def = info(service);
  const key = keyOf(def);
  const slot = `${kind}:${service}`;
  try {
    const answer = await def.driver.media[sourceOf(kind)].make({ url: def.url, key, model, ...request, signal: AbortSignal.timeout(KINDS[kind].timeout) });
    const cost = typeof answer.cost === 'number' ? answer.cost : def.free ? 0 : prices.mediaCost(sourceOf(kind), service, model, answer.usage);
    note(service, cost, null, sourceOf(kind));
    mediaPaused.delete(slot);
    return { data: answer.data, mime: answer.mime || null, cost, name: def.name };
  } catch (err) {
    const why = err instanceof CloudError ? err : cloudError('params', err.message);
    note(service, 0, why.message, sourceOf(kind));
    if (PAUSE_MS[why.kind]) mediaPaused.set(slot, { until: Date.now() + PAUSE_MS[why.kind], why: why.message });
    if (KEY_PAUSE.includes(why.kind)) {
      paused.set(service, Date.now() + PAUSE_MS[why.kind]);
      keyBroken.set(service, Date.now() + PAUSE_MS[why.kind]);
    }
    throw why;
  }
}

/** Confere um modelo de mídia antes de o bot passar a usá-lo. Fazer custa: só olha se ele está na lista do serviço. */
async function checkMedia(kind, ref) {
  const target = parse(ref);
  if (!target) throw new Error('escolha um modelo da lista');
  const def = info(target.service);
  if (!connected(def)) throw new Error(`conecte o ${def.name} antes, na aba Conectores`);
  const { models: found, error } = await mediaModels(kind, target.service);
  if (!found.some((m) => m.id === target.model)) {
    throw new Error(error ? `não consegui ler os modelos ${KINDS[kind].what} do ${def.name} (${error})` : `esse modelo ${KINDS[kind].what} não está na lista do serviço`);
  }
}

module.exports = {
  MEDIA_KINDS: KINDS, add, ask, check, checkMedia, connect, connected: (id) => connected(info(id)), disconnect, info, list, makeMedia,
  mediaModels, mediaReady, mediaRef, mediaStatus, models, overLimit, parse, ready, searchOf, spent, spentByKind, status,
};
