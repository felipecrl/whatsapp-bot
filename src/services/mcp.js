'use strict';
/**
 * 🧩 Cliente MCP: fala com serviços que oferecem ferramentas para IAs (https://modelcontextprotocol.io),
 * por HTTP. Só as ferramentas (listar e chamar); o resto do protocolo o bot não usa nem anuncia.
 *
 * O protocolo mudou em 28/07/2026: antes havia uma apresentação (initialize) e uma sessão, agora cada
 * pedido vai completo. O bot tenta o jeito novo e, se o serviço não conhece, usa o antigo.
 *
 * O que o serviço devolve (nomes, descrições, resultados) é texto de fora: aqui ele é limpo e cortado.
 */
const MODERN = '2026-07-28';
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const CLIENT_INFO = { name: 'bot-de-grupo', version: '1.0.0' };
const META = 'io.modelcontextprotocol/';

const TIMEOUT_MS = 20000;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_PAGES = 10;
const MAX_TOOLS = 100;
const MAX_SCHEMA = 3500; // caracteres: uma ferramenta não pode tomar a memória da IA
const MAX_TEXT = 8000; // idem, para o resultado
const CUT_NOTE = '\n[cortado aqui: o serviço trouxe mais resultados do que estes]';
const RETRY_WAITS = [1000, 2000]; // ms antes da 2ª e da 3ª tentativa, quando o serviço falha por dentro

const clean = (s, max) =>
  String(s === undefined || s === null ? '' : s)
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
    .trim()
    .slice(0, max);
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// ===== Endereço =====
const PRIVATE_RE = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|\[::1\])|\.(local|internal|ts\.net)$|^[^.:[]+$/i;

/** O endereço é deste computador ou da rede de casa? */
const isPrivate = (href) => PRIVATE_RE.test(new URL(href).hostname);

/** Confere o endereço de um serviço. A chave viaja nele: fora da rede de casa, só com https. */
function checkUrl(text) {
  let url;
  try {
    url = new URL(String(text || '').trim());
  } catch {
    throw new Error('esse endereço não parece certo: copie inteiro, começando com https://');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && PRIVATE_RE.test(url.hostname))) {
    throw new Error('o endereço precisa começar com https:// (http, só na sua rede)');
  }
  if (url.username || url.password) throw new Error('tire o usuário e a senha do endereço e use o campo da chave');
  url.hash = '';
  return url.href;
}

/** Um cliente por serviço. headers: a chave de acesso. A conexão só acontece no primeiro pedido. */
function open(url, headers = {}) {
  return { url, headers, era: null, version: null, session: null, seq: 0, title: '' };
}

// ===== Pedidos =====
function httpError(client, status, challenge = '') {
  const hasKey = Object.keys(client.headers).length > 0;
  if (status === 401 || status === 403) {
    if (hasKey) return new Error('o serviço não aceitou a chave');
    return new Error(`o serviço pede uma chave de acesso${/resource_metadata/i.test(challenge) ? ' ou login na conta dele (login o bot não faz)' : ''}`);
  }
  if (status === 402) return new Error('o serviço cobra por uso, e o bot não paga');
  if (status === 404 || status === 405) return new Error('não achei um serviço MCP nesse endereço');
  if (status === 429) return new Error('o serviço pediu para esperar (muitos pedidos em pouco tempo)');
  if (status >= 500) return new Error(`o serviço está com problema (HTTP ${status})`);
  return new Error(`resposta que não é de um serviço MCP (HTTP ${status})`);
}

async function send(client, message, headers, signal) {
  for (let hop = 0; ; hop++) {
    const res = await fetch(client.url, {
      method: 'POST',
      redirect: 'manual', // seguir sozinho levaria a chave para outro site
      headers: { ...client.headers, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
      body: JSON.stringify(message),
      signal,
    });
    if (res.status < 300 || res.status > 399) return res;
    await res.body?.cancel().catch(() => {});
    const to = new URL(res.headers.get('location') || '', client.url);
    if (hop || to.origin !== new URL(client.url).origin) throw new Error(`o endereço leva para outro lugar (${to.host}): use o endereço final`);
    client.url = to.href;
  }
}

/** A resposta com o id pedido. Pode vir como JSON ou como eventos (SSE), com avisos no meio. */
async function readReply(res, id) {
  const events = /text\/event-stream/i.test(res.headers.get('content-type') || '');
  const pick = (text) => {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return null;
    }
    const mine = (m) => isObject(m) && (m.result !== undefined || m.error) && (m.id === id || m.id === undefined || m.id === null);
    return (Array.isArray(data) ? data : [data]).find(mine) || null;
  };
  const fromEvent = (event) => pick(event.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n'));
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for await (const chunk of res.body || []) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error('a resposta do serviço é grande demais');
    text += decoder.decode(chunk, { stream: true });
    for (let end; events && (end = /\r?\n\r?\n/.exec(text)); ) {
      const found = fromEvent(text.slice(0, end.index));
      if (found) return found; // sair daqui fecha a conexão
      text = text.slice(end.index + end[0].length);
    }
  }
  return events ? fromEvent(text) : pick(text);
}

