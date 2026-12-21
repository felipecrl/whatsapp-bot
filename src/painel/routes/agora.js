'use strict';
/** Abas Agora, Histórico, Logs e Estatísticas: tudo que só mostra o que o bot está fazendo. */
const QRCode = require('qrcode-terminal/vendor/QRCode');
const QRErrorCorrectLevel = require('qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel');

const ai = require('../../services/ai');
const aiServices = require('../../core/aiServices');
const comfy = require('../../services/comfyuiClient');
const config = require('../../config');
const jogos = require('../../games/jogos');
const botStatus = require('../../core/botStatus');
const health = require('../../core/health');
const logBuffer = require('../../core/logBuffer');
const stats = require('../../core/stats');
const tasks = require('../../core/tasks');
const pkg = require('../../../package.json');
const { comfyStatus, hardwareView, noteHardware } = require('../hardware');
const { refuse } = require('../http');
const { cached, hostOf } = require('../util');
const { SUPERVISED } = require('./controle');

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
      cloud: aiServices.status(config.ai.cloudModel), // { name, model, ready, why } ou null
      loaded,
      unloadAt,
      last: activity.lastResult,
      unloadedForMedia: activity.unloadedForMedia,
    },
    comfy: { server: hostOf(config.comfyui.baseUrl), ...comfyServer },
    hardware: hardwareView(),
    today: tasks.todayStats(),
    recent: tasks.list(12),
    alerts: health.snapshot().active,
    qr: qrView(),
    controls: { restart: SUPERVISED, comfyJob: comfy.currentJob() ? comfy.currentJob().recId : null },
    games: jogos.list().length,
    verbose: config.verbose,
  };
}

/** Um número da URL, dentro dos limites; `fallback` se vier vazio ou errado. */
function numberParam(query, name, fallback, max) {
  return Math.min(max, Math.max(1, parseInt(query.get(name) || '', 10) || fallback));
}

const routes = {
  'GET /api/estado': buildState,
  'GET /api/historico': ({ query }) => ({ now: Date.now(), records: tasks.list(numberParam(query, 'limite', 300, 300)) }),
  'GET /api/tarefa'({ query }) {
    const record = tasks.get(query.get('id'));
    if (!record) throw refuse(404, 'tarefa não encontrada');
    return { now: Date.now(), record };
  },
  'GET /api/logs': ({ query }) => logBuffer.since(parseInt(query.get('desde') || '0', 10) || 0, 1000),
  'GET /api/estatisticas': ({ query }) => ({ now: Date.now(), ...stats.range(numberParam(query, 'dias', 30, 120)) }),
};

module.exports = { routes };
