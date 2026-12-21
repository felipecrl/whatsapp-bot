'use strict';
/**
 * 🔌 Conectores: serviços da internet que o bot consulta para responder melhor.
 *
 * Cada serviço registra o seu com define() (ex.: services/firecrawl.js): o nome, o que sai do bot
 * para ele e as ações (funções) que sabe fazer. Quem usa chama call(id, ação, dados, conversa).
 * Aqui ficam o liga/desliga, a chave, os grupos em que vale, o consumo do mês e o último erro, em
 * data/conectores.json. Tudo começa desligado: nada sai do bot sem alguém ligar no painel.
 *
 * Os serviços MCP são conectores adicionados no painel, pelo endereço (addService). Eles dizem que
 * ferramentas têm, o admin marca quais o bot pode usar, e a IA escolhe entre as marcadas. Ferramenta
 * que o serviço declara que altera coisas não pode ser marcada: quem chama é qualquer um do grupo.
 *
 * A chave vem do painel ou do .env e só sai daqui para o próprio serviço: list() nunca a devolve, nem o
 * endereço completo de um serviço MCP (alguns trazem a chave dentro dele).
 */
const fs = require('fs');
const path = require('path');
const mcp = require('../services/mcp');

const FILE = path.join(__dirname, '..', '..', 'data', 'conectores.json');
const MAX_KEY = 1000;
const MAX_SERVICES = 50;
const MAX_USE = 30; // ferramentas ligadas ao mesmo tempo, somando os serviços: com mais, a IA demora e erra a escolha
const FIRST_USE = 10; // quantas já vêm marcadas ao adicionar (só as que o serviço diz que são de consulta)

const DEFS = new Map(); // id → definição
let state = load(); // id → { on, key, groups, usage, last }

function load() {
  try {
    const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return saved && typeof saved.connectors === 'object' && saved.connectors ? saved.connectors : {};
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn(`⚠️  Conectores: não consegui ler ${FILE} (${err.message}); todos começam desligados`);
    return {};
  }
}

function save() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ updatedAt: new Date().toISOString(), connectors: state }, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}

/**
 * Registra um serviço:
 * - name, site: como aparece no painel | help: o que ele faz | usedBy: quais comandos usam
 * - sends: o que sai do bot para ele (o painel mostra antes de ligar)
 * - env: opção do .env com a chave | keyOptional: funciona sem chave? | keyHelp: onde conseguir
 * - unit, monthlyFree: como o serviço cobra (ex.: 'créditos', 1000 grátis por mês)
 * - actions: { nome: async (dados, { key }) => ({ data, cost }) }
 */
function define(id, def) {
  DEFS.set(id, { id, usedBy: [], keyOptional: false, unit: null, monthlyFree: null, mcp: false, ...def });
}

function info(id) {
  const def = DEFS.get(id);
  if (!def) throw new Error(`conector desconhecido: ${id}`);
  return def;
}

const month = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
const envKey = (def) => (def.env ? String(process.env[def.env] || '').trim() : '');
const keyOf = (def) => (state[def.id] || {}).key || envKey(def);
const usageOf = (id) => {
  const u = (state[id] || {}).usage;
  return u && u.month === month() ? u : { month: month(), calls: 0, cost: 0 };
};

/**
 * Ligado e pronto para esta conversa? Sem lista de grupos, vale em todo lugar em que o bot responde.
 * chatJid null é o próprio painel (testes): lá a lista de grupos não conta.
 */
function available(id, chatJid = null) {
  const def = info(id);
  const s = state[id];
  if (!s || !s.on || (!def.keyOptional && !keyOf(def))) return false;
  return chatJid === null || !Array.isArray(s.groups) || s.groups.includes(String(chatJid).toLowerCase());
}

/** Anota o resultado de uma chamada. Não conseguir salvar não pode derrubar a resposta. */
function note(id, cost, error) {
  if (!DEFS.has(id)) return; // removido no painel no meio da chamada
  const usage = usageOf(id);
  state[id] = {
    ...state[id],
    usage: { month: usage.month, calls: usage.calls + 1, cost: usage.cost + (cost || 0) },
    last: { at: Date.now(), error: error || null },
  };
  try {
    save();
  } catch (err) {
    console.warn(`⚠️  Conectores: não consegui salvar ${FILE} (${err.message})`);
  }
}

/** Chama uma ação do serviço. Falhou? Lança Error com a explicação, e o painel mostra a última. */
async function call(id, action, args) {
  const def = info(id);
  if (!Object.hasOwn(def.actions, action)) throw new Error(`${def.name} não tem a ação "${action}"`);
  try {
    const { data, cost } = await def.actions[action](args, { key: keyOf(def) });
    note(id, cost);
    return data;
  } catch (err) {
    note(id, 0, err.message);
    throw err;
  }
}

