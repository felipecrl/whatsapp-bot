'use strict';
/**
 * 🖥️ Painel do bot no navegador (http://localhost:3210 por padrão): o que está rodando agora,
 * qual modelo está na GPU, a fila, o histórico, os logs e a configuração de grupos, cotas,
 * admins, modelos e prompts. Servidor HTTP do próprio Node, sem dependências; a página é
 * src/painel/pagina.html.
 *
 * Segurança:
 * - por padrão escuta só em 127.0.0.1: só o próprio Mac abre o painel;
 * - para abrir de fora (PAINEL_HOST=0.0.0.0, ex.: pelo Tailscale), PAINEL_SENHA é obrigatória;
 * - sem senha, só aceita os nomes localhost/127.0.0.1 no cabeçalho Host (contra DNS rebinding);
 * - mudanças só por POST com JSON e o cabeçalho X-Painel: um site aberto no navegador não
 *   consegue enviar isso sem permissão de CORS, que o painel nunca dá;
 * - a chave da IA, as dos conectores e a senha do painel nunca saem por aqui (a de um conector
 *   entra pelo painel, mas depois só dá para trocar ou apagar).
 */
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const QRCode = require('qrcode-terminal/vendor/QRCode');
const QRErrorCorrectLevel = require('qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel');

const ai = require('../services/ai');
const comfy = require('../services/comfyuiClient');
const { answerQuestion, tryService } = require('../services/pesquisa');
const config = require('../config');
const historiaFile = require('../core/historiaFile');
const { ADMIN_ID_RE, GROUP_ID_RE, isTelegramId } = require('../core/ids');
const jogos = require('../games/jogos');
const botStatus = require('../core/botStatus');
const connectors = require('../core/connectors');
const gallery = require('../core/gallery');
const health = require('../core/health');
const logBuffer = require('../core/logBuffer');
const prompts = require('../core/prompts');
const queue = require('../core/queue');
const settings = require('../core/settings');
const serverStats = require('../core/serverStats');
const stats = require('../core/stats');
const tasks = require('../core/tasks');
const { GROUP_COMMAND_DEFS } = require('../core/permissions');
const { pendingFor, rateLimiter } = require('../core/quota');
const telegram = require('../telegram');
const pkg = require('../../package.json');

const PAGE_FILE = path.join(__dirname, 'pagina.html');
const MAX_BODY = 64 * 1024;
const COOKIE = 'painel_sessao';

