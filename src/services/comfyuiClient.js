'use strict';

/**
 * Cliente HTTP compartilhado para a API do ComfyUI no servidor Ubuntu (via Tailscale).
 * Reutilizado por geração de imagens (!Meme/!Figurinha), vídeos (!Video) e músicas (!Musica).
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const tasks = require('../core/tasks');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WORKFLOWS_DIR = path.join(__dirname, '..', 'workflows');

function loadWorkflow(filename) {
  const raw = fs.readFileSync(path.join(WORKFLOWS_DIR, filename), 'utf8');
  return JSON.parse(raw);
}

async function httpJSON(url, options = {}, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal });
    const text = await res.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = text; }
    return { ok: res.ok, status: res.status, body };
  } finally {
    clearTimeout(t);
  }
}

/** Endereço do ComfyUI (COMFYUI_BASE_URL). */
function baseUrl() {
  return config.comfyui.baseUrl;
}

/** Check rápido de disponibilidade (timeout de 3s). */
async function isAvailable() {
  try {
    const { ok } = await httpJSON(`${baseUrl()}/system_stats`, {}, 3000);
    return ok;
  } catch {
    return false;
  }
}

/** Lança o erro padrão de "ComfyUI offline" (checar ANTES de gastar a IA no pedido). */
async function assertAvailable() {
  if (await isAvailable()) return;
  const err = new Error(
    'ComfyUI está offline. Verifique se o servidor de IA está ligado, ' +
      `o Tailscale está conectado e o ComfyUI está rodando (${baseUrl()}).`
  );
  err.code = 'COMFY_OFFLINE';
  throw err;
}

function formatGB(bytes) {
  return (Number(bytes || 0) / 1073741824).toFixed(1);
}

/**
 * Depois do /api/free: lê a VRAM a cada 400ms até ela quase toda livre, ou estável por 3
 * leituras seguidas (outro programa pode estar usando a GPU). No máximo maxMs.
 */
async function waitForVramRelease(before, maxMs = 15000) {
  const startedAt = Date.now();
  let last = before;
  let stableReads = 0;
  for (;;) {
    await new Promise((r) => setTimeout(r, 400));
    const now = await getMemoryStats();
    if (!now || now.vramFree == null) return last;
    if (now.vramTotal && now.vramFree >= now.vramTotal - 3 * 1073741824) return now; // ≤3 GB em uso
    const delta = last && last.vramFree != null ? Math.abs(now.vramFree - last.vramFree) : Infinity;
    stableReads = delta < 0.2 * 1073741824 ? stableReads + 1 : 0;
    last = now;
    if (stableReads >= 3 || Date.now() - startedAt > maxMs) return now;
  }
}

/** Lê VRAM e RAM livres/totais no servidor ComfyUI (/system_stats). */
async function getMemoryStats() {
  try {
    const { ok, body } = await httpJSON(`${baseUrl()}/system_stats`, {}, 3000);
    if (!ok || !body) return null;
    const gpu = Array.isArray(body.devices) ? body.devices[0] : null;
    const sys = body.system || null;
    return {
      vramFree: gpu ? Number(gpu.vram_free) || 0 : null,
      vramTotal: gpu ? Number(gpu.vram_total) || 0 : null,
      vramFreeGB: gpu ? formatGB(gpu.vram_free) : null,
      vramTotalGB: gpu ? formatGB(gpu.vram_total) : null,
      ramFreeGB: sys ? formatGB(sys.ram_free) : null,
      ramTotalGB: sys ? formatGB(sys.ram_total) : null,
    };
  } catch {
    return null;
  }
}