/** Um pedido e a resposta dele, sem julgar: { status, reply, session, challenge }. */
async function exchange(client, method, params, { modern, headers = {}, notification = false } = {}) {
  const id = notification ? undefined : ++client.seq;
  const message = { jsonrpc: '2.0', ...(notification ? {} : { id }), method, params: { ...params } };
  const extra = { ...headers };
  if (modern) {
    message.params._meta = { [`${META}protocolVersion`]: MODERN, [`${META}clientInfo`]: CLIENT_INFO, [`${META}clientCapabilities`]: {} };
    extra['MCP-Protocol-Version'] = MODERN;
    extra['Mcp-Method'] = method;
  } else {
    if (client.version) extra['MCP-Protocol-Version'] = client.version;
    if (client.session) extra['Mcp-Session-Id'] = client.session;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await send(client, message, extra, controller.signal);
    const reply = notification ? (await res.body?.cancel().catch(() => {}), null) : await readReply(res, id);
    return { status: res.status, reply, session: res.headers.get('mcp-session-id'), challenge: res.headers.get('www-authenticate') || '' };
  } catch (err) {
    if (controller.signal.aborted) throw new Error(`o serviço não respondeu em ${TIMEOUT_MS / 1000} s`);
    if (err.name === 'TypeError' && /fetch failed|terminated/i.test(err.message)) {
      const code = (err.cause && err.cause.code) || '';
      throw new Error(code === 'ENOTFOUND' ? 'esse endereço não existe' : `sem conexão com o serviço${code ? ` (${code})` : ''}`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** Descobre se o serviço fala o protocolo novo ou o antigo e, no antigo, abre a sessão. */
async function connect(client) {
  if (client.era) return;
  const first = await exchange(client, 'server/discover', {}, { modern: true });
  if ([401, 402, 403, 429].includes(first.status)) throw httpError(client, first.status, first.challenge);
  const found = first.reply && first.reply.result;
  if (isObject(found)) {
    client.era = 'modern';
    client.title = clean(((found._meta || {})[`${META}serverInfo`] || {}).title || ((found._meta || {})[`${META}serverInfo`] || {}).name, 60);
    return;
  }
  client.version = null;
  client.session = null;
  const hello = await exchange(client, 'initialize', { protocolVersion: LEGACY[0], capabilities: {}, clientInfo: CLIENT_INFO });
  const result = hello.reply && hello.reply.result;
  if (!isObject(result)) {
    if (hello.status >= 400) throw httpError(client, hello.status, hello.challenge);
    throw new Error('não achei um serviço MCP nesse endereço');
  }
  if (!LEGACY.includes(result.protocolVersion)) throw new Error('o serviço usa uma versão do MCP que o bot não conhece');
  client.era = 'legacy';
  client.version = result.protocolVersion;
  client.session = hello.session;
  client.title = clean((result.serverInfo || {}).title || (result.serverInfo || {}).name, 60);
  await exchange(client, 'notifications/initialized', {}, { notification: true });
}

async function request(client, method, params, headers) {
  await connect(client);
  const ask = () => exchange(client, method, params, { modern: client.era === 'modern', headers: client.era === 'modern' ? headers : {} });
  let answer = await ask();
  const said = (answer.reply && answer.reply.error && String(answer.reply.error.message)) || '';
  if (client.session && (answer.status === 404 || (answer.status === 400 && /session/i.test(said)))) {
    client.era = null; // a sessão venceu: abre outra e repete
    await connect(client);
    answer = await ask();
  }
  const { reply, status, challenge } = answer;
  if (reply && reply.error) throw new Error(`o serviço recusou o pedido: ${clean(reply.error.message, 200) || `erro ${reply.error.code}`}`);
  if (!reply || !isObject(reply.result)) throw httpError(client, status, challenge);
  if (reply.result.resultType && reply.result.resultType !== 'complete') throw new Error('o serviço pediu mais informações no meio da consulta, e o bot não sabe responder a isso');
  return reply.result;
}

// ===== Ferramentas =====
/** O formulário da ferramenta só com o que ajuda a IA a preencher, sem referências nem enfeites. */
function slimSchema(schema, root = schema, depth = 0) {
  if (!isObject(schema) || depth > 8) return {};
  if (typeof schema.$ref === 'string') {
    const target = schema.$ref.startsWith('#/') ? schema.$ref.slice(2).split('/').reduce((o, k) => (isObject(o) && Object.hasOwn(o, k) ? o[k] : undefined), root) : null;
    return slimSchema(target, root, depth + 1);
  }
  const out = {};
  if (typeof schema.type === 'string' || Array.isArray(schema.type)) out.type = schema.type;
  if (schema.description) out.description = clean(schema.description, 300);
  if (Array.isArray(schema.enum)) out.enum = schema.enum.slice(0, 60);
  if (schema.const !== undefined) out.enum = [schema.const];
  if (isObject(schema.properties)) {
    out.properties = Object.fromEntries(Object.entries(schema.properties).map(([k, v]) => [k, slimSchema(v, root, depth + 1)]));
    if (Array.isArray(schema.required)) out.required = schema.required.filter((k) => Object.hasOwn(out.properties, k));
  }
  if (schema.items) out.items = slimSchema(schema.items, root, depth + 1);
  for (const k of ['anyOf', 'oneOf']) {
    if (!Array.isArray(schema[k])) continue;
    const options = schema[k].filter((s) => !isObject(s) || s.type !== 'null').slice(0, 8).map((s) => slimSchema(s, root, depth + 1)); // "ou nada" é só não preencher
    if (options.length === 1) return { ...options[0], ...out };
    out.anyOf = options;
  }
  return out;
}

/** O formulário no tamanho que cabe: grande demais, saem os campos opcionais do fim. null = nem assim. */
function fitSchema(inputSchema) {
  const schema = { ...slimSchema(inputSchema), type: 'object' };
  const props = Object.entries(schema.properties || {});
  const required = new Set(schema.required || []);
  const size = () => JSON.stringify({ ...schema, properties: Object.fromEntries(props) }).length;
  for (let i = props.length - 1; i >= 0 && size() > MAX_SCHEMA; i--) if (!required.has(props[i][0])) props.splice(i, 1);
  return size() > MAX_SCHEMA ? null : { ...schema, properties: Object.fromEntries(props) };
}

/** Campos que o protocolo novo manda repetir no cabeçalho (x-mcp-header), ou null se a marcação é inválida. */
function headerParams(schema) {
  const found = [];
  const walk = (node, at) => {
    for (const [key, prop] of Object.entries((isObject(node) && isObject(node.properties) && node.properties) || {})) {
      if (!isObject(prop)) continue;
      if (prop['x-mcp-header'] !== undefined) found.push({ path: [...at, key], name: prop['x-mcp-header'], type: prop.type });
      walk(prop, [...at, key]);
    }
  };
  walk(schema, []);
  const marks = (JSON.stringify(schema || {}).match(/"x-mcp-header":/g) || []).length;
  const names = new Set(found.map((f) => String(f.name).toLowerCase()));
  const valid = found.every((f) => /^[!#$%&'*+.^_`|~0-9a-z-]+$/i.test(f.name) && ['string', 'integer', 'boolean'].includes(f.type));
  return valid && marks === found.length && names.size === found.length ? found.map(({ path, name }) => ({ path, name })) : null;
}

const headerValue = (value) => {
  const text = String(value);
  return /^[\x21-\x7e]([\x20-\x7e]*[\x21-\x7e])?$/.test(text) && !/^=\?base64\?.*\?=$/.test(text) ? text : `=?base64?${Buffer.from(text).toString('base64')}?=`;
};

/**
 * O que a ferramenta faz com os dados, segundo o próprio serviço: 'le' (só consulta), 'altera' (cria,
 * muda, apaga ou envia) ou 'nao-diz'. É uma declaração dele, não uma garantia.
 */
function kindOf({ annotations }) {
  if (!isObject(annotations)) return 'nao-diz';
  if (annotations.readOnlyHint === true) return 'le';
  return annotations.readOnlyHint === false || annotations.destructiveHint === true ? 'altera' : 'nao-diz';
}

/** { title, tools: [{ name, title, text, kind, schema, headers }] }: o nome do serviço e o que ele oferece. */
async function listTools(client) {
  const tools = [];
  let cursor;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await request(client, 'tools/list', cursor ? { cursor } : {});
    for (const tool of Array.isArray(result.tools) ? result.tools : []) {
      if (!isObject(tool) || typeof tool.name !== 'string' || !tool.name || tool.name.length > 128) continue;
      if (tools.length >= MAX_TOOLS || tools.some((t) => t.name === tool.name)) continue;
      const headers = client.era === 'modern' ? headerParams(tool.inputSchema) : [];
      const schema = fitSchema(tool.inputSchema);
      if (!headers || !schema) {
        console.warn(`⚠️  MCP: ferramenta "${clean(tool.name, 60)}" ignorada (${headers ? 'formulário grande demais' : 'definição inválida'})`);
        continue;
      }
      const title = clean(tool.title || (tool.annotations || {}).title || tool.name.replace(/[_-]+/g, ' '), 80);
      tools.push({ name: tool.name, title, text: clean(tool.description, 600), kind: kindOf(tool), schema, headers });
    }
    cursor = result.nextCursor;
    if (!cursor) break;
  }
  return { title: client.title, tools };
}

const parseJson = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** Enxuga dados grandes: sem links, sem campo vazio e sem texto comprido, para caber mais resultado no mesmo espaço. */
function slimData(node) {
  if (typeof node === 'string') {
    const inner = /^\s*[[{]/.test(node) ? parseJson(node) : undefined; // tem serviço que manda JSON dentro de um texto
    if (inner !== undefined) return slimData(inner);
    return /^https?:\/\//.test(node) ? undefined : node.slice(0, 300);
  }
  if (Array.isArray(node)) return node.map(slimData).filter((v) => v !== undefined);
  if (!isObject(node)) return node === null || node === false ? undefined : node;
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, slimData(v)]).filter(([, v]) => v !== undefined && v !== '' && !(isObject(v) && !Object.keys(v).length)));
}

/** As partes da resposta no tamanho que a IA lê. O que não couber fica de fora, e ela é avisada. */
function fitText(parts) {
  const text = parts.join('\n');
  if (text.length <= MAX_TEXT) return text;
  const slim = parts
    .map((part) => {
      const start = part.search(/^\s*[[{]/m); // o JSON pode vir depois de uma frase
      const data = start < 0 ? undefined : parseJson(part.slice(start));
      return data === undefined ? part : JSON.stringify(slimData(data));
    })
    .join('\n');
  return slim.length <= MAX_TEXT ? slim : slim.slice(0, MAX_TEXT - CUT_NOTE.length) + CUT_NOTE;
}

function toText(result) {
  const parts = (Array.isArray(result.content) ? result.content : []).map((c) => {
    if (!isObject(c)) return '';
    if (c.type === 'text') return c.text;
    if (c.type === 'resource' && c.resource) return c.resource.text;
    if (c.type === 'resource_link') return [c.title || c.name, c.uri].filter(Boolean).join(': ');
    return '';
  });
  const texts = parts.filter((t) => typeof t === 'string' && t);
  if (!texts.length && result.structuredContent !== undefined) texts.push(JSON.stringify(result.structuredContent));
  return clean(fitText(texts), MAX_TEXT);
}

/** Falha que o serviço conta só dentro da resposta, em JSON ({ "error": "Something went wrong." }), sem marcar como erro. */
function innerError(result) {
  let data = result.structuredContent;
  if (!isObject(data)) {
    const first = (Array.isArray(result.content) ? result.content : []).find((c) => isObject(c) && c.type === 'text' && /^\s*\{/.test(c.text));
    try {
      data = first && JSON.parse(first.text);
    } catch {
      return '';
    }
  }
  if (!isObject(data) || !data.error || data.error === true) return '';
  return clean(typeof data.error === 'string' ? data.error : data.error.message || JSON.stringify(data.error), 300);
}

/** Chama uma ferramenta. Devolve { text, failed }: failed é o serviço dizendo que não deu (ex.: cidade errada). */
async function callTool(client, tool, args) {
  const headers = { 'Mcp-Name': headerValue(tool.name) };
  for (const { path, name } of tool.headers || []) {
    const value = path.reduce((o, k) => (isObject(o) && Object.hasOwn(o, k) ? o[k] : undefined), args);
    if (value !== undefined && value !== null) headers[`Mcp-Param-${name}`] = headerValue(value);
  }
  // tem serviço que falha à toa e acerta na vez seguinte. Só repete o que é consulta: o resto poderia valer duas vezes
  const waits = tool.kind === 'le' ? [...RETRY_WAITS] : [];
  for (;;) {
    const result = await request(client, 'tools/call', { name: tool.name, arguments: args }, headers);
    const error = innerError(result);
    if (!error) return { text: toText(result), failed: result.isError === true };
    if (!waits.length) return { text: error, failed: true };
    await new Promise((resolve) => setTimeout(resolve, waits.shift()));
  }
}

module.exports = { callTool, checkUrl, isPrivate, listTools, open, __test: { fitSchema, fitText, headerParams, headerValue, innerError, kindOf, slimSchema } };