// ===== Utilidades =====
function isLoopback(host) {
  const h = String(host || '').replace(/^\[|\]$/g, '').toLowerCase();
  return h === 'localhost' || h === '::1' || /^127\./.test(h);
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function parseUrl(path) {
  try {
    return new URL(path, 'http://painel');
  } catch {
    return null; // ex.: "//"
  }
}

/** Mesma resposta por alguns segundos: várias abas abertas não multiplicam as consultas ao servidor. */
const cache = new Map();
function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.promise;
  const promise = Promise.resolve()
    .then(fn)
    .catch((err) => {
      cache.delete(key);
      throw err;
    });
  cache.set(key, { at: Date.now(), promise });
  return promise;
}

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label}: sem resposta em ${ms / 1000}s`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

function sessionToken(password) {
  return crypto.createHmac('sha256', password).update('painel-sessao-v1').digest('hex');
}

function sameSecret(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function readCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function send(res, status, body, type = 'application/json; charset=utf-8', extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
    ...extraHeaders,
  });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        // para de ler e responde 413 (o send fecha a conexão); o resto do corpo é descartado
        req.removeAllListeners('data');
        req.pause();
        reject(Object.assign(new Error('pedido grande demais'), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('não é um objeto');
        resolve(body);
      } catch {
        reject(Object.assign(new Error('JSON inválido'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

// ===== Dados do WhatsApp e do Telegram (nomes de grupos e pessoas) =====
let waClient = null;
let waGuard = null; // reconectar pelo painel (waGuard.restart)

function whatsappReady() {
  return waClient && botStatus.snapshot().whatsapp === 'conectado';
}

async function listWhatsappGroups() {
  if (!whatsappReady()) return { ok: false, error: 'o WhatsApp não está conectado agora' };
  try {
    const chats = await withTimeout(waClient.getChats(), 20000, 'lista de conversas do WhatsApp');
    const groups = chats
      .filter((c) => c.isGroup)
      .map((c) => ({
        id: c.id._serialized,
        name: c.name || '(sem nome)',
        members: Array.isArray(c.participants) ? c.participants.length : null,
      }));
    return { ok: true, groups };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/**
 * Os grupos dos dois apps. Com o Telegram ligado e o WhatsApp fora do ar, a lista vem só com os do
 * Telegram e `missing` diz o motivo (o painel não pode tratar os do WhatsApp como "não existem mais").
 */
async function listGroups() {
  const wa = await listWhatsappGroups();
  if (!telegram.enabled()) return wa.ok ? { ...wa, groups: sortByName(wa.groups), at: Date.now() } : wa;
  const groups = (await telegram.client.getChats()).map((c) => ({
    id: c.id._serialized,
    name: c.name,
    members: c.memberCount,
    app: 'telegram',
  }));
  return { ok: true, groups: sortByName([...(wa.ok ? wa.groups : []), ...groups]), missing: wa.ok ? null : wa.error, at: Date.now() };
}

const sortByName = (groups) => groups.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

const nameCache = new Map(); // jid → { name, at }
function toJid(id) {
  const s = String(id).trim();
  return s.includes('@') ? s.replace(/:\d+(?=@)/, '') : `${s.replace(/\D/g, '')}@c.us`;
}

/** Nomes das pessoas: primeiro o que o bot já viu nos grupos (no Telegram, só isso), depois os contatos do WhatsApp. */
async function namesFor(ids) {
  const out = {};
  const missing = [];
  for (const id of ids) {
    const jid = toJid(id);
    const fromHistory = historiaFile.cachedName(jid) || (isTelegramId(jid) ? telegram.nameOf(jid) : '');
    const hit = nameCache.get(jid);
    if (fromHistory) out[id] = fromHistory;
    else if (hit && Date.now() - hit.at < 10 * 60 * 1000) out[id] = hit.name;
    else if (!isTelegramId(jid)) missing.push([id, jid]);
  }
  if (whatsappReady()) {
    await Promise.all(
      missing.slice(0, 40).map(async ([id, jid]) => {
        try {
          const c = await withTimeout(waClient.getContactById(jid), 3000, 'contato');
          const name = (c && (c.name || c.pushname || c.shortName)) || '';
          nameCache.set(jid, { name, at: Date.now() });
          out[id] = name;
        } catch {
          nameCache.set(jid, { name: '', at: Date.now() });
        }
      })
    );
  }
  return out;
}

// ===== ComfyUI: a última leitura vale enquanto ele não responde =====
// Ao carregar um modelo do SSD, o ComfyUI fica alguns segundos sem responder (medido: 3,3 s). Isso
// não é queda: o painel segue com a leitura anterior. Conexão recusada é: ele não está rodando.
const COMFY_WAIT_MS = 700; // quanto o painel espera a leitura nova quando já tem a anterior
const COMFY_HOLD_MS = 30000; // sem resposta por mais que isso = fora do ar
let comfyGood = null; // { at, status }: a última leitura que deu certo

async function comfyStatus() {
  const held = () => {
    const age = comfyGood ? Date.now() - comfyGood.at : Infinity;
    return age < COMFY_HOLD_MS ? { ...comfyGood.status, heldMs: age } : null;
  };
  const fresh = cached('comfy', 1500, async () => {
    const st = await comfy.getStatus();
    if (st.ok) comfyGood = { at: Date.now(), status: st };
    else if (st.refused) comfyGood = null;
    return st;
  });
  if (!held()) return fresh;
  let timer;
  const wait = new Promise((resolve) => { timer = setTimeout(resolve, COMFY_WAIT_MS, null); });
  const st = await Promise.race([fresh, wait]).finally(() => clearTimeout(timer));
  return st && st.ok ? st : held() || fresh;
}

// ===== Histórico de VRAM, RAM, SSD e uso da GPU do servidor (os gráficos da aba Agora) =====
// Uma amostra a cada 10 s, também com o painel fechado, para o gráfico já abrir com os últimos 30 min.
const HW_EVERY_MS = 10000;
const HW_KEEP = 180;
// [quando, VRAM em uso (MB), RAM em uso (MB), leitura do SSD (MB/s), uso da GPU (%)]; null = sem resposta
const hwHistory = [];
const mb = (bytes) => Math.round(bytes / 1048576);
function noteHardware(status) {
  const now = Date.now();
  const last = hwHistory[hwHistory.length - 1];
  if (last && now - last[0] < HW_EVERY_MS - 1500) return;
  const ok = !!(status && status.ok && !(status.heldMs > HW_EVERY_MS)); // leitura velha não vira ponto novo
  const g = ok ? status.gpu : null;
  const r = ok ? status.ram : null;
  const read = serverStats.readRateSinceLast();
  hwHistory.push([
    now,
    g && g.vramTotal ? mb(g.vramTotal - g.vramFree) : null,
    r && r.total ? mb(r.total - r.free) : null,
    read == null ? null : Math.round(read / 1e5) / 10, // MB/s decimal, como os fabricantes de SSD
    serverStats.gpuUseSinceLast(),
  ]);
  if (hwHistory.length > HW_KEEP) hwHistory.splice(0, hwHistory.length - HW_KEEP);
}
function sampleHardware() {
  return comfyStatus().then(noteHardware, () => noteHardware(null));
}

// ===== QR code de login (desenhado no painel quando o WhatsApp pede) =====
// Quem abre o painel consegue conectar o WhatsApp do bot: por isso o painel só abre no próprio
// Mac ou com senha (PAINEL_SENHA).
let qrCache = null;
function qrView() {
  const qr = botStatus.currentQr();
  if (!qr) return null;
  if (qrCache && qrCache.at === qr.at) return qrCache;
  const code = new QRCode(-1, QRErrorCorrectLevel.L);
  code.addData(qr.text);
  code.make();
  const size = code.getModuleCount();
  let d = '';
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (code.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
  qrCache = { at: qr.at, size, path: d };
  return qrCache;
}

// ===== Controles =====
// O botão "Reiniciar o bot" só funciona com o laço do npm run start:forever (ele religa o bot).
const SUPERVISED = process.env.BOT_SUPERVISED === '1';
let restarting = false;

function restartBot() {
  if (restarting) return;
  restarting = true;
  console.log('🔁 Reiniciando o bot (pedido pelo painel)...');
  setTimeout(async () => {
    try {
      if (waClient) await withTimeout(waClient.destroy(), 10000, 'fechar o WhatsApp');
    } catch {
      /* encerra assim mesmo */
    }
    process.exit(0); // o scripts/run-forever.sh religa em 5 s
  }, 400);
}

/** Uma ação do painel. Devolve a mensagem para o painel mostrar; lança Error com status se não der. */
async function control(body) {
  const action = String((body && body.acao) || '');
  const id = Number(body && body.id);
  const fail = (status, message) => Object.assign(new Error(message), { status });
  switch (action) {
    case 'reconectar':
      if (!waGuard) throw fail(409, 'o WhatsApp ainda está abrindo');
      console.log('🔁 Painel: reconectando o WhatsApp');
      waGuard.restart('pedido pelo painel').catch((err) => console.warn(`⚠️  Reconexão pelo painel falhou: ${err.message}`));
      return 'Reconectando o WhatsApp. Leva uns 30 segundos.';
    case 'tirar-ia':
      console.log('🧹 Painel: tirando a IA de texto da GPU');
      queue
        .enqueue(() => ai.unloadModel('painel', { reloadLater: false }), { label: 'Tirar a IA de texto da GPU', system: true })
        .catch(() => {});
      return 'A IA de texto sai da GPU assim que a fila deixar. O próximo pedido de IA carrega o modelo de novo.';
    case 'liberar-comfy':
      console.log('🧹 Painel: liberando a VRAM do ComfyUI');
      queue.enqueue(() => comfy.freeMemory('painel'), { label: 'Liberar a VRAM do ComfyUI', system: true }).catch(() => {});
      return 'O ComfyUI libera a VRAM assim que a fila deixar.';
    case 'cancelar': {
      const rec = tasks.get(id);
      if (!queue.cancel(id)) throw fail(409, 'esse pedido já saiu da fila');
      console.log(`🛑 Painel: pedido ${rec ? `${rec.command} de ${rec.user || '?'}` : id} cancelado na fila`);
      return 'Pedido cancelado. Quem pediu recebe o aviso de que não deu, e a cota não é gasta.';
    }
    case 'interromper': {
      const rec = tasks.get(id);
      const job = comfy.currentJob();
      if (!rec || !job || job.recId !== id) throw fail(409, 'esse pedido não está gerando no ComfyUI agora');
      tasks.interrupt(rec, 'interrompido no painel');
      await comfy.interruptJob(id);
      console.log(`🛑 Painel: geração de ${rec.command} de ${rec.user || '?'} interrompida`);
      return 'Geração interrompida. Quem pediu recebe o aviso de que não deu, e a cota não é gasta.';
    }
    case 'reiniciar':
      if (!SUPERVISED) throw fail(409, 'para reiniciar pelo painel, abra o bot com npm run start:forever (ele religa sozinho)');
      restartBot();
      return 'Reiniciando. O painel volta em uns 15 segundos.';
    default:
      throw fail(400, 'ação desconhecida');
  }
}

// ===== Arquivos da galeria (com Range: o navegador avança e volta no vídeo e na música) =====
function sendGalleryFile(req, res, id, download) {
  const file = gallery.fileOf(id);
  let st;
  try {
    st = file && fs.statSync(file.path);
  } catch {
    st = null;
  }
  if (!st) return send(res, 404, { error: 'arquivo não encontrado' });
  const headers = {
    'Content-Type': file.mime,
    'Cache-Control': 'private, max-age=86400',
    'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': 'bytes',
    'Content-Security-Policy': "default-src 'none'; sandbox",
  };
  if (download) headers['Content-Disposition'] = `attachment; filename="${path.basename(file.path)}"`;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && (m[1] || m[2])) {
    const start = m[1] ? Number(m[1]) : Math.max(0, st.size - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
    if (start > end || start >= st.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
      return res.end();
    }
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
    return fs.createReadStream(file.path, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, 'Content-Length': st.size });
  return fs.createReadStream(file.path).pipe(res);
}

// ===== Jogos =====
const GAME_KEYS = ['SEG10_WINDOW_SEC', 'QUIZ_WINDOW_SEC', 'VOTACAO_WINDOW_SEC', 'IMPOSTOR_WINDOW_SEC'];
async function buildGames() {
  const all = settings.describe();
  const list = jogos.list();
  const groups = await cached('groups', 60000, listGroups).catch(() => null);
  const names = new Map(groups && groups.ok ? groups.groups.map((g) => [g.id, g.name]) : []);
  return {
    now: Date.now(),
    games: list.map((g) => ({ ...g, chatName: names.get(g.chatJid) || g.chatName || 'conversa direta' })),
    names: { seg10: config.seg10Command, quiz: config.quizCommand, votacao: config.votacaoCommand, impostor: config.impostorCommand },
    options: Object.fromEntries(GAME_KEYS.map((k) => [k, all[k]])),
    values: {
      SEG10_WINDOW_SEC: config.seg10WindowSec,
      QUIZ_WINDOW_SEC: config.quizWindowSec,
      VOTACAO_WINDOW_SEC: config.votacaoWindowSec,
      IMPOSTOR_WINDOW_SEC: config.impostorWindowSec,
    },
  };
}

// ===== Galeria =====
function buildGallery() {
  return { ...gallery.list(), option: settings.describe().GALERIA_DIAS };
}

// ===== Avisos =====
function buildAlerts() {
  const all = settings.describe();
  return {
    now: Date.now(),
    ...health.snapshot(),
    options: Object.fromEntries(['ALERT_WHATSAPP', 'ALERT_TELEGRAM', 'ALERT_MAC'].map((k) => [k, all[k]])),
    values: {
      ALERT_WHATSAPP: config.alerts.whatsapp,
      ALERT_TELEGRAM: String(config.alerts.telegram),
      ALERT_MAC: String(config.alerts.mac),
    },
    macAvailable: process.platform === 'darwin',
    admins: config.adminIds.filter((id) => !isTelegramId(id)).length, // os do Telegram vêm em telegramAdmins (health)
    account: botStatus.snapshot().account,
  };
}

// ===== Respostas da API =====
async function buildState() {
  const [iaServer, comfyServer] = await Promise.all([
    cached('ia', 1500, () => ai.getServerStatus()),
    comfyStatus(),
  ]);
  noteHardware(comfyServer);
  const activity = ai.getActivity();
  const loaded = iaServer.ok ? iaServer.running : [];
  // o llama-swap tira o modelo da GPU depois de `ttl` segundos sem pedidos (estimativa: conta
  // a partir do último pedido do bot; outro programa usando o servidor renova o prazo)
  const mine = loaded.find((m) => m.model === config.ai.model && m.state === 'ready');
  let unloadAt = null;
  if (mine && mine.ttl > 0 && activity.lastUseAt) {
    const at = activity.lastUseAt + mine.ttl * 1000;
    if (at > Date.now()) unloadAt = at;
  }
  return {
    now: Date.now(),
    bot: {
      ...botStatus.snapshot(),
      version: pkg.version,
      node: process.version,
      memoryMB: Math.round(process.memoryUsage().rss / 1048576),
    },
    queue: tasks.queueSnapshot(),
    active: tasks.activeOutsideGpu(),
    ai: {
      server: hostOf(config.ai.baseUrl),
      ok: iaServer.ok,
      error: iaServer.error || null,
      configuredModel: config.ai.model,
      loaded,
      unloadAt,
      last: activity.lastResult,
      unloadedForMedia: activity.unloadedForMedia,
    },
    comfy: { server: hostOf(config.comfyui.baseUrl), ...comfyServer },
    hardware: { everyMs: HW_EVERY_MS, history: hwHistory, disk: serverStats.disk(), gpu: serverStats.gpuLoad() },
    today: tasks.todayStats(),
    recent: tasks.list(12),
    alerts: health.snapshot().active,
    qr: qrView(),
    controls: { restart: SUPERVISED, comfyJob: comfy.currentJob() ? comfy.currentJob().recId : null },
    games: jogos.list().length,
    verbose: config.verbose,
  };
}

async function buildConfig(refreshGroups = false) {
  const groups = await cached('groups', refreshGroups ? 0 : 60000, listGroups);
  const usage = rateLimiter.usageToday();
  const names = await namesFor([...config.adminIds, ...usage.map((u) => u.id)]);
  return {
    options: settings.describe(),
    commands: GROUP_COMMAND_DEFS.map(([key, label]) => ({ key, label })),
    // nome de cada comando: a opção do .env, o padrão e a chave de GROUP_COMMANDS
    commandNames: settings.COMMANDS.map(([key, field, fallback, group]) => ({ key, fallback, group, value: config[field] })),
    pixKey: config.pixKey,
    limits: { RESUMO_MAX_MESSAGES: config.resumoMaxMessages, HISTORIA_MAX_MESSAGES: config.historiaMaxMessages },
    groups,
    admins: config.adminIds.map((id) => ({ id, name: names[id] || '' })),
    owner: botStatus.snapshot().account,
    quota: { maxPerDay: config.rateLimit.maxPerDay, maxPending: config.rateLimit.maxPendingPerPerson },
    usage: usage
      .map((u) => ({
        id: u.id,
        name: names[u.id] || '',
        count: u.count,
        remaining: rateLimiter.remaining(u.id),
        pending: pendingFor(u.id),
      }))
      .sort((a, b) => b.count - a.count),
  };
}

// ===== Modelos =====
const MODEL_KEYS = [
  'AI_MODEL', 'AI_TEMPERATURE', 'AI_REASONING', 'AI_MAX_TOKENS', 'AI_TIMEOUT_MS', 'AI_WARMUP_AFTER_MEDIA',
  'IMAGE_MODEL', 'IMAGE_ASPECT_RATIO', 'MUSIC_MODEL', 'MUSICA_DURATION_SEC',
  'VIDEO_FAST_MODE', 'VIDEO_FORMAT', 'VIDEO_DURATION_SEC', 'VIDEO_PHOTO_MODEL',
];

// Os nomes que memeComfyui.resolveImageModel, musica.resolveMusicModel e video.resolvePhotoModel
// entendem. Quem pede ainda escolhe outro na mensagem (ex.: !Meme rapido, !Musica hq, !Video hq).
const MEDIA_CHOICES = {
  IMAGE_MODEL: [
    { value: 'qwen21', label: 'Qwen Image 2.1', help: 'padrão' },
    { value: 'flux3', label: 'FLUX 3 Klein', help: 'mais rápido' },
    { value: 'flux1', label: 'Flux 1 Dev', help: 'antigo' },
    { value: 'z-image', label: 'Z-Image Turbo', help: 'antigo; com foto, usa o Qwen' },
  ],
  MUSIC_MODEL: [
    { value: 'acestep-xl', label: 'ACE-Step 1.5 XL Turbo', help: 'padrão' },
    { value: 'minimax', label: 'MiniMax Music 3', help: 'mais qualidade, mais demorado' },
    { value: 'acestep-aio', label: 'ACE-Step 1.5 AIO', help: 'antigo' },
  ],
  VIDEO_PHOTO_MODEL: [
    { value: 'auto', label: 'Automático', help: 'Wan 2.2 I2V 14B se estiver instalado no ComfyUI, senão o TI2V 5B' },
    { value: '14b', label: 'Wan 2.2 I2V 14B', help: 'melhor; ~6 min em qualidade a cada 5 s' },
    { value: '5b', label: 'Wan 2.2 TI2V 5B', help: 'mais leve; ~3 min em qualidade, só até 5 s' },
  ],
  // nomes do ResolutionSelector do ComfyUI (ele tem outros; pelo .env dá para usar qualquer um)
  IMAGE_ASPECT_RATIO: [
    { value: '1:1 (Square)', label: 'Quadrado' },
    { value: '3:4 (Portrait Standard)', label: 'Em pé' },
    { value: '4:3 (Standard)', label: 'Deitado' },
  ],
  MUSICA_DURATION_SEC: [
    { value: '', label: 'Automática' },
    ...[30, 60, 90, 120].map((n) => ({ value: String(n), label: `${n} s` })),
  ],
  VIDEO_FORMAT: [
    { value: 'quadrado', label: 'Quadrado' },
    { value: 'vertical', label: 'Em pé' },
    { value: 'horizontal', label: 'Deitado' },
    // só para quem definiu o tamanho no .env
    ...(process.env.VIDEO_WIDTH || process.env.VIDEO_HEIGHT
      ? [{ value: 'personalizado', label: `${config.video.width}x${config.video.height}` }]
      : []),
  ],
  VIDEO_DURATION_SEC: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ value: String(n), label: String(n) })),
};

/** O valor em vigor de cada opção de modelo, já lido (o .env pode estar vazio = padrão). */
function modelValues() {
  return {
    AI_MODEL: config.ai.model,
    AI_TEMPERATURE: String(config.ai.temperature),
    AI_REASONING: String(config.ai.reasoning),
    AI_MAX_TOKENS: String(config.ai.maxTokens),
    AI_TIMEOUT_MS: String(config.ai.timeoutMs),
    AI_WARMUP_AFTER_MEDIA: String(config.ai.warmAfterMedia),
    IMAGE_MODEL: config.comfyui.imageModel,
    IMAGE_ASPECT_RATIO: config.comfyui.aspectRatio,
    MUSIC_MODEL: config.musica.model,
    MUSICA_DURATION_SEC: config.musica.durationSec ? String(config.musica.durationSec) : '',
    VIDEO_FAST_MODE: String(config.video.fastMode),
    VIDEO_FORMAT: config.video.format,
    VIDEO_DURATION_SEC: String(config.video.durationSec),
    VIDEO_PHOTO_MODEL: config.video.photoModel,
  };
}

async function textModels() {
  try {
    return { ok: true, models: await cached('models', 15000, () => ai.listModelsDetailed()) };
  } catch (err) {
    return { ok: false, error: err.message, models: [] };
  }
}

async function buildModels() {
  const all = settings.describe();
  return {
    text: { server: hostOf(config.ai.baseUrl), ...(await textModels()) },
    comfyServer: hostOf(config.comfyui.baseUrl),
    values: modelValues(),
    options: Object.fromEntries(MODEL_KEYS.map((k) => [k, all[k]])),
    choices: MEDIA_CHOICES,
  };
}

/**
 * Trocou o modelo de texto: com a fila da GPU vazia, já abre o novo (tarefa interna na fila).
 * Com a fila andando, o próximo pedido de IA abre o modelo sozinho.
 */
function preloadTextModel() {
  const q = tasks.queueSnapshot();
  if (q.running.length || q.waiting.length || !config.ai.model) return false;
  queue.enqueue(() => ai.loadModel(), { label: `Carregar ${config.ai.model} na GPU`, system: true }).catch(() => {});
  return true;
}

// ===== Teste de prompt (pela fila da GPU, como tarefa interna: não gasta a cota de ninguém) =====
const promptTests = new Map(); // id → teste
let testSeq = 0;
const MAX_SAMPLE = 6000;

function testView(t) {
  const rec = t.recId ? tasks.get(t.recId) : null;
  let position = null;
  if (t.state === 'fila' && rec) {
    const idx = tasks.queueSnapshot().waiting.findIndex((r) => r.id === rec.id);
    position = idx >= 0 ? idx + 1 : null;
  }
  return {
    id: t.id,
    key: t.key,
    command: t.command, // no teste da persona: o comando usado
    model: t.model,
    state: t.state, // fila | rodando | ok | erro
    position,
    stage: rec && rec.state === 'running' ? rec.stage : null,
    createdAt: t.createdAt,
    startedAt: t.startedAt || null,
    endedAt: t.endedAt || null,
    answer: t.answer,
    error: t.error,
    ai: t.ai,
    json: t.json,
    recId: t.recId,
  };
}

async function startPromptTest(body, models) {
  const key = String(body.key || '');
  const def = prompts.check(key, body.text);
  // a persona sozinha não é uma tarefa: o teste dela usa o prompt de um comando
  const isPersona = key === prompts.PERSONA;
  const task = isPersona ? prompts.info(String(body.command || 'pesquisa')) : def;
  if (isPersona && !task.persona) throw new Error(`o ${task.label} não usa a persona do bot`);
  const sample = String(body.sample || '').trim();
  if (!sample) throw new Error('escreva a mensagem de exemplo do teste');
  if (sample.length > MAX_SAMPLE) throw new Error(`a mensagem de exemplo passou de ${MAX_SAMPLE} caracteres`);
  const model = String(body.model || config.ai.model || '').trim();
  if (!model) throw new Error('escolha um modelo para o teste');
  if (!models.includes(model)) throw new Error(`o modelo "${model}" não existe no servidor de IA`);
  if ([...promptTests.values()].some((t) => t.state === 'fila' || t.state === 'rodando')) {
    throw Object.assign(new Error('já tem um teste na fila; espere ele terminar'), { status: 409 });
  }
  const test = { id: ++testSeq, key, command: isPersona ? task.key : null, model, state: 'fila', createdAt: Date.now(), answer: '', error: '', ai: null, json: null, recId: null };
  promptTests.set(test.id, test);
  for (const old of [...promptTests.keys()].slice(0, -10)) promptTests.delete(old); // guarda os 10 últimos

  const systemPrompt = prompts.system(task.key, isPersona ? { persona: body.text } : { task: body.text });
  const label = isPersona ? `${def.label} no ${task.label}` : def.label;
  const other = model !== config.ai.model ? ` com ${model}` : '';
  console.log(`🧪 Painel: testando o prompt: ${label}${other}`);
  tasks
    .track({ command: 'teste de prompt', args: `${label}${other}`, user: 'painel', system: true }, () => {
      test.recId = tasks.current().id;
      return queue.enqueue(() => {
        test.state = 'rodando';
        test.startedAt = Date.now();
        // o !Pesquisa tem um caminho próprio (busca na internet ou conferência da memória): o teste segue o mesmo
        if (task.key === 'pesquisa') return answerQuestion(sample, { systemPrompt, model });
        return ai.askAI(sample, { ...task.ask, systemPrompt, model });
      });
    })
    .then(
      (answer) => {
        test.state = 'ok';
        test.answer = String(answer || '');
        test.json = prompts.checkAnswer(task.key, test.answer);
      },
      (err) => {
        test.state = 'erro';
        test.error = err.message;
      }
    )
    .finally(() => {
      test.endedAt = Date.now();
      const rec = test.recId ? tasks.get(test.recId) : null;
      test.ai = rec ? rec.ai : null;
      console.log(`🧪 Painel: teste (${label}) ${test.state === 'ok' ? 'pronto' : `falhou (${test.error})`}`);
    });
  return test;
}

// ===== Conectores =====
async function buildConnectors() {
  const options = settings.describe();
  const names = new Map(settings.COMMANDS.map(([key, , fallback, group]) => [group, options[key].value || fallback]));
  const all = await cached('groups', 60000, listGroups);
  const answers = new Set(config.groups.map((g) => g.toLowerCase()));
  return {
    connectors: connectors.list().map((c) => ({ ...c, usedBy: c.usedBy.map((k) => names.get(k) || k) })),
    maxTools: connectors.MAX_USE, // ferramentas ligadas ao mesmo tempo, somando os serviços
    // só os grupos em que o bot responde
    groups: { ...all, groups: (all.groups || []).filter((g) => !answers.size || answers.has(g.id.toLowerCase())) },
  };
}

/** Teste de um serviço MCP: que ferramenta a IA escolhe para a pergunta e o que ela traz. Usa a GPU, então entra na fila. */
async function testService(id, name, query) {
  const result = await tasks.track({ command: 'teste de conector', args: name, user: 'painel', system: true }, () => queue.enqueue(() => tryService(query, id)));
  return { picked: result ? { title: result.title, args: result.args, text: result.text.slice(0, 700), failed: result.failed } : null };
}

function updateConnector(body) {
  const { id } = body;
  const changes = {};
  for (const k of ['on', 'key', 'groups', 'tools']) if (body[k] !== undefined) changes[k] = body[k];
  if (Array.isArray(changes.groups) && !changes.groups.every((g) => GROUP_ID_RE.test(String(g)))) throw new Error('tem um grupo com ID inválido');
  if (!Object.keys(changes).length) throw new Error('nada para mudar');
  const { name } = connectors.info(String(id || ''));
  console.log(`🔌 Painel: conector ${name}: ${connectors.update(id, changes).join(', ')}`);
}

// ===== Validação do que vem do painel =====
const COMMAND_NAME_RE = /^![\p{L}\p{N}_-]{2,24}$/u;
const COMMAND_KEYS = new Set(settings.COMMANDS.map(([key]) => key));
// grafias extras que alguns comandos aceitam: nenhum nome novo pode roubar uma delas
const FIXED_ALIASES = ['!vote', '!voto', '!sticker', '!música', '!vídeo', '!dólar', '!decisao', '!horoscopo'];
// [mínimo, máximo, nome para a mensagem de erro]
const NUMBER_LIMITS = {
  SEG10_WINDOW_SEC: [3, 300, 'tempo do !10seg (segundos)'],
  QUIZ_WINDOW_SEC: [5, 600, 'tempo do !Quiz (segundos)'],
  VOTACAO_WINDOW_SEC: [10, 3600, 'tempo da !Votação (segundos)'],
  IMPOSTOR_WINDOW_SEC: [10, 600, 'tempo do !Impostor (segundos)'],
  RESUMO_MAX_MESSAGES: [20, 1000, 'mensagens lidas pelo !Resumo'],
  HISTORIA_MAX_MESSAGES: [100, 5000, 'mensagens lidas pelo !Top10 e pelo !QuemDisse'],
  AI_TIMEOUT_MS: [5000, 900000, 'tempo máximo de espera pela IA (ms)'],
  GALERIA_DIAS: [0, 90, 'dias na galeria'],
};

/** Os nomes de comando depois das mudanças: dois comandos não podem ter o mesmo nome. */
function checkCommandNames(changes) {
  const seen = new Map();
  for (const [key, field, fallback] of settings.COMMANDS) {
    let name;
    if (typeof changes[key] === 'string') name = changes[key].trim().toLowerCase();
    else if (changes[key] === null) name = (String(process.env[key] || '').trim() || fallback).toLowerCase();
    else name = config[field];
    if (FIXED_ALIASES.includes(name)) throw new Error(`o nome ${name} já é usado por outro comando`);
    if (seen.has(name)) throw new Error(`dois comandos ficariam com o mesmo nome (${name})`);
    seen.set(name, key);
  }
}

/** ctx.serverModels: os modelos do servidor de IA, para conferir o AI_MODEL (o POST busca antes). */
function validate(key, raw, ctx = {}) {
  const value = String(raw).trim();
  const items = value ? value.split(',').map((s) => s.trim()).filter(Boolean) : [];
  switch (key) {
    case 'ALLOWED_GROUPS':
      for (const id of items) if (!GROUP_ID_RE.test(id)) throw new Error(`"${id}" não é um ID de grupo (termina em @g.us ou @tg)`);
      return;
    case 'GROUP_COMMANDS': {
      const valid = new Set(['all', ...GROUP_COMMAND_DEFS.map(([k]) => k)]);
      for (const entry of value.split(';').map((s) => s.trim()).filter(Boolean)) {
        const idx = entry.indexOf(':');
        const id = idx > 0 ? entry.slice(0, idx).trim() : '';
        if (!GROUP_ID_RE.test(id)) throw new Error(`comandos por grupo: "${entry.slice(0, 60)}" não começa com um ID de grupo`);
        for (const cmd of entry.slice(idx + 1).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) {
          if (!valid.has(cmd)) throw new Error(`comandos por grupo: "${cmd}" não é um comando conhecido`);
        }
      }
      return;
    }
    case 'ADMIN_IDS':
      for (const id of items) if (!ADMIN_ID_RE.test(id)) throw new Error(`"${id}" não é um número de WhatsApp (ex.: 5511999999999) nem um ID do Telegram (ex.: 123456789@tg)`);
      return;
    case 'MAX_PER_DAY':
    case 'MAX_PENDING_PER_PERSON': {
      const max = key === 'MAX_PER_DAY' ? 10000 : 20;
      if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > max) throw new Error(`${key}: use um número de 1 a ${max}`);
      return;
    }
    case 'ALLOW_DIRECT':
    case 'WELCOME_GOODBYE':
    case 'AI_REASONING':
    case 'AI_WARMUP_AFTER_MEDIA':
    case 'VIDEO_FAST_MODE':
      if (value !== 'true' && value !== 'false') throw new Error(`${key}: use true ou false`);
      return;
    case 'AI_MODEL':
      if (!/^[\w.:@/-]{1,120}$/.test(value)) throw new Error('escolha um modelo de texto');
      if (ctx.serverModels && !ctx.serverModels.includes(value)) {
        throw new Error(`o modelo "${value}" não existe no servidor de IA`);
      }
      return;
    case 'AI_MAX_TOKENS':
      if (!/^\d+$/.test(value) || Number(value) < 64 || Number(value) > 32768) {
        throw new Error('teto de tokens: use um número de 64 a 32768');
      }
      return;
    case 'AI_TEMPERATURE': {
      const n = Number(value.replace(',', '.'));
      if (!/^\d+([.,]\d+)?$/.test(value) || n < 0 || n > 2) throw new Error('temperatura: use um número de 0 a 2 (ex.: 0.7)');
      return;
    }
    case 'IMAGE_MODEL':
    case 'IMAGE_ASPECT_RATIO':
    case 'MUSIC_MODEL':
    case 'MUSICA_DURATION_SEC':
    case 'VIDEO_FORMAT':
    case 'VIDEO_DURATION_SEC':
    case 'VIDEO_PHOTO_MODEL':
      if (!MEDIA_CHOICES[key].some((c) => c.value === value)) throw new Error(`${key}: "${value}" não é uma das opções`);
      return;
    case 'PIX_KEY':
      if (value.length > 140 || /[\u0000-\u001f]/.test(value)) throw new Error('chave Pix: até 140 caracteres, numa linha só');
      return;
    case 'VERBOSE':
    case 'ALERT_TELEGRAM':
    case 'ALERT_MAC':
      if (value !== 'true' && value !== 'false') throw new Error(`${key}: use true ou false`);
      return;
    case 'ALERT_WHATSAPP':
      if (!['off', 'bot', 'admins'].includes(value)) throw new Error('avisos no WhatsApp: escolha uma das opções');
      return;
    default:
      if (NUMBER_LIMITS[key]) {
        const [min, max, label] = NUMBER_LIMITS[key];
        if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) {
          throw new Error(`${label}: use um número de ${min} a ${max}`);
        }
        return;
      }
      if (COMMAND_KEYS.has(key)) {
        if (!COMMAND_NAME_RE.test(value)) {
          throw new Error(`"${value.slice(0, 30)}" não serve como nome de comando: comece com ! e use de 2 a 24 letras ou números, sem espaço`);
        }
        return;
      }
      throw new Error(`opção desconhecida: ${key}`);
  }
}

function describeChange(key, value) {
  if (value === null) return `${key} voltou ao valor do .env`;
  if (key === 'ALLOWED_GROUPS') return `grupos permitidos: ${value ? `${value.split(',').length} grupo(s)` : 'todos'}`;
  if (key === 'GROUP_COMMANDS') return `comandos por grupo: ${value ? `${value.split(';').length} grupo(s) com regra` : 'sem regras'}`;
  if (key === 'ADMIN_IDS') return `admins: ${value ? `${value.split(',').length} número(s)` : 'só o dono do bot'}`;
  if (key === 'AI_MODEL') return `modelo de texto → ${value}`;
  if (key === 'MUSICA_DURATION_SEC' && !value) return `${key} → automática`;
  if (key === 'PIX_KEY') return value ? 'chave Pix alterada' : 'chave Pix apagada';
  const cmd = settings.COMMANDS.find(([k]) => k === key);
  if (cmd) return `o comando ${cmd[2]} agora se chama ${value}`;
  return `${key} → ${value}`;
}

// ===== Login (só quando há PAINEL_SENHA) =====
const loginFails = new Map(); // ip → { count, first, until }

function loggedIn(req) {
  if (!config.painel.password) return true;
  const token = readCookies(req)[COOKIE];
  return !!token && sameSecret(token, sessionToken(config.painel.password));
}

async function handleLogin(req, res) {
  const ip = req.socket.remoteAddress || '?';
  const now = Date.now();
  let fail = loginFails.get(ip);
  if (fail && fail.until > now) return send(res, 429, { error: 'muitas tentativas; espere um minuto' });
  // bloqueio vencido ou tentativas antigas (10 min): recomeça a contagem
  if (!fail || (fail.until && fail.until <= now) || now - fail.first > 10 * 60 * 1000) fail = { count: 0, first: now, until: 0 };
  const body = await readJson(req);
  if (!config.painel.password || !sameSecret(body.password || '', config.painel.password)) {
    fail.count += 1;
    if (fail.count >= 5) fail.until = now + 60000; // 5 erradas seguidas: 1 minuto sem tentar
    loginFails.set(ip, fail);
    console.warn(`🔒 Painel: senha errada (de ${ip})`);
    return send(res, 401, { error: 'senha errada' });
  }
  loginFails.delete(ip);
  const cookie = `${COOKIE}=${sessionToken(config.painel.password)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${30 * 24 * 3600}`;
  return send(res, 200, { ok: true }, undefined, { 'Set-Cookie': cookie });
}

// ===== Rotas =====
async function handle(req, res) {
  const url = parseUrl(req.url);
  if (!url) return send(res, 400, { error: 'endereço inválido' });
  const { pathname } = url;

  // sem senha, o painel só vale para o próprio Mac: outro nome no Host = página maliciosa
  // tentando se passar pelo painel (DNS rebinding)
  if (!config.painel.password) {
    const hostname = String(req.headers.host || '').replace(/:\d+$/, '');
    if (!isLoopback(hostname)) return send(res, 403, 'Painel só abre como http://localhost', 'text/plain; charset=utf-8');
  }

  if (req.method === 'POST') {
    const origin = req.headers.origin;
    if (origin && origin !== `http://${req.headers.host}`) return send(res, 403, { error: 'origem não permitida' });
    if (req.headers['x-painel'] !== '1' || !/^application\/json/.test(req.headers['content-type'] || '')) {
      return send(res, 400, { error: 'pedido sem o cabeçalho do painel' });
    }
  }

  if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    return send(res, 200, fs.readFileSync(PAGE_FILE, 'utf8'), 'text/html; charset=utf-8');
  }
  if (req.method === 'GET' && pathname === '/api/sessao') {
    return send(res, 200, { passwordRequired: !!config.painel.password, loggedIn: loggedIn(req), version: pkg.version });
  }
  if (req.method === 'POST' && pathname === '/api/login') return handleLogin(req, res);
  if (req.method === 'POST' && pathname === '/api/sair') {
    return send(res, 200, { ok: true }, undefined, { 'Set-Cookie': `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` });
  }

  if (!pathname.startsWith('/api/')) return send(res, 404, 'Não encontrado', 'text/plain; charset=utf-8');
  if (!loggedIn(req)) return send(res, 401, { error: 'entre com a senha do painel' });

  if (req.method === 'GET' && pathname === '/api/estado') return send(res, 200, await buildState());
  if (req.method === 'GET' && pathname === '/api/historico') {
    const limit = Math.min(300, Math.max(1, parseInt(url.searchParams.get('limite') || '300', 10) || 300));
    return send(res, 200, { now: Date.now(), records: tasks.list(limit) });
  }
  if (req.method === 'GET' && pathname === '/api/tarefa') {
    const rec = tasks.get(url.searchParams.get('id'));
    return rec ? send(res, 200, { now: Date.now(), record: rec }) : send(res, 404, { error: 'tarefa não encontrada' });
  }
  if (req.method === 'GET' && pathname === '/api/logs') {
    const after = parseInt(url.searchParams.get('desde') || '0', 10) || 0;
    return send(res, 200, logBuffer.since(after, 1000));
  }
  if (req.method === 'GET' && pathname === '/api/config') {
    return send(res, 200, await buildConfig(url.searchParams.get('atualizar') === '1'));
  }
  if (req.method === 'POST' && pathname === '/api/config') {
    const body = await readJson(req);
    const changes = body && typeof body.changes === 'object' && body.changes ? body.changes : {};
    const ctx = {};
    if (typeof changes.AI_MODEL === 'string') {
      const list = await textModels();
      if (!list.ok) return send(res, 400, { error: `não consegui confirmar o modelo no servidor de IA (${list.error})` });
      ctx.serverModels = list.models.map((m) => m.id);
    }
    let keys;
    try {
      const modelBefore = config.ai.model;
      if (Object.keys(changes).some((k) => COMMAND_KEYS.has(k))) checkCommandNames(changes);
      keys = settings.update(config, changes, (key, value) => validate(key, value, ctx));
      for (const key of keys) console.log(`⚙️  Painel: ${describeChange(key, changes[key])}`);
      if (config.ai.model !== modelBefore) ctx.preloading = preloadTextModel();
      if (keys.includes('GALERIA_DIAS')) gallery.prune();
    } catch (err) {
      return send(res, 400, { error: err.message });
    }
    if (body.view === 'modelos') return send(res, 200, { ...(await buildModels()), preloading: !!ctx.preloading });
    if (body.view === 'jogos') return send(res, 200, await buildGames());
    if (body.view === 'avisos') return send(res, 200, buildAlerts());
    if (body.view === 'galeria') return send(res, 200, buildGallery());
    return send(res, 200, await buildConfig());
  }
  if (req.method === 'GET' && pathname === '/api/conectores') return send(res, 200, await buildConnectors());
  if (req.method === 'POST' && pathname === '/api/conectores') {
    try {
      updateConnector((await readJson(req)) || {});
    } catch (err) {
      return send(res, err.status || 400, { error: err.message });
    }
    return send(res, 200, await buildConnectors());
  }
  if (req.method === 'POST' && pathname === '/api/conectores/testar') {
    const body = (await readJson(req)) || {};
    const query = String(body.query || '').trim().slice(0, 300);
    if (!query) return send(res, 400, { error: 'escreva o que buscar no teste' });
    try {
      const { name, mcp } = connectors.info(String(body.id || ''));
      console.log(`🧪 Painel: testando o conector ${name}`);
      if (mcp) return send(res, 200, { ...(await testService(body.id, name, query)), ...(await buildConnectors()) });
      const found = await connectors.call(body.id, 'buscar', { query });
      return send(res, 200, { ...(await buildConnectors()), found });
    } catch (err) {
      return send(res, 400, { error: err.message });
    }
  }
  // serviços MCP: adicionar pelo endereço, atualizar a lista de ferramentas e remover
  if (req.method === 'POST' && ['/api/conectores/adicionar', '/api/conectores/atualizar', '/api/conectores/remover'].includes(pathname)) {
    const body = (await readJson(req)) || {};
    const id = String(body.id || '');
    try {
      if (pathname.endsWith('adicionar')) {
        const added = await connectors.addService(body);
        console.log(`🔌 Painel: serviço ${connectors.info(added).name} adicionado (desligado)`);
        return send(res, 200, { ...(await buildConnectors()), added });
      }
      if (pathname.endsWith('atualizar')) {
        await connectors.refreshService(id);
        console.log(`🔌 Painel: ferramentas do serviço ${connectors.info(id).name} atualizadas`);
      } else {
        console.log(`🔌 Painel: serviço ${connectors.removeService(id)} removido`);
      }
      return send(res, 200, await buildConnectors());
    } catch (err) {
      return send(res, 400, { error: err.message });
    }
  }
  if (req.method === 'GET' && pathname === '/api/modelos') return send(res, 200, await buildModels());
  if (req.method === 'GET' && pathname === '/api/prompts') {
    return send(res, 200, { prompts: prompts.list(), maxLength: prompts.MAX_LENGTH, model: config.ai.model });
  }
  if (req.method === 'POST' && pathname === '/api/prompts') {
    const body = await readJson(req);
    const key = String((body && body.key) || '');
    const text = body && body.text === null ? null : body && body.text;
    try {
      const def = prompts.info(key);
      const result = prompts.update(key, text);
      const back = def.env && process.env[def.env] ? 'voltou ao .env' : 'voltou ao padrão';
      console.log(`✍️  Painel: prompt ${def.label} ${result === 'alterado' ? `alterado (${text.trim().length} caracteres)` : back}`);
    } catch (err) {
      return send(res, 400, { error: err.message });
    }
    return send(res, 200, { prompts: prompts.list(), maxLength: prompts.MAX_LENGTH, model: config.ai.model });
  }
  if (req.method === 'POST' && pathname === '/api/prompts/testar') {
    const body = (await readJson(req)) || {};
    const list = await textModels();
    if (!list.ok) return send(res, 400, { error: `servidor de IA fora do ar (${list.error})` });
    try {
      const test = await startPromptTest(body, list.models.map((m) => m.id));
      return send(res, 200, { test: testView(test) });
    } catch (err) {
      return send(res, err.status || 400, { error: err.message });
    }
  }
  if (req.method === 'GET' && pathname === '/api/prompts/teste') {
    const test = promptTests.get(Number(url.searchParams.get('id')));
    return test ? send(res, 200, { now: Date.now(), test: testView(test) }) : send(res, 404, { error: 'teste não encontrado' });
  }
  if (req.method === 'POST' && pathname === '/api/controle') {
    try {
      return send(res, 200, { ok: true, message: await control(await readJson(req)) });
    } catch (err) {
      return send(res, err.status || 400, { error: err.message });
    }
  }
  if (req.method === 'GET' && pathname === '/api/jogos') return send(res, 200, await buildGames());
  if (req.method === 'POST' && pathname === '/api/jogos/encerrar') {
    const body = await readJson(req);
    const jid = String((body && body.chatJid) || '');
    const ended = await jogos.finishNow(jid);
    if (!ended) return send(res, 409, { error: 'esse jogo já tinha acabado' });
    console.log('🏁 Painel: jogo encerrado');
    return send(res, 200, await buildGames());
  }
  if (req.method === 'GET' && pathname === '/api/estatisticas') {
    const days = Math.min(120, Math.max(1, parseInt(url.searchParams.get('dias') || '30', 10) || 30));
    return send(res, 200, { now: Date.now(), ...stats.range(days) });
  }
  if (req.method === 'GET' && pathname === '/api/galeria') return send(res, 200, buildGallery());
  if (req.method === 'GET' && pathname === '/api/galeria/arquivo') {
    return sendGalleryFile(req, res, url.searchParams.get('id'), url.searchParams.get('baixar') === '1');
  }
  if (req.method === 'POST' && pathname === '/api/galeria/apagar') {
    const body = (await readJson(req)) || {};
    if (body.all === true) {
      const n = gallery.clear();
      console.log(`🗑️  Painel: galeria apagada (${n} item(ns))`);
    } else if (!gallery.remove(body.id)) {
      return send(res, 404, { error: 'esse item não está mais na galeria' });
    }
    return send(res, 200, buildGallery());
  }
  if (req.method === 'GET' && pathname === '/api/avisos') return send(res, 200, buildAlerts());
  if (req.method === 'POST' && pathname === '/api/avisos/testar') {
    try {
      const result = await health.test();
      console.log(`🔔 Painel: aviso de teste (${result.whatsapp})`);
      return send(res, 200, { ...buildAlerts(), test: result });
    } catch (err) {
      return send(res, 400, { error: err.message });
    }
  }
  if (req.method === 'POST' && pathname === '/api/cota/zerar') {
    const body = await readJson(req);
    const id = String((body && body.id) || '');
    if (!id) return send(res, 400, { error: 'falta a pessoa' });
    const had = rateLimiter.resetToday(id);
    if (had) console.log(`⚙️  Painel: cota de hoje zerada para ${historiaFile.cachedName(id) || id}`);
    return send(res, 200, await buildConfig());
  }
  return send(res, 404, { error: 'rota desconhecida' });
}

