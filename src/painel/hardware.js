'use strict';
/** A GPU, a memória e o SSD do servidor de IA para a aba Agora: a leitura do momento e os últimos 30 min. */
const comfy = require('../services/comfyuiClient');
const serverStats = require('../core/serverStats');
const { cached } = require('./util');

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

/** Começa a guardar as amostras (com o painel no ar). */
function start() {
  serverStats.start();
  sampleHardware();
  setInterval(sampleHardware, HW_EVERY_MS).unref();
}

/** O bloco `hardware` da aba Agora. */
const hardwareView = () => ({ everyMs: HW_EVERY_MS, history: hwHistory, disk: serverStats.disk(), gpu: serverStats.gpuLoad() });

module.exports = { comfyStatus, hardwareView, noteHardware, start };