/** Muda um conector. changes = { on, key: 'texto' | null (apaga a do painel), groups: [ids] | null (todos) }. */
function update(id, changes) {
  const def = info(id);
  const next = { ...state[id] };
  const done = [];
  if (changes.key !== undefined) {
    const key = changes.key === null ? '' : String(changes.key).trim().replace(/^bearer\s+/i, '');
    if (key.length > MAX_KEY || /[^\x21-\x7e]/.test(key)) throw new Error('essa chave não parece certa: copie de novo, sem espaços');
    if (key) next.key = key;
    else delete next.key;
    next.last = null; // o erro da chave antiga não vale mais
    done.push(key ? 'chave salva' : 'chave do painel apagada');
  }
  if (changes.groups !== undefined) {
    if (changes.groups !== null && !(Array.isArray(changes.groups) && changes.groups.length)) throw new Error('marque pelo menos um grupo');
    if (changes.groups) next.groups = [...new Set(changes.groups.map((g) => String(g).toLowerCase()))];
    else delete next.groups;
    done.push(next.groups ? `vale em ${next.groups.length} grupo(s)` : 'vale em todos os grupos');
  }
  if (changes.tools !== undefined) {
    if (!def.mcp) throw new Error(`o ${def.name} não tem ferramentas para escolher`);
    const allowed = new Set(next.mcp.tools.filter((t) => t.kind !== 'altera').map((t) => t.name));
    if (!Array.isArray(changes.tools) || !changes.tools.every((name) => allowed.has(name))) throw new Error('tem uma ferramenta que não pode ser usada');
    next.mcp = { ...next.mcp, use: [...new Set(changes.tools)] };
    done.push(`${next.mcp.use.length} ferramenta(s)`);
  }
  if (changes.on !== undefined) {
    next.on = changes.on === true;
    done.push(next.on ? 'ligado' : 'desligado');
  }
  if (next.on && def.mcp) {
    if (!next.mcp.use.length) throw new Error('marque pelo menos uma ferramenta antes de ligar');
    const others = [...DEFS.values()].filter((d) => d.mcp && d.id !== id && state[d.id].on);
    const total = others.reduce((n, d) => n + state[d.id].mcp.use.length, next.mcp.use.length);
    if (total > MAX_USE) throw new Error(`seriam ${total} ferramentas ligadas, e o máximo é ${MAX_USE} somando os serviços: com mais, a IA se perde na escolha`);
  }
  if (next.on && !def.keyOptional && !next.key && !envKey(def)) throw new Error(`o ${def.name} precisa da chave para ligar`);
  const before = state;
  state = { ...state, [id]: next };
  try {
    save();
  } catch (err) {
    state = before;
    throw new Error(`não consegui salvar ${FILE} (${err.message})`);
  }
  if (def.mcp) defineService(id);
  return done;
}

// ===== Serviços MCP =====
const clients = new Map(); // id → { sig, client }: a conexão aberta, enquanto o endereço e a chave forem os mesmos
const SENDS = 'O que a IA tira da pergunta para preencher a consulta (cidade, time, termos de busca), sem o nome de quem perguntou, sem o grupo e sem menções ou telefones.';

function openClient({ url, header }, key) {
  return mcp.open(url, !key ? {} : header ? { [header]: key } : { Authorization: `Bearer ${key}` });
}

function clientOf(id, key) {
  const { url, header } = state[id].mcp;
  const sig = JSON.stringify([url, header, key]);
  if (!clients.has(id) || clients.get(id).sig !== sig) clients.set(id, { sig, client: openClient({ url, header }, key) });
  return clients.get(id).client;
}

/** Registra (ou atualiza) um serviço MCP salvo: as ações dele são as ferramentas marcadas. */
function defineService(id) {
  const { name, url, tools: all, use } = state[id].mcp;
  const { host, origin } = new URL(url);
  const run = (tool) => async (args, { key }) => ({ data: await mcp.callTool(clientOf(id, key), tool, args), cost: 0 });
  define(id, {
    name,
    site: origin,
    help: `Serviço MCP em ${host}.`,
    sends: SENDS,
    usedBy: ['pesquisa'],
    keyOptional: true,
    keyHelp: 'Só se o serviço pedir uma. Ela é criada no site dele.',
    mcp: true,
    actions: Object.fromEntries(all.filter((t) => use.includes(t.name)).map((t) => [t.name, run(t)])),
  });
}

function saveService(id, next) {
  const before = state;
  state = { ...state, [id]: next };
  try {
    save();
  } catch (err) {
    state = before;
    throw new Error(`não consegui salvar ${FILE} (${err.message})`);
  }
  defineService(id);
}