/** Abre o painel (uma vez, em createBot). Nunca derruba o bot: se não abrir, só avisa. */
function startPainel(client, guard = null) {
  waClient = client;
  waGuard = guard;
  const { port, host, password } = config.painel;
  if (!port) {
    console.log('ℹ️  Painel desligado (PAINEL_PORT=0).');
    return null;
  }
  if (!isLoopback(host) && !password) {
    console.warn(
      `⚠️  Painel não abriu: com PAINEL_HOST=${host} ele fica acessível fora do Mac, então defina PAINEL_SENHA no .env.`
    );
    return null;
  }
  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (!res.headersSent) {
        send(res, err.status || 500, { error: err.status ? err.message : 'erro interno do painel' }, undefined, { Connection: 'close' });
      }
      if (!err.status) console.warn(`⚠️  Painel: ${err.message}`);
    });
  });
  server.on('error', (err) => {
    const why = err.code === 'EADDRINUSE' ? `a porta ${port} já está em uso (outro bot aberto?)` : err.message;
    console.warn(`⚠️  Painel não abriu: ${why}. O bot segue funcionando sem ele.`);
  });
  server.listen(port, host, () => {
    const shown = isLoopback(host) ? 'localhost' : host === '0.0.0.0' || host === '::' ? os.hostname() : host;
    console.log(`🖥️  Painel: http://${shown}:${port}${password ? ' (com senha)' : ' (só neste Mac)'}`);
    serverStats.start();
    sampleHardware();
    setInterval(sampleHardware, HW_EVERY_MS).unref();
  });
  if (server.unref) server.unref();
  return server;
}

module.exports = { startPainel, __test: { validate, isLoopback, handle } };
