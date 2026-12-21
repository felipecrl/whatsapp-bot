'use strict';
/**
 * 📊 Atividade do bot, para o painel: cada comando vira um registro (quem pediu, onde, quanto
 * esperou na fila da GPU, quanto levou, em que etapa está e as linhas de log dele).
 *
 * O AsyncLocalStorage leva o registro junto com o pedido por todos os awaits: o askAI, o ComfyUI
 * e o console.log anotam no pedido certo sem receber nada por parâmetro, mesmo com vários
 * pedidos ao mesmo tempo. Os últimos registros ficam em data/painel-historico.json.
 */
const fs = require('fs');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');
const stats = require('./stats');

const FILE = path.join(__dirname, '..', '..', 'data', 'painel-historico.json');
const MAX_KEEP = 300; // registros guardados (memória e arquivo)
const MAX_LOG_LINES = 25; // linhas de log por registro
const MAX_LOG_CHARS = 300;
const TIMEZONE = 'America/Sao_Paulo';

const als = new AsyncLocalStorage();
let seq = 0;
let records = []; // mais antigo → mais novo

// ===== Persistência =====
function load() {
  try {
    const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (!Array.isArray(saved.records)) return;
    records = saved.records.slice(-MAX_KEEP).map((r) =>
      // o bot caiu/reiniciou com o pedido no meio
      r.state === 'running' ? { ...r, state: 'interrupted', endedAt: r.endedAt || saved.savedAt || Date.now() } : r
    );
    seq = Math.max(0, ...records.map((r) => r.id || 0));
  } catch {
    /* primeiro uso ou arquivo corrompido: começa vazio */
  }
}
load();
stats.backfill(records); // primeiro uso das estatísticas: começa com o que o histórico já tem