const checkName = (name) => String(name || '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);

/** Conecta num serviço MCP, vê as ferramentas e o guarda, desligado. header: o cabeçalho da chave, se não for o Authorization. */
async function addService({ name, url, key, header }) {
  const address = mcp.checkUrl(url);
  const secret = String(key || '').trim().replace(/^bearer\s+/i, '');
  if (secret.length > MAX_KEY || /[^\x21-\x7e]/.test(secret)) throw new Error('essa chave não parece certa: copie de novo, sem espaços');
  const where = String(header || '').trim();
  if (where && !/^[A-Za-z0-9-]{1,60}$/.test(where)) throw new Error('o nome do cabeçalho só tem letras, números e hífen (ex.: X-API-Key)');
  const services = () => [...DEFS.values()].filter((d) => d.mcp);
  if (services().length >= MAX_SERVICES) throw new Error(`já são ${MAX_SERVICES} serviços: remova um antes`);
  if (services().some((d) => state[d.id].mcp.url === address)) throw new Error('esse serviço já está na lista');

  const found = await mcp.listTools(openClient({ url: address, header: where || null }, secret));
  if (!found.tools.length) throw new Error('o serviço respondeu, mas não oferece nenhuma ferramenta que o bot possa usar');
  const label = checkName(name) || checkName(found.title) || new URL(address).host.slice(0, 40);
  const slug = `mcp-${label.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'servico'}`;
  let id = slug;
  for (let n = 2; DEFS.has(id) || state[id]; n++) id = `${slug}-${n}`;
  const use = found.tools.filter((t) => t.kind === 'le').slice(0, FIRST_USE).map((t) => t.name);
  saveService(id, { on: false, ...(secret ? { key: secret } : {}), mcp: { name: label, url: address, header: where || null, tools: found.tools, use } });
  return id;
}

function serviceInfo(id) {
  const def = info(id);
  if (!def.mcp) throw new Error(`o ${def.name} não é um serviço adicionado`);
  return def;
}

/** Busca de novo a lista de ferramentas. Só continua marcada a que ainda existe e ainda é só de consulta. */
async function refreshService(id) {
  const def = serviceInfo(id);
  const { tools: fresh } = await mcp.listTools(openClient(state[id].mcp, keyOf(def)));
  const now = state[id];
  if (!now) throw new Error('esse serviço foi removido');
  const same = (t) => t.kind !== 'altera' && now.mcp.use.includes(t.name);
  const use = fresh.filter(same).map((t) => t.name);
  saveService(id, { ...now, on: now.on && use.length > 0, last: null, mcp: { ...now.mcp, tools: fresh, use } });
}

function removeService(id) {
  const { name } = serviceInfo(id);
  const { [id]: gone, ...rest } = state;
  const before = state;
  state = rest;
  try {
    save();
  } catch (err) {
    state = before;
    throw new Error(`não consegui salvar ${FILE} (${err.message})`);
  }
  DEFS.delete(id);
  clients.delete(id);
  return name;
}

/** As ferramentas que a IA pode escolher nesta conversa (only: só as de um serviço, mesmo desligado, para o teste). */
function tools(chatJid = null, only = null) {
  return [...DEFS.values()]
    .filter((def) => def.mcp && (only ? def.id === only : available(def.id, chatJid)))
    .flatMap((def) => state[def.id].mcp.tools.filter((t) => Object.hasOwn(def.actions, t.name)).map((tool) => ({ id: def.id, service: def.name, tool })));
}

for (const [id, saved] of Object.entries(state)) {
  if (!saved || !saved.mcp) continue;
  try {
    defineService(id);
  } catch (err) {
    console.warn(`⚠️  Conectores: o serviço "${id}" está estragado em ${FILE} e foi ignorado (${err.message})`);
    delete state[id];
  }
}

/** Para o painel. A chave não vai: só se existe e de onde vem. Os do próprio bot vêm antes dos adicionados. */
function list() {
  return [...DEFS.values()].sort((a, b) => a.mcp - b.mcp).map((def) => {
    const s = state[def.id] || {};
    return {
      id: def.id,
      name: def.name,
      site: def.site,
      help: def.help,
      sends: def.sends,
      usedBy: def.usedBy,
      keyHelp: def.keyHelp,
      keyOptional: def.keyOptional,
      env: def.env || null,
      key: s.key ? 'painel' : envKey(def) ? 'env' : null,
      on: !!s.on,
      groups: Array.isArray(s.groups) ? s.groups : null,
      usage: usageOf(def.id),
      unit: def.unit,
      monthlyFree: def.monthlyFree,
      last: s.last || null,
      mcp: def.mcp ? { tools: s.mcp.tools.map(({ name, title, text, kind }) => ({ name, title, text: text.slice(0, 240), kind })), use: s.mcp.use } : null,
    };
  });
}

module.exports = { MAX_USE, addService, available, call, define, info, list, refreshService, removeService, tools, update };
