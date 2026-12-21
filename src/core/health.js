'use strict';
/**
 * 🔔 Avisos quando algo cai: confere a cada 20 s o servidor de IA, o ComfyUI, a conexão com o
 * WhatsApp (e com o Telegram, se ligado) e a fila da GPU. Quando um deles fica fora do ar (ou um pedido trava na GPU), abre uma
 * ocorrência e avisa; quando volta, fecha a ocorrência e avisa de novo, com quanto tempo durou.
 *
 * Onde avisa (também pelo painel):
 * - WhatsApp (ALERT_WHATSAPP): na conversa do próprio número do bot ("bot") ou no privado de cada
 *   admin ("admins"). Com o WhatsApp fora do ar, o aviso sai quando ele volta;
 * - Telegram (ALERT_TELEGRAM): no privado de cada admin do Telegram (ADMIN_IDS com @tg). É por aqui
 *   que a queda do WhatsApp avisa na hora;
 * - Mac (ALERT_MAC): notificação na central de notificações do Mac onde o bot roda;
 * - painel: a faixa no topo e a aba Avisos (e, se você permitir, a notificação do navegador).
 * As últimas ocorrências ficam em data/painel-avisos.json.
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const ai = require('../services/ai');
const comfy = require('../services/comfyuiClient');
const config = require('../config');
const botStatus = require('./botStatus');
const { isTelegramId } = require('./ids');
const tasks = require('./tasks');

const FILE = path.join(__dirname, '..', '..', 'data', 'painel-avisos.json');
const CHECK_EVERY_MS = 20000;
const SERVER_DOWN_AFTER = 2; // falhas seguidas (≈40 s) até o servidor contar como fora do ar
const APP_DOWN_AFTER_MS = 60000; // WhatsApp ou Telegram desconectado (ou pedindo QR) por mais de 1 min
const STUCK_GPU_MS = 20 * 60 * 1000; // um pedido na GPU por mais de 20 min (o !Video hq leva ~7 a cada 5s de vídeo)
const KEEP = 50;
const TIMEZONE = 'America/Sao_Paulo';

const CHECKS = {
  ia: { name: 'Servidor de IA', down: 'fora do ar', up: 'voltou', impact: 'Os comandos de IA vão falhar até ele voltar.' },
  comfy: { name: 'ComfyUI', down: 'fora do ar', up: 'voltou', impact: 'Memes, figurinhas, músicas e vídeos vão falhar até ele voltar.' },
  whatsapp: { name: 'WhatsApp do bot', down: 'desconectado', up: 'reconectado', impact: 'O bot não recebe nem responde mensagens no WhatsApp.' },
  telegram: { name: 'Telegram do bot', down: 'desconectado', up: 'reconectado', impact: 'O bot não recebe nem responde mensagens no Telegram.' },
  fila: { name: 'Fila da GPU', down: 'travada', up: 'andando de novo', impact: 'Os próximos pedidos ficam esperando.' },
};

let incidents = []; // mais antiga → mais nova
let seq = 0;
const fails = { ia: 0, comfy: 0 };
const details = {};
let sender = null; // async (jid, text) → envia pelo WhatsApp (bot.js registra)
let ownJid = () => null;
let telegramSender = null; // o mesmo, pelo Telegram (null = desligado)
const pending = []; // avisos de WhatsApp esperando a conexão voltar
let timer = null;

// ===== Persistência =====
function load() {
  try {
    const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (Array.isArray(saved.incidents)) incidents = saved.incidents.slice(-KEEP);
    // o bot parou com a ocorrência aberta: fecha no último registro salvo (sem avisar)
    for (const inc of incidents) if (!inc.endedAt) inc.endedAt = saved.savedAt || Date.now();
    seq = Math.max(0, ...incidents.map((i) => i.id || 0));
  } catch {
    /* primeiro uso */
  }
}
load();

