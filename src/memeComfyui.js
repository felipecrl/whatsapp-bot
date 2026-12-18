/**
 * 🖥️ Provider de imagens via ComfyUI (Flux) — PC Windows (RTX 4090) via Tailscale.
 *
 * O bot (Mac) usa a API HTTP do ComfyUI:
 *   POST /prompt          → enfileira o workflow do Flux
 *   GET  /history/{id}    → aguarda a conclusão
 *   GET  /view            → baixa o PNG gerado
 *   POST /upload/image    → (img2img) envia a foto base
 *
 * Sem dependências externas: fetch nativo do Node (Node 18+).
 * Se o Windows estiver offline, o !Meme falha com uma mensagem clara (sem fallback local).
 */
const fs = require('fs');
const path = require('path');
const config = require('./config');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

/** Check rápido de disponibilidade (timeout de 3s) — decide o provider. */
async function isAvailable() {
  try {
    const { ok } = await httpJSON(`${config.comfyui.baseUrl}/system_stats`, {}, 3000);
    return ok;
  } catch {
    return false;
  }
}

/** Envia a foto base (modo img2img). Retorna o nome do arquivo no ComfyUI. */
async function uploadImage(localPath) {
  const buf = fs.readFileSync(localPath);
  const ext = path.extname(localPath).toLowerCase();
  const mimeTypes = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.png': 'image/png',
  };
  const mime = mimeTypes[ext] || 'image/png';
  const form = new FormData();
  form.append('image', new Blob([buf], { type: mime }), path.basename(localPath));
  form.append('overwrite', 'true');
  form.append('subfolder', '');
  form.append('type', 'input');
  const res = await fetch(`${config.comfyui.baseUrl}/upload/image`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`falha ao enviar a foto ao ComfyUI (HTTP ${res.status})`);
  const data = await res.json();
  if (!data || !data.name) throw new Error('ComfyUI não retornou o nome do arquivo enviado');
  return data.name;
}

/** Workflow do Flux (txt2img ou img2img) no formato de API do ComfyUI. */
function buildWorkflow({ prompt, width, height, steps, denoise, seed, uploadedImage }) {
  const c = config.comfyui;
  const wf = {
    unet: { class_type: 'UNETLoader', inputs: { unet_name: c.unetName, weight_dtype: c.weightDtype } },
    clip: {
      class_type: 'DualCLIPLoader',
      inputs: { clip_name1: c.t5Name, clip_name2: c.clipLName, type: 'flux' },
    },
    vae: { class_type: 'VAELoader', inputs: { vae_name: c.vaeName } },
    posBase: { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['clip', 0] } },
    neg: { class_type: 'CLIPTextEncode', inputs: { text: '', clip: ['clip', 0] } },
    // Flux dev: a guidance vai na conditioning (estilo novo do ComfyUI 0.49)
    pos: { class_type: 'FluxGuidance', inputs: { conditioning: ['posBase', 0], guidance: 3.5 } },
    k: {
      class_type: 'KSampler',
      inputs: {
        seed,
        steps,
        cfg: 1.0, // Flux dev usa guidance destilado — cfg ~1 é o padrão
        sampler_name: 'euler',
        scheduler: 'beta',
        denoise,
        model: ['unet', 0],
        positive: ['pos', 0],
        negative: ['neg', 0],
        latent_image: uploadedImage ? ['enc', 0] : ['latent', 0],
      },
    },
    dec: { class_type: 'VAEDecode', inputs: { samples: ['k', 0], vae: ['vae', 0] } },
    save: { class_type: 'SaveImage', inputs: { filename_prefix: 'botmeme', images: ['dec', 0] } },
  };
  if (uploadedImage) {
    wf.load = { class_type: 'LoadImage', inputs: { image: uploadedImage, upload: 'image' } };
    wf.enc = { class_type: 'VAEEncode', inputs: { pixels: ['load', 0], vae: ['vae', 0] } };
  } else {
    wf.latent = { class_type: 'EmptyLatentImage', inputs: { width, height, batch_size: 1 } };
  }
  return wf;
}