let saveTimer = null;
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.mkdirSync(path.dirname(FILE), { recursive: true });
      const tmp = `${FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ savedAt: Date.now(), records }), { mode: 0o600 });
      fs.renameSync(tmp, FILE);
    } catch {
      /* best-effort: o painel continua com o que está na memória */
    }
  }, 2000);
  if (saveTimer.unref) saveTimer.unref();
}

// ===== Registros =====
function create({ command, args = '', user = '', chat = '', system = false }) {
  const rec = {
    id: ++seq,
    command: String(command || '?').slice(0, 40),
    args: String(args || '').replace(/\s+/g, ' ').slice(0, 120),
    user: String(user || '').slice(0, 60),
    chat: String(chat || '').slice(0, 80),
    system: !!system,
    createdAt: Date.now(),
    endedAt: null,
    state: 'running', // running | ok | failed | refused | interrupted
    outcome: null, // { state, note } decidido no meio do caminho (recusa, falha)
    note: '',
    stage: null,
    stageAt: null,
    gpu: null, // { queuedAt, startedAt, endedAt }
    ai: null, // última chamada de IA: { model, tokens, tps, sec }
    media: null, // a imagem feita na internet: { kind, model, service, sec, cost }
    lastError: '', // última linha de erro do log (vira o motivo se o pedido falhar)
    logs: [],
  };
  records.push(rec);
  if (records.length > MAX_KEEP) records.splice(0, records.length - MAX_KEEP);
  return rec;
}

function finish(rec, error = null) {
  if (!rec || rec.state !== 'running') return;
  rec.endedAt = Date.now();
  rec.stage = null;
  if (error) {
    rec.state = 'failed';
    rec.note = String(error.message || error).slice(0, 200);
  } else if (rec.outcome) {
    rec.state = rec.outcome.state;
    rec.note = rec.outcome.note || rec.lastError || '';
  } else {
    rec.state = 'ok';
  }
  scheduleSave();
  stats.note(rec);
}

/** Registro do pedido em andamento neste fluxo (ou null fora de um pedido). */
function current() {
  const store = als.getStore();
  return store ? store.record : null;
}

/** O mesmo, só se ele ainda não terminou (um timer de jogo pode rodar depois do comando). */
function running() {
  const rec = current();
  return rec && rec.state === 'running' ? rec : null;
}

/** Roda um comando dentro de um registro novo; termina o registro quando ele acaba. */
async function track(info, fn) {
  const rec = create(info);
  try {
    const result = await als.run({ record: rec }, fn);
    finish(rec);
    return result;
  } catch (err) {
    finish(rec, err);
    throw err;
  }
}

/** Etapa atual do pedido (ex.: "IA de texto", "ComfyUI: gerando"). */
function stage(text) {
  const rec = running();
  if (!rec) return;
  rec.stage = String(text).slice(0, 120);
  rec.stageAt = Date.now();
}

/** O pedido foi recusado (sem cota, comando bloqueado...): não é falha do bot. */
function refuse(note) {
  const rec = running();
  if (rec) rec.outcome = { state: 'refused', note: String(note).slice(0, 200) };
}

/** O pedido falhou, mesmo que o handler termine normalmente (ele já avisou o grupo). */
function fail(note) {
  const rec = running();
  if (rec && (!rec.outcome || (rec.outcome.state !== 'refused' && rec.outcome.state !== 'interrupted'))) {
    rec.outcome = { state: 'failed', note: String(note || '').slice(0, 200) };
  }
}

/** O painel cancelou ou interrompeu o pedido: aparece como "interrompido", com o motivo. */
function interrupt(rec, note) {
  if (rec && rec.state === 'running') rec.outcome = { state: 'interrupted', note: String(note).slice(0, 200) };
}

/** Anota a última chamada de IA do pedido (modelo, tokens, velocidade). O custo é a soma de todas. */
function aiCall(info) {
  const rec = running();
  const sum = (key) => ((rec.ai && rec.ai[key]) || 0) + (info[key] || 0); // um pedido pode ter várias respostas
  if (rec) rec.ai = { ...info, cost: sum('cost'), searches: sum('searches') };
}

/** Anota a imagem feita por um serviço da internet: { kind, model, service, sec, cost }. */
function mediaCall(info) {
  const rec = running();
  if (rec) rec.media = info;
}

/** Linha de log escrita dentro de um pedido (o index.js chama a cada console.*). */
function attachLog(level, text) {
  const rec = current();
  if (!rec) return;
  rec.logs.push({ t: Date.now(), level, text: String(text).slice(0, MAX_LOG_CHARS) });
  if (rec.logs.length > MAX_LOG_LINES) rec.logs.splice(0, rec.logs.length - MAX_LOG_LINES);
  if (level === 'error') rec.lastError = String(text).replace(/^[^\p{L}\d]+/u, '').slice(0, 200);
}

// ===== Fila da GPU (core/queue.js) =====
/** Pedido entrou na fila da GPU. Sem pedido em andamento (ex.: recarregar a IA), cria um registro do sistema. */
function gpuQueued(meta) {
  let rec = current();
  let own = false;
  if (!rec || (meta && meta.system)) {
    rec = create({ command: (meta && meta.label) || 'tarefa interna', system: true });
    own = true;
  }
  rec.gpu = { queuedAt: Date.now(), startedAt: null, endedAt: null };
  return { rec, own };
}

function runInRecord(rec, fn) {
  return als.run({ record: rec }, fn);
}

function gpuStarted({ rec }) {
  if (rec.gpu) rec.gpu.startedAt = Date.now();
}

/** Como a tarefa de um pedido terminou. Os comandos devolvem null quando falham (já avisaram o grupo). */
function noteResult(rec, { result, error }) {
  if (!rec || rec.outcome) return;
  if (error) rec.outcome = { state: 'failed', note: String(error.message || error).slice(0, 200) };
  else if (result === null) rec.outcome = { state: 'failed', note: '' }; // o motivo sai do último erro no log (finish)
}

/** A tarefa da GPU acabou. */
function gpuEnded({ rec, own }, { result, error }) {
  if (rec.gpu) rec.gpu.endedAt = Date.now();
  if (rec.stage) rec.stage = null;
  noteResult(rec, { result, error });
  if (own) finish(rec);
  else scheduleSave();
}

// ===== Consultas do painel =====
function summary(rec) {
  const { logs, outcome, ...rest } = rec;
  return { ...rest, logCount: logs.length };
}

/** Fila da GPU agora: o que está rodando e quem espera (na ordem). */
function queueSnapshot() {
  const inGpu = records.filter((r) => r.state === 'running' && r.gpu && !r.gpu.endedAt);
  const running = inGpu.filter((r) => r.gpu.startedAt).map(summary);
  const waiting = inGpu
    .filter((r) => !r.gpu.startedAt)
    .sort((a, b) => a.gpu.queuedAt - b.gpu.queuedAt)
    .map(summary);
  return { running, waiting };
}

/** Pedidos em andamento fora da GPU (respondendo, lendo histórico, buscando API...). */
function activeOutsideGpu() {
  return records.filter((r) => r.state === 'running' && !(r.gpu && !r.gpu.endedAt)).map(summary);
}

function list(limit = MAX_KEEP) {
  return records.slice(-limit).reverse().map(summary);
}

function get(id) {
  return records.find((r) => r.id === Number(id)) || null;
}

function dayKey(ts) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE }).format(new Date(ts));
}
const hourFormat = new Intl.DateTimeFormat('en-US', { timeZone: TIMEZONE, hour: 'numeric', hourCycle: 'h23' });
const hourOf = (ts) => Number(hourFormat.format(new Date(ts))) % 24;

/** Números de hoje (fuso de São Paulo), sem contar as tarefas internas. */
function todayStats() {
  const today = dayKey(Date.now());
  const stats = { total: 0, ok: 0, failed: 0, refused: 0, running: 0, gpuMs: 0, byCommand: {}, byHour: Array(24).fill(0), hour: hourOf(Date.now()) };
  for (const r of records) {
    if (r.system || dayKey(r.createdAt) !== today) continue;
    stats.total += 1;
    if (r.state === 'ok') stats.ok += 1;
    else if (r.state === 'failed' || r.state === 'interrupted') stats.failed += 1;
    else if (r.state === 'refused') stats.refused += 1;
    else if (r.state === 'running') stats.running += 1;
    if (r.gpu && r.gpu.startedAt && r.gpu.endedAt) stats.gpuMs += r.gpu.endedAt - r.gpu.startedAt;
    const key = r.command.toLowerCase();
    stats.byCommand[key] = (stats.byCommand[key] || 0) + 1;
    stats.byHour[hourOf(r.createdAt)] += 1;
  }
  return stats;
}

module.exports = {
  track,
  current,
  stage,
  refuse,
  fail,
  interrupt,
  aiCall,
  mediaCall,
  attachLog,
  gpuQueued,
  gpuStarted,
  gpuEnded,
  noteResult,
  runInRecord,
  queueSnapshot,
  activeOutsideGpu,
  list,
  get,
  todayStats,
};