function save() {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = `${FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ savedAt: Date.now(), incidents }), { mode: 0o600 });
    fs.renameSync(tmp, FILE);
  } catch {
    /* best-effort */
  }
}

// ===== Textos =====
const clock = (ts) =>
  new Date(ts).toLocaleTimeString('pt-BR', { timeZone: TIMEZONE, hour: '2-digit', minute: '2-digit' });

function duration(ms) {
  const min = Math.round(ms / 60000);
  if (min < 1) return 'menos de 1 min';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return `${h} h${min % 60 ? ` ${min % 60} min` : ''}`;
}

function openText(inc) {
  const c = CHECKS[inc.key];
  return [`🔴 *${c.name} ${c.down}* desde ${clock(inc.startedAt)}.`, c.impact, inc.detail ? `_${inc.detail}_` : '']
    .filter(Boolean)
    .join('\n');
}

function closeText(inc) {
  const c = CHECKS[inc.key];
  return `🟢 *${c.name} ${c.up}* às ${clock(inc.endedAt)} (ficou ${duration(inc.endedAt - inc.startedAt)} ${c.down}).`;
}

// ===== Para onde vai o aviso =====
function toJid(id) {
  const s = String(id).trim();
  return s.includes('@') ? s.replace(/:\d+(?=@)/, '') : `${s.replace(/\D/g, '')}@c.us`;
}

function recipients() {
  if (config.alerts.whatsapp === 'off') return [];
  const own = ownJid();
  const admins = config.adminIds.filter((id) => !isTelegramId(id));
  if (config.alerts.whatsapp === 'admins' && admins.length) return admins.map(toJid);
  return own ? [own] : [];
}

const telegramAdmins = () => config.adminIds.filter(isTelegramId);

/** Avisa cada admin do Telegram. Devolve quantos receberam. */
async function sendTelegram(text) {
  if (!telegramSender || !config.alerts.telegram) return 0;
  let sent = 0;
  for (const id of telegramAdmins()) {
    try {
      await telegramSender(id, text);
      sent += 1;
    } catch (err) {
      const why = err.code === 403 ? 'essa pessoa precisa mandar /start para o bot' : err.message;
      console.warn(`⚠️  Aviso: não consegui mandar no Telegram para ${id} (${why})`);
    }
  }
  return sent;
}

async function sendWhatsapp(text) {
  if (!sender || config.alerts.whatsapp === 'off') return;
  if (botStatus.snapshot().whatsapp !== 'conectado') {
    pending.push(text);
    if (pending.length > 10) pending.shift();
    return;
  }
  for (const jid of recipients()) {
    try {
      await sender(jid, text);
    } catch (err) {
      console.warn(`⚠️  Aviso: não consegui mandar no WhatsApp (${err.message})`);
    }
  }
}

function flushPending() {
  if (!pending.length || botStatus.snapshot().whatsapp !== 'conectado') return;
  const texts = pending.splice(0, pending.length);
  sendWhatsapp(texts.join('\n\n')).catch(() => {});
}

/** Notificação na central do Mac (osascript). Texto vai como argumento: nada é interpretado. */
function notifyMac(title, body) {
  if (!config.alerts.mac || process.platform !== 'darwin') return;
  const script =
    'on run argv\n display notification (item 2 of argv) with title (item 1 of argv) sound name "Submarine"\nend run';
  execFile('osascript', ['-e', script, String(title).slice(0, 120), String(body).slice(0, 240)], { timeout: 5000 }, () => {});
}

const plain = (text) => text.replace(/[*_]/g, '');

// ===== Abrir e fechar ocorrências =====
function openIncident(key, detail) {
  if (incidents.some((i) => i.key === key && !i.endedAt)) return;
  const inc = { id: ++seq, key, detail: String(detail || '').slice(0, 200), startedAt: Date.now(), endedAt: null };
  incidents.push(inc);
  if (incidents.length > KEEP) incidents.splice(0, incidents.length - KEEP);
  save();
  const c = CHECKS[key];
  console.warn(`🔴 Aviso: ${c.name} ${c.down}${inc.detail ? ` (${inc.detail})` : ''}`);
  notifyMac(`${c.name} ${c.down}`, plain([c.impact, inc.detail].filter(Boolean).join(' ')));
  // sem WhatsApp, o aviso de queda dele só faria sentido na volta (que já conta tudo)
  if (key !== 'whatsapp') sendWhatsapp(openText(inc));
  if (key !== 'telegram') sendTelegram(openText(inc)).catch(() => {});
}

function closeIncident(key) {
  const inc = incidents.find((i) => i.key === key && !i.endedAt);
  if (!inc) return;
  inc.endedAt = Date.now();
  save();
  const c = CHECKS[key];
  console.log(`🟢 Aviso: ${c.name} ${c.up} (ficou ${duration(inc.endedAt - inc.startedAt)} ${c.down})`);
  notifyMac(`${c.name} ${c.up}`, `Ficou ${duration(inc.endedAt - inc.startedAt)} ${c.down}.`);
  sendWhatsapp(closeText(inc));
  sendTelegram(closeText(inc)).catch(() => {});
}

// ===== As conferências =====
async function checkServer(key, probe) {
  let ok = false;
  try {
    const st = await probe();
    ok = !!(st && st.ok);
    details[key] = ok ? '' : (st && st.error) || 'sem resposta';
  } catch (err) {
    details[key] = err.message;
  }
  if (ok) {
    fails[key] = 0;
    closeIncident(key);
  } else if (++fails[key] >= SERVER_DOWN_AFTER) {
    openIncident(key, details[key]);
  }
}

function checkWhatsapp() {
  const st = botStatus.snapshot();
  if (st.whatsapp === 'conectado') {
    closeIncident('whatsapp');
    flushPending();
  } else if (st.whatsapp !== 'iniciando' && Date.now() - st.since > APP_DOWN_AFTER_MS) {
    openIncident('whatsapp', st.whatsapp === 'aguardando QR' ? 'esperando escanear o QR code (dá para escanear pelo painel)' : st.detail || st.whatsapp);
  }
}

function checkTelegram() {
  const st = botStatus.snapshot().telegram;
  if (!st) return;
  if (st.value === 'conectado') closeIncident('telegram');
  else if (Date.now() - st.since > APP_DOWN_AFTER_MS) openIncident('telegram', st.detail || st.value);
}

function checkQueue() {
  const running = tasks.queueSnapshot().running[0];
  const since = running && running.gpu && running.gpu.startedAt;
  if (since && Date.now() - since > STUCK_GPU_MS) {
    openIncident('fila', `${running.command}${running.user ? ` de ${running.user}` : ''} está na GPU há ${duration(Date.now() - since)}`);
  } else {
    closeIncident('fila');
  }
}

async function checkAll() {
  await Promise.all([checkServer('ia', () => ai.getServerStatus()), checkServer('comfy', () => comfy.getStatus())]);
  checkWhatsapp();
  checkTelegram();
  checkQueue();
}

/**
 * Começa a conferir (uma vez, em createBot). send(jid, texto) manda pelo WhatsApp e ownJid()
 * devolve o número do próprio bot (a conversa "você" do WhatsApp dele). sendTelegram(id, texto)
 * manda pelo Telegram (null = desligado).
 */
function start({ send, own, sendTelegram: viaTelegram = null }) {
  sender = send;
  ownJid = own;
  telegramSender = viaTelegram;
  if (timer) return;
  timer = setInterval(() => checkAll().catch(() => {}), CHECK_EVERY_MS);
  if (timer.unref) timer.unref();
  setTimeout(() => checkAll().catch(() => {}), 5000).unref();
}

/** Para o painel: o que está fora do ar agora e as últimas ocorrências (mais nova primeiro). */
function snapshot() {
  const view = (i) => ({ ...i, name: CHECKS[i.key].name, state: CHECKS[i.key].down, impact: CHECKS[i.key].impact });
  return {
    active: incidents.filter((i) => !i.endedAt).map(view),
    recent: incidents.slice().reverse().slice(0, 30).map(view),
    recipients: recipients(),
    telegramAdmins: telegramSender ? telegramAdmins().length : null, // null = Telegram desligado
    checks: Object.entries(CHECKS).filter(([key]) => key !== 'telegram' || telegramSender).map(([key, c]) => ({ key, name: c.name, down: c.down, impact: c.impact })),
  };
}

/** Aviso de teste pelo painel: mesmo caminho dos avisos de verdade. */
async function test() {
  const text = '🔔 *Teste de aviso do painel.* Se você recebeu isto, os avisos de queda chegam aqui.';
  notifyMac('Teste de aviso', 'Se você viu isto, os avisos do bot chegam no Mac.');
  const telegram = telegramSender && config.alerts.telegram ? await sendTelegram(text) : null; // null = desligado
  if (config.alerts.whatsapp === 'off') return { whatsapp: 'desligado', telegram };
  if (botStatus.snapshot().whatsapp !== 'conectado') return { whatsapp: 'sem conexão', telegram };
  const to = recipients();
  if (!to.length) return { whatsapp: 'sem destinatário', telegram };
  await sendWhatsapp(text);
  return { whatsapp: 'enviado', count: to.length, telegram };
}

module.exports = { start, snapshot, test, __test: { checkAll, openIncident, closeIncident } };