/**
 * Gera uma imagem via ComfyUI. Resolve com o caminho local do PNG (outputPath).
 * @param {object} o
 * @param {string} o.prompt             prompt em inglês
 * @param {number} o.width              ex.: 1024
 * @param {number} o.height             ex.: 1024
 * @param {number} o.steps              ex.: 20
 * @param {number} o.denoise            1.0 (txt2img) ou 0.35 (img2img — segue a foto, mantém o rosto)
 * @param {string|null} o.localImagePath foto base (opcional)
 * @param {string} o.outputPath         destino local do PNG final
 */
async function generate({ prompt, width, height, steps, denoise, localImagePath = null, outputPath }) {
  const seed = Math.floor(Math.random() * 1e15);
  let uploadedImage = null;
  if (localImagePath) uploadedImage = await uploadImage(localImagePath);

  const { ok, status, body } = await httpJSON(
    `${config.comfyui.baseUrl}/prompt`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: buildWorkflow({ prompt, width, height, steps, denoise, seed, uploadedImage }),
        client_id: 'whatsapp-bot',
      }),
    },
    15000
  );
  if (!ok) throw new Error(`ComfyUI recusou o job (HTTP ${status}): ${JSON.stringify(body).slice(0, 300)}`);
  const promptId = body && body.prompt_id;
  if (!promptId) throw new Error('ComfyUI não retornou prompt_id');

  // Aguarda a conclusão (poll no histórico)
  const deadline = Date.now() + config.comfyui.timeoutMs;
  let entry = null;
  while (Date.now() < deadline) {
    await sleep(1500);
    const h = await httpJSON(`${config.comfyui.baseUrl}/history/${promptId}`, {}, 10000).catch(() => ({ ok: false, body: null }));
    entry = h.ok && h.body ? h.body[promptId] : null;
    if (entry && entry.status && entry.status.status_str === 'error') {
      const msgs = (entry.status.messages || []).find((m) => m && m[0] === 'execution_error');
      const detalhe = msgs && msgs[1] ? msgs[1].exception_message || JSON.stringify(msgs[1]).slice(0, 200) : 'erro interno';
      throw new Error(`ComfyUI falhou na geração: ${detalhe}`);
    }
    if (entry && entry.outputs && Object.keys(entry.outputs).length > 0) break;
  }
  if (!entry || !entry.outputs || Object.keys(entry.outputs).length === 0) {
    throw new Error('timeout aguardando o ComfyUI terminar a imagem');
  }

  // Acha a imagem de saída
  let img = null;
  for (const out of Object.values(entry.outputs)) {
    if (out && Array.isArray(out.images) && out.images.length) { img = out.images[0]; break; }
  }
  if (!img) throw new Error('ComfyUI terminou, mas não há imagem de saída');

  // Baixa o PNG
  const viewUrl =
    `${config.comfyui.baseUrl}/view?filename=${encodeURIComponent(img.filename)}` +
    `&subfolder=${encodeURIComponent(img.subfolder || '')}&type=${encodeURIComponent(img.type || 'output')}`;
  const res = await fetch(viewUrl, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`falha ao baixar a imagem do ComfyUI (HTTP ${res.status})`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (!bytes.length) throw new Error('ComfyUI retornou uma imagem vazia');
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, bytes);
  return outputPath;
}

/**
 * Libera a memória do ComfyUI (VRAM + RAM) após a geração.
 *
 * O ComfyUI mantém os pesos do Flux em RAM mesmo depois do job — sem este
 * "free", a máquina Windows não tem memória para o Ollama recarregar o
 * modelo de texto. `unload: true` libera a VRAM; `ram: true` libera a RAM.
 * Falha de forma silenciosa (log) — nunca derruba o fluxo do meme.
 */
async function freeMemory() {
  try {
    const { ok, status } = await httpJSON(
      `${config.comfyui.baseUrl}/free`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ unload: true, ram: true }),
      },
      15000
    );
    if (ok) {
      console.log('🧹 ComfyUI: memória liberada (VRAM + RAM)');
    } else {
      console.log(`⚠️  ComfyUI free: HTTP ${status} — seguindo mesmo assim`);
    }
  } catch (e) {
    console.log(`⚠️  ComfyUI free falhou (${e.message}) — seguindo mesmo assim`);
  }
}

module.exports = { generate, isAvailable, freeMemory };