/** Libera a VRAM e a RAM do ComfyUI após a geração para a IA de texto caber depois. */
async function freeMemory(contextLabel = '') {
  const tag = contextLabel ? `ComfyUI/${contextLabel}` : 'ComfyUI';
  tasks.stage('Liberando a VRAM do ComfyUI');
  const before = await getMemoryStats();
  const startedAt = Date.now();
  try {
    const { ok, status } = await httpJSON(
      `${baseUrl()}/api/free`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ unload_models: true, free_memory: true }),
      },
      15000
    );
    if (ok) {
      // o /api/free só marca o pedido; o ComfyUI descarrega logo depois. Espera a VRAM
      // de fato voltar, para a IA de texto não subir com a GPU ainda ocupada (iria para a RAM).
      const after = await waitForVramRelease(before);
      const elapsedMs = Date.now() - startedAt;
      if (before && after && before.vramFreeGB && after.vramFreeGB) {
        console.log(
          `🧹 Swap [${tag} → livre]: memória liberada em ${elapsedMs}ms | ` +
            `VRAM livre: ${before.vramFreeGB} → ${after.vramFreeGB} GB | ` +
            `RAM livre: ${before.ramFreeGB} → ${after.ramFreeGB} GB`
        );
      } else {
        console.log(`🧹 Swap [${tag} → livre]: memória liberada em ${elapsedMs}ms (VRAM + RAM)`);
      }
    } else {
      console.log(`⚠️  ComfyUI free: HTTP ${status} — seguindo mesmo assim`);
    }
  } catch (e) {
    console.log(`⚠️  ComfyUI free falhou (${e.message}) — seguindo mesmo assim`);
  }
}

/**
 * Envia uma foto local para a pasta TEMP do ComfyUI (usada por LoadImage com o sufixo
 * " [temp]"). A temp é apagada pelo próprio ComfyUI toda vez que ele reinicia; antes as
 * fotos dos membros iam para input/ e ficavam lá para sempre.
 * Reutilizado pelo !Meme/!Figurinha (img2img) e pelo !Video com foto (imagem → vídeo).
 * Retorna o nome que o LoadImage entende ("whatsapp-bot/arquivo.jpg [temp]").
 */
async function uploadImage(localPath) {
  const ext = path.extname(localPath).toLowerCase();
  const mimeTypes = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.png': 'image/png',
    '.mp4': 'video/mp4', // 1º trecho do !Video acima de 5s
  };
  return uploadBytes(fs.readFileSync(localPath), path.basename(localPath), mimeTypes[ext] || 'image/png');
}

/** O mesmo, com a foto já na memória (o !Video com foto do ComfyUI pago). */
async function uploadBytes(buf, name, mime) {
  const form = new FormData();
  form.append('image', new Blob([buf], { type: mime }), name);
  form.append('overwrite', 'true');
  form.append('subfolder', BOT_SUBFOLDER);
  form.append('type', 'temp');
  const res = await fetch(`${baseUrl()}/upload/image`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`falha ao enviar a foto ao ComfyUI (HTTP ${res.status})`);
  const data = await res.json();
  if (!data || !data.name) throw new Error('ComfyUI não retornou o nome do arquivo enviado');
  return `${data.subfolder ? `${data.subfolder}/` : ''}${data.name} [${data.type || 'temp'}]`;
}

/** Subpasta dos arquivos do bot no ComfyUI (temp/ e output/), para achar e limpar fácil. */
const BOT_SUBFOLDER = 'whatsapp-bot';

/**
 * Ajusta o workflow para não deixar rastro no PC do ComfyUI: imagem sai por PreviewImage
 * (vai para a temp, apagada quando o ComfyUI reinicia) e vídeo/música, que não têm
 * preview no formato certo, vão para output/whatsapp-bot/ em vez de soltos em output/.
 */
function prepareWorkflowForBot(workflow) {
  const wf = JSON.parse(JSON.stringify(workflow));
  for (const node of Object.values(wf)) {
    if (!node || !node.inputs) continue;
    if ((node.class_type === 'SaveImage' || node.class_type === 'SaveImageAdvanced') && node.inputs.images) {
      node.class_type = 'PreviewImage';
      node.inputs = { images: node.inputs.images };
    } else if (typeof node.inputs.filename_prefix === 'string') {
      const base = node.inputs.filename_prefix.split(/[\\/]/).pop() || 'bot';
      node.inputs.filename_prefix = `${BOT_SUBFOLDER}/${base}`;
    }
  }
  return wf;
}

