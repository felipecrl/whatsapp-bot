'use strict';
/**
 * 📈 Estatísticas por dia, para o painel (aba Estatísticas): o histórico guarda só os últimos 300
 * pedidos, então cada pedido que termina também soma num resumo do dia (quantos, como terminaram,
 * por comando, por pessoa, por grupo e por hora). Os últimos 120 dias ficam em
 * data/painel-estatisticas.json. Não guarda o texto de nenhum pedido.
 */
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', '..', 'data', 'painel-estatisticas.json');
const KEEP_DAYS = 120;
const TIMEZONE = 'America/Sao_Paulo';
// grafias do mesmo comando (as que os comandos aceitam além do nome padrão)
const ALIASES = { '!música': '!musica', '!vídeo': '!video', '!dólar': '!dolar', '!decisao': '!decisão', '!horoscopo': '!horóscopo', '!sticker': '!figurinha', '!zoar': '!zoa', '!armas': '!arma' };

const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE });
const hourFormat = new Intl.DateTimeFormat('en-US', { timeZone: TIMEZONE, hour: 'numeric', hourCycle: 'h23' });
const dayKey = (ts) => dayFormat.format(new Date(ts));
const hourOf = (ts) => Number(hourFormat.format(new Date(ts))) % 24;

let days = {}; // 'AAAA-MM-DD' → resumo do dia
let loaded = false;

function emptyDay() {
  return { total: 0, ok: 0, failed: 0, refused: 0, gpuMs: 0, gpuN: 0, waitMs: 0, waitN: 0, cmds: {}, users: {}, chats: {}, hours: Array(24).fill(0) };
}

function load() {
  try {
    const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    days = saved && typeof saved.days === 'object' && saved.days ? saved.days : {};
    loaded = true;
  } catch {
    days = {};
    loaded = false; // sem arquivo: o histórico atual entra como ponto de partida (backfill)
  }
}
load();

let saveTimer = null;
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const keys = Object.keys(days).sort();
    for (const k of keys.slice(0, Math.max(0, keys.length - KEEP_DAYS))) delete days[k];
    try {
      fs.mkdirSync(path.dirname(FILE), { recursive: true });
      const tmp = `${FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ savedAt: Date.now(), days }), { mode: 0o600 });
      fs.renameSync(tmp, FILE);
    } catch {
      /* best-effort */
    }
  }, 3000);
  if (saveTimer.unref) saveTimer.unref();
}

function bump(obj, key, n = 1) {
  if (!key) return;
  obj[key] = (obj[key] || 0) + n;
}

/** Soma um pedido que terminou (tarefas internas e pedidos em andamento não contam). */
function note(rec) {
  if (!rec || rec.system || rec.state === 'running') return;
  const day = (days[dayKey(rec.createdAt)] ||= emptyDay());
  const state = rec.state === 'interrupted' ? 'failed' : rec.state;
  day.total += 1;
  if (state === 'ok' || state === 'failed' || state === 'refused') day[state] += 1;
  let cmd = String(rec.command || '?').toLowerCase();
  cmd = ALIASES[cmd] || cmd;
  // por comando: [pedidos, certos, falhas, recusados, ms de GPU, ms do pedido inteiro]
  const c = (day.cmds[cmd] ||= [0, 0, 0, 0, 0, 0]);
  c[0] += 1;
  if (state === 'ok') c[1] += 1;
  else if (state === 'failed') c[2] += 1;
  else if (state === 'refused') c[3] += 1;
  const g = rec.gpu;
  if (g && g.startedAt && g.endedAt) {
    day.gpuMs += g.endedAt - g.startedAt;
    day.gpuN += 1;
    c[4] += g.endedAt - g.startedAt;
  }
  if (g && g.queuedAt && g.startedAt) {
    day.waitMs += g.startedAt - g.queuedAt;
    day.waitN += 1;
  }
  if (rec.endedAt) c[5] += rec.endedAt - rec.createdAt;
  bump(day.users, rec.user);
  bump(day.chats, rec.chat);
  day.hours[hourOf(rec.createdAt)] += 1;
  scheduleSave();
}

/** Primeiro uso: os pedidos que o histórico já tem viram o começo das estatísticas. */
function backfill(records) {
  if (loaded) return;
  loaded = true;
  for (const rec of records) note(rec);
  scheduleSave();
}

const top = (obj, n) =>
  Object.entries(obj)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([name, count]) => ({ name, count }));

/** Os últimos `n` dias (hoje incluso, fuso de São Paulo), já somados para o painel. */
function range(n = 30) {
  const count = Math.min(KEEP_DAYS, Math.max(1, Math.round(n)));
  const list = [];
  const sum = emptyDay();
  const cmds = {};
  const now = Date.now();
  for (let i = count - 1; i >= 0; i--) {
    const key = dayKey(now - i * 86400000);
    const d = days[key] || emptyDay();
    list.push({ date: key, total: d.total, ok: d.ok, failed: d.failed, refused: d.refused });
    for (const f of ['total', 'ok', 'failed', 'refused', 'gpuMs', 'gpuN', 'waitMs', 'waitN']) sum[f] += d[f];
    for (const [k, v] of Object.entries(d.users)) bump(sum.users, k, v);
    for (const [k, v] of Object.entries(d.chats)) bump(sum.chats, k, v);
    d.hours.forEach((v, h) => (sum.hours[h] += v));
    for (const [k, v] of Object.entries(d.cmds)) {
      const c = (cmds[k] ||= [0, 0, 0, 0, 0, 0]);
      v.forEach((x, idx) => (c[idx] += x));
    }
  }
  return {
    days: list,
    total: sum.total,
    ok: sum.ok,
    failed: sum.failed,
    refused: sum.refused,
    gpuMs: sum.gpuMs,
    avgGpuMs: sum.gpuN ? Math.round(sum.gpuMs / sum.gpuN) : null,
    avgWaitMs: sum.waitN ? Math.round(sum.waitMs / sum.waitN) : null,
    hours: sum.hours,
    commands: Object.entries(cmds)
      .map(([name, c]) => ({ name, count: c[0], ok: c[1], failed: c[2], refused: c[3], gpuMs: c[4], avgMs: c[0] ? Math.round(c[5] / c[0]) : null }))
      .sort((a, b) => b.count - a.count),
    users: top(sum.users, 10),
    chats: top(sum.chats, 10),
    activeDays: list.filter((d) => d.total > 0).length,
    firstDay: Object.keys(days).sort()[0] || null,
  };
}

module.exports = { note, backfill, range };