/** Procura o job na fila do ComfyUI: 'running' | 'pending' | null (não está na fila). */
async function queueState(promptId) {
  const { ok, body } = await httpJSON(`${baseUrl()}/api/queue`, {}, 10000);
  if (!ok || !body) throw new Error('fila do ComfyUI indisponível');
  const has = (list) => Array.isArray(list) && list.some((item) => item && item[1] === promptId);
  if (has(body.queue_running)) return 'running';
  if (has(body.queue_pending)) return 'pending';
  return null;
}

/** Tira o job da fila e interrompe se estiver rodando (best-effort). */
async function cancelPrompt(promptId) {
  const post = (url, body) =>
    httpJSON(
      `${baseUrl()}${url}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
      10000
    ).catch(() => null);
  await post('/api/queue', { delete: [promptId] });
  await post('/api/interrupt', { prompt_id: promptId }); // só interrompe se for este o job rodando
  console.warn(`🛑 ComfyUI: job ${promptId.slice(0, 8)} cancelado (falhou ou passou do tempo)`);
}

/**
 * Espera o job terminar e devolve a entrada do /api/history.
 * - o prazo (timeoutMs) conta a partir de quando o job começa a rodar, não da espera na fila
 * - ComfyUI reiniciou/perdeu o job → erro na hora (antes esperava o prazo inteiro)
 * - ComfyUI/Tailscale sem responder por 45s seguidos → erro
 */
async function waitForPrompt(promptId, timeoutMs, label = 'ComfyUI') {
  const POLL_MS = 1500;
  const MAX_QUEUE_WAIT_MS = 10 * 60 * 1000; // jobs de fora do bot na frente (ex.: alguém usando a UI)
  const NET_DOWN_MS = 45000;
  const submittedAt = Date.now();
  let runningSince = null;
  let netFailSince = null;
  let polls = 0;

  for (;;) {
    await sleep(POLL_MS);
    polls += 1;
    try {
      const h = await httpJSON(`${baseUrl()}/api/history/${promptId}`, {}, 10000);
      const entry = h.ok && h.body ? h.body[promptId] : null;
      netFailSince = null;
      if (entry) {
        const st = entry.status || {};
        if (st.status_str === 'error') {
          const msgs = (st.messages || []).find((m) => m && m[0] === 'execution_error');
          const detalhe = msgs && msgs[1] ? msgs[1].exception_message || JSON.stringify(msgs[1]).slice(0, 200) : 'erro interno';
          const err = new Error(`ComfyUI falhou na geração: ${detalhe}`);
          err.jobGone = true;
          throw err;
        }
        if (entry.outputs && Object.keys(entry.outputs).length > 0) return entry;
        if (st.completed) {
          const err = new Error('ComfyUI terminou o job sem gerar nenhum arquivo');
          err.jobGone = true;
          throw err;
        }
      }
      // a cada ~6s confere a fila: começou a rodar? sumiu (ComfyUI reiniciou)?
      if (!entry && (polls % 4 === 0 || runningSince === null)) {
        const state = await queueState(promptId);
        if (state === 'running' && runningSince === null) {
          runningSince = Date.now();
          tasks.stage(`${label}: gerando`);
        }
        if (state === null) {
          // pode ter acabado entre as duas consultas: confere o histórico mais uma vez
          const again = await httpJSON(`${baseUrl()}/api/history/${promptId}`, {}, 10000);
          if (!(again.ok && again.body && again.body[promptId])) {
            const err = new Error('o ComfyUI reiniciou ou perdeu o job no meio da geração');
            err.jobGone = true;
            throw err;
          }
        }
      }
    } catch (err) {
      if (err.jobGone) throw err;
      // erro de rede: tolera quedas curtas do Tailscale/ComfyUI
      if (netFailSince === null) netFailSince = Date.now();
      if (Date.now() - netFailSince > NET_DOWN_MS) {
        throw new Error(`ComfyUI sem responder há ${Math.round(NET_DOWN_MS / 1000)}s (PC desligado ou Tailscale caiu?)`);
      }
    }
    const now = Date.now();
    if (runningSince !== null && now - runningSince > timeoutMs) {
      throw new Error(`timeout: o ComfyUI passou de ${Math.round(timeoutMs / 1000)}s nesta geração`);
    }
    if (runningSince === null && now - submittedAt > MAX_QUEUE_WAIT_MS + timeoutMs) {
      throw new Error('timeout aguardando o ComfyUI começar a geração (fila cheia?)');
    }
  }
}

/**
 * Enfileira um workflow na API /api/prompt, aguarda a conclusão no /api/history,
 * extrai o primeiro arquivo de `outputField` ('images' | 'audio') e baixa via /api/view.
 */
// Job do bot rodando agora no ComfyUI (o painel interrompe por aqui): { promptId, recId }
let activeJob = null;
function currentJob() {
  return activeJob;
}

/** Interrompe pelo painel o job do bot que está no ComfyUI (o pedido falha e o grupo é avisado). */
async function interruptJob(recId) {
  const job = activeJob;
  if (!job || (recId && job.recId !== Number(recId))) return false;
  job.interrupted = true;
  await cancelPrompt(job.promptId);
  return true;
}

async function runWorkflowAndDownload({
  workflow,
  outputField = 'images',
  outputNodeId = null,
  outputPath,
  timeoutMs = config.comfyui.timeoutMs,
  modelLabel = '',
}) {
  const memBefore = await getMemoryStats();
  const memSummary = memBefore && memBefore.vramFreeGB
    ? ` (VRAM livre: ${memBefore.vramFreeGB}/${memBefore.vramTotalGB} GB | RAM livre: ${memBefore.ramFreeGB}/${memBefore.ramTotalGB} GB)`
    : '';
  const modelTag = modelLabel ? ` (${modelLabel})` : '';
  console.log(`🚀 Swap → ComfyUI${modelTag}: enviando workflow${memSummary}...`);
  const stageLabel = `ComfyUI${modelTag}`;
  tasks.stage(`${stageLabel}: enviando`);
  const execStartedAt = Date.now();

  // id escolhido aqui: dá para cancelar o job mesmo se a resposta do POST se perder
  const promptId = crypto.randomUUID();
  const rec = tasks.current();
  const job = { promptId, recId: rec ? rec.id : null, interrupted: false };
  activeJob = job;
  let entry;
  try {
    const { ok, status, body } = await httpJSON(
      `${baseUrl()}/api/prompt`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: prepareWorkflowForBot(workflow), client_id: 'whatsapp-bot', prompt_id: promptId }),
      },
      15000
    );
    if (!ok) {
      const err = new Error(`ComfyUI recusou o job (HTTP ${status}): ${JSON.stringify(body).slice(0, 300)}`);
      err.jobGone = true; // nem entrou na fila
      throw err;
    }
    tasks.stage(`${stageLabel}: na fila`);
    entry = await waitForPrompt(promptId, timeoutMs, stageLabel);
  } catch (err) {
    // job que falhou/estourou o tempo não pode continuar ocupando a GPU (nem travar os próximos)
    if (!err.jobGone && !job.interrupted) await cancelPrompt(promptId);
    if (job.interrupted) throw new Error('interrompido no painel');
    throw err;
  } finally {
    if (activeJob === job) activeJob = null;
  }

  let fileMeta = null;
  if (outputNodeId && entry.outputs[outputNodeId]) {
    const arr = entry.outputs[outputNodeId][outputField];
    if (Array.isArray(arr) && arr.length) fileMeta = arr[0];
  }
  if (!fileMeta) {
    for (const out of Object.values(entry.outputs)) {
      const arr = out && out[outputField];
      if (Array.isArray(arr) && arr.length) {
        fileMeta = arr[0];
        break;
      }
    }
  }
  if (!fileMeta) throw new Error(`ComfyUI terminou, mas não há saída em "${outputField}"`);

  const execSec = ((Date.now() - execStartedAt) / 1000).toFixed(1);
  console.log(`📦 ComfyUI${modelTag}: concluído em ${execSec}s — baixando "${fileMeta.filename}"...`);
  tasks.stage('Baixando o resultado do ComfyUI');

  const viewUrl =
    `${baseUrl()}/api/view?filename=${encodeURIComponent(fileMeta.filename)}` +
    `&subfolder=${encodeURIComponent(fileMeta.subfolder || '')}&type=${encodeURIComponent(fileMeta.type || 'output')}`;
  const res = await fetch(viewUrl, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`falha ao baixar o arquivo do ComfyUI (HTTP ${res.status})`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (!bytes.length) throw new Error('ComfyUI retornou um arquivo vazio');
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, bytes);
  return outputPath;
}

/** Remove arquivos antigos (> maxAgeMs) de um diretório. */
function cleanOldFiles(dir, maxAgeMs = 24 * 60 * 60 * 1000) {
  let removed = 0;
  try {
    const now = Date.now();
    for (const f of fs.readdirSync(dir)) {
      const full = path.join(dir, f);
      try {
        const st = fs.statSync(full);
        if (st.isFile() && now - st.mtimeMs > maxAgeMs) {
          fs.unlinkSync(full);
          removed += 1;
        }
      } catch {}
    }
  } catch {}
  return removed;
}

/**
 * Para o painel: ComfyUI no ar, versão, GPU (VRAM de todo o servidor, inclusive a da IA de
 * texto) e a fila dele, separando os trabalhos do bot dos de outra pessoa (ex.: alguém na
 * interface web do ComfyUI). Nunca lança.
 */
async function getStatus() {
  try {
    const [stats, queue] = await Promise.all([
      httpJSON(`${baseUrl()}/system_stats`, {}, 3000),
      httpJSON(`${baseUrl()}/queue`, {}, 3000).catch(() => null),
    ]);
    if (!stats.ok || !stats.body) return { ok: false, error: `HTTP ${stats.status}` };
    const gpu = Array.isArray(stats.body.devices) ? stats.body.devices[0] : null;
    const sys = stats.body.system || {};
    const fromBot = (item) => !!(item && item[3] && item[3].client_id === 'whatsapp-bot');
    const count = (list) => {
      const arr = Array.isArray(list) ? list : [];
      return { bot: arr.filter(fromBot).length, others: arr.filter((i) => !fromBot(i)).length };
    };
    return {
      ok: true,
      version: sys.comfyui_version || null,
      gpu: gpu
        ? {
            // "cuda:0 NVIDIA GeForce RTX 4090 : cudaMallocAsync" → "NVIDIA GeForce RTX 4090"
            name: String(gpu.name || '').replace(/^cuda:\d+\s*/, '').replace(/\s*:.*$/, ''),
            vramTotal: Number(gpu.vram_total) || 0,
            vramFree: Number(gpu.vram_free) || 0,
            // reservada pelo PyTorch do ComfyUI; o resto da VRAM em uso é a IA de texto e os contextos CUDA
            vramComfy: Number(gpu.torch_vram_total) || 0,
          }
        : null,
      ram: { total: Number(sys.ram_total) || 0, free: Number(sys.ram_free) || 0 },
      queue: queue && queue.ok && queue.body
        ? { running: count(queue.body.queue_running), pending: count(queue.body.queue_pending) }
        : null,
    };
  } catch (e) {
    if (e.name === 'AbortError') return { ok: false, error: 'sem resposta em 3s (servidor desligado?)' };
    const code = e.cause && e.cause.code;
    // recusada = o servidor está ligado e o ComfyUI não está rodando
    return { ok: false, error: code ? `sem conexão (${code})` : e.message, refused: code === 'ECONNREFUSED' };
  }
}

module.exports = {
  getStatus,
  loadWorkflow,
  httpJSON,
  baseUrl,
  isAvailable,
  assertAvailable,
  freeMemory,
  currentJob,
  interruptJob,
  uploadImage,
  uploadBytes,
  BOT_SUBFOLDER,
  __prepareWorkflowForBot: prepareWorkflowForBot, // para testes
  runWorkflowAndDownload,
  cleanOldFiles,
};
