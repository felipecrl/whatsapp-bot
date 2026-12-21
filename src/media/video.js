const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const config = require('../config');
const comfy = require('../services/comfyuiClient');
const imageEditor = require('./memeComfyui');
const { unloadModel } = require('../services/ai');

/**
 * 🎬 Geração de vídeo via ComfyUI (PC da IA com RTX 4090, via Tailscale).
 *
 * Texto → vídeo: Wan 2.2 14B (wan2_2_14b_t2v.json)
 *   - Modo rápido (padrão): LoRA Lightning (4 passos, ~55s para 5s @ 640x640)
 *   - Modo qualidade (hq):  20 passos sem Lightning (~7 min, maior fidelidade)
 * Foto → vídeo (na proporção da foto), escolhido por VIDEO_PHOTO_MODEL (auto = 14B se instalado):
 *   - Wan 2.2 I2V 14B (wan2_2_14b_i2v.json): ≈ 832x480, rápido 4 passos (~47s) | hq 20 passos (~5,6 min)
 *   - Wan 2.2 TI2V 5B (wan2_2_5b_ti2v.json): rápido ≈ 832x480 (~1 min) | hq ≈ 1280x704 (~3 min)
 *
 * Acima de 5s: dois trechos iguais emendados (8s = 4+4, 10s = 5+5). O segundo é foto → vídeo
 * (I2V 14B) a partir dos últimos quadros do primeiro. O Wan 2.2 foi treinado com clipes de 5s:
 * 8s num clipe só leva o mesmo tempo, mas a cena volta para o começo e o 1º quadro sai estourado.
 *
 * Atenção à RAM (32 GB no PC da IA): usa dois modelos de ~13 GB, portanto
 * sempre descarregamos a IA de texto antes e liberamos o ComfyUI (/api/free) no finally.
 */

const PRESET_DIMENSIONS = {
  quadrado: { width: 640, height: 640, label: '640x640' },
  horizontal: { width: 832, height: 480, label: '832x480' },
  vertical: { width: 480, height: 832, label: '480x832' },
};

const LONG_SEC = 10; // atalho "10s"
const MAX_SINGLE_SEC = 5; // o que o Wan 2.2 faz bem num clipe só: acima disso, dois trechos emendados
const OVERLAP_FRAMES = 5; // quadros do fim do 1º trecho que o 2º recebe, para continuar o movimento

/** Garante múltiplo de 16 conforme exigido pelo Wan 2.2. */
function alignTo16(n) {
  return Math.max(256, Math.round(Number(n) / 16) * 16);
}

/**
 * Extrai atalhos opcionais do início do argumento de !Video (em qualquer ordem):
 *   hq | qualidade               -> modo qualidade (20 passos, ~7 min)
 *   (sem "pro": é "para o" em "!video pro gol..." e ligava o modo de ~7 min sem querer)
 *   rapido | rápido | fast       -> modo rápido (Lightning 4 passos, ~1 min)
 *   horizontal | landscape | 16:9 -> 832x480
 *   vertical | retrato | 9:16     -> 480x832
 *   quadrado | square | 1:1       -> 640x640
 *   10s                           -> 10 segundos (~2 min no rápido)
 */
function parseVideoOptions(rawArg) {
  let rest = String(rawArg || '').trim();
  let fastMode = config.video.fastMode;
  let orientation = config.video.format;
  let { width, height } = PRESET_DIMENSIONS[orientation] || {
    width: alignTo16(config.video.width),
    height: alignTo16(config.video.height),
  };
  let durationSec = config.video.durationSec;
  let chosen = false; // quem pediu escolheu o modo do ComfyUI (hq, rapido)

  while (rest) {
    const spaceIdx = rest.search(/\s/);
    const token = (spaceIdx === -1 ? rest : rest.slice(0, spaceIdx)).toLowerCase();
    let matched = true;

    if (token === 'hq' || token === 'qualidade') {
      fastMode = false;
      chosen = true;
    } else if (token === 'rapido' || token === 'rápido' || token === 'fast') {
      fastMode = true;
      chosen = true;
    } else if (token === 'horizontal' || token === 'landscape' || token === '16:9') {
      width = PRESET_DIMENSIONS.horizontal.width;
      height = PRESET_DIMENSIONS.horizontal.height;
      orientation = 'horizontal';
    } else if (token === 'vertical' || token === 'retrato' || token === '9:16') {
      width = PRESET_DIMENSIONS.vertical.width;
      height = PRESET_DIMENSIONS.vertical.height;
      orientation = 'vertical';
    } else if (token === 'quadrado' || token === 'square' || token === '1:1') {
      width = PRESET_DIMENSIONS.quadrado.width;
      height = PRESET_DIMENSIONS.quadrado.height;
      orientation = 'quadrado';
    } else if (token === `${LONG_SEC}s` || token === `${LONG_SEC}seg`) {
      durationSec = LONG_SEC;
    } else {
      matched = false;
    }

    if (!matched) break;
    rest = spaceIdx === -1 ? '' : rest.slice(spaceIdx).trim();
  }

  return { fastMode, width, height, orientation, durationSec, chosen, prompt: rest };
}

function buildWan22Workflow({ prompt, fastMode, width, height, durationSec, fps, seed }) {
  const wf = comfy.loadWorkflow('wan2_2_14b_t2v.json');
  wf['128:89'].inputs.text = prompt;
  // Mantemos wf['128:72'].inputs.text (negativo oficial em chinês) intacto
  wf['128:129'].inputs.value = Boolean(fastMode);
  wf['128:81'].inputs.noise_seed = seed;
  wf['128:126'].inputs.value = durationSec;
  wf['128:125'].inputs.value = fps;
  wf['128:74'].inputs.width = alignTo16(width);
  wf['128:74'].inputs.height = alignTo16(height);
  wf['80'].inputs.filename_prefix = 'botvideo';
  return wf;
}

// ===== 📸 Foto → vídeo =====
// O vídeo começa EXATAMENTE na foto enviada e anima as pessoas/objetos dela. Dois modelos:
//  - 14b: Wan 2.2 I2V 14B + LoRA Lightning (wan2_2_14b_i2v.json) — melhor qualidade;
//         mesma chave do texto→vídeo: rápido = 4 passos, hq = 20 passos sem Lightning
//  - 5b:  Wan 2.2 TI2V 5B (wan2_2_5b_ti2v.json) — reserva, se o 14B não estiver instalado
// VIDEO_PHOTO_MODEL=auto (padrão) usa o 14B assim que os 4 arquivos dele aparecem no ComfyUI.
const PHOTO_MODELS = {
  '14b': {
    files: {
      diffusion_models: [
        'wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors',
        'wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors',
      ],
      loras: [
        'wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors',
        'wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors',
      ],
    },
    align: 16, // VAE do Wan 2.1: comprime 8x e agrupa 2x2
    area: () => 832 * 480, // 480p nos dois modos (o hq ganha nos passos, não no tamanho)
  },
  '5b': {
    files: { diffusion_models: ['wan2.2_ti2v_5B_fp16.safetensors'] },
    align: 32, // VAE do Wan 2.2 5B: comprime 16x e agrupa 2x2
    area: (fastMode) => (fastMode ? 832 * 480 : 1280 * 704), // hq = resolução nativa do 5B
  },
};
const I2V_5B_FPS = 24; // o 5B roda nativo a 24 fps (o 14B usa VIDEO_FPS, padrão 16)

/** true se todos os arquivos já aparecem nas listas de modelos do ComfyUI. */
async function installedOnComfy(files) {
  for (const [folder, names] of Object.entries(files)) {
    const { ok, body } = await comfy.httpJSON(`${comfy.baseUrl()}/models/${folder}`, {}, 5000);
    if (!ok || !Array.isArray(body) || !names.every((n) => body.includes(n))) return false;
  }
  return true;
}

/** Modelo do !Video com foto: VIDEO_PHOTO_MODEL=14b|5b força; auto = 14B se instalado, senão 5B. */
async function resolvePhotoModel() {
  const pref = config.video.photoModel;
  if (pref === '14b' || pref === '5b') return pref;
  try {
    return (await installedOnComfy(PHOTO_MODELS['14b'].files)) ? '14b' : '5b';
  } catch {
    return '5b';
  }
}

/**
 * Tamanho do vídeo seguindo a proporção da foto (o ComfyUI corta o centro da foto
 * para caber no tamanho pedido — proporção igual = nada importante cortado).
 */
async function i2vDimensions(imagePath, fastMode, photoModel = '5b') {
  const spec = PHOTO_MODELS[photoModel] || PHOTO_MODELS['5b'];
  const meta = await sharp(imagePath).metadata();
  const w = (meta.autoOrient && meta.autoOrient.width) || meta.width;
  const h = (meta.autoOrient && meta.autoOrient.height) || meta.height;
  if (!w || !h) throw new Error('não consegui ler o tamanho da foto');
  const ratio = Math.min(2, Math.max(0.5, w / h)); // panorâmicas extremas ficam cortadas
  const area = spec.area(fastMode);
  const align = (n) => Math.max(256, Math.round(Number(n) / spec.align) * spec.align);
  return {
    width: align(Math.sqrt(area * ratio)),
    height: align(Math.sqrt(area / ratio)),
  };
}

function buildWan22I2V14BWorkflow({ prompt, imageName, fastMode, width, height, durationSec, fps, seed }) {
  const wf = comfy.loadWorkflow('wan2_2_14b_i2v.json');
  wf['128:89'].inputs.text = prompt;
  // wf['128:72'] = negativo oficial em chinês (mesmo do !video), mantido intacto
  wf['97'].inputs.image = imageName;
  wf['128:129'].inputs.value = Boolean(fastMode); // liga/desliga a LoRA Lightning (4 passos)
  wf['128:81'].inputs.noise_seed = seed;
  wf['128:126'].inputs.value = durationSec;
  wf['128:125'].inputs.value = fps;
  wf['128:98'].inputs.width = width;
  wf['128:98'].inputs.height = height;
  wf['80'].inputs.filename_prefix = 'botvideo_i2v14b';
  return wf;
}

/**
 * 2º trecho do vídeo longo: o I2V 14B começa nos últimos quadros do 1º (`videoName`, já no
 * ComfyUI) e o MP4 sai com os dois trechos juntos, sem repetir os quadros em comum.
 */
function buildContinuationWorkflow({ videoName, durationSec, fps, ...args }) {
  // os quadros em comum somem na emenda: o trecho nasce maior para a soma dar a duração pedida
  const wf = buildWan22I2V14BWorkflow({ ...args, imageName: '', durationSec, fps });
  wf['128:98'].inputs.length = Math.round(durationSec * fps) + OVERLAP_FRAMES;
  wf.anterior = { class_type: 'LoadVideo', inputs: { file: videoName } };
  wf.quadros = { class_type: 'GetVideoComponents', inputs: { video: ['anterior', 0] } };
  wf['97'] = { class_type: 'ImageFromBatch', inputs: { image: ['quadros', 0], batch_index: -OVERLAP_FRAMES, length: OVERLAP_FRAMES } };
  wf.novos = { class_type: 'ImageFromBatch', inputs: { image: ['128:87', 0], batch_index: OVERLAP_FRAMES, length: 4096 } };
  wf.emenda = { class_type: 'ImageBatch', inputs: { image1: ['quadros', 0], image2: ['novos', 0] } };
  wf['128:88'].inputs.images = ['emenda', 0];
  wf['80'].inputs.filename_prefix = 'botvideo_longo';
  return wf;
}

/** Vídeo acima de 5s: precisa do I2V 14B, que continua o primeiro trecho (com foto, o 5B forçado não serve). */
async function canExtend({ fromPhoto = false } = {}) {
  if (fromPhoto && config.video.photoModel === '5b') return false;
  try {
    return await installedOnComfy(PHOTO_MODELS['14b'].files);
  } catch {
    return false;
  }
}

function buildWan22I2V5BWorkflow({ prompt, imageName, width, height, durationSec, seed }) {
  const wf = comfy.loadWorkflow('wan2_2_5b_ti2v.json');
  wf['6'].inputs.text = prompt;
  // wf['7'] = negativo oficial em chinês (mesmo do !video), mantido intacto
  wf['56'].inputs.image = imageName;
  wf['55'].inputs.width = width;
  wf['55'].inputs.height = height;
  wf['55'].inputs.length = Math.round(durationSec * I2V_5B_FPS) + 1; // 5s → 121 quadros
  wf['3'].inputs.seed = seed;
  wf['57'].inputs.fps = I2V_5B_FPS;
  wf['58'].inputs.filename_prefix = 'botvideo_i2v';
  return wf;
}

/**
 * ✏️ Edita a foto com o Qwen Image 2.1 (o mesmo editor do !Meme com foto); a saída mantém a proporção da foto.
 * Usado quando o pedido muda a foto (roupa, objetos, cenário): o Wan só anima o que já está nela.
 * No teste A/B o Qwen foi o editor que mais preservou o rosto (FLUX 3 Klein fica para o atalho "rapido" do meme).
 */
async function editPhotoForVideo(imagePath, editPrompt, outDir) {
  const editedPath = path.join(outDir, `video-edit-${Date.now()}.png`);
  const startedAt = Date.now();
  await unloadModel('ComfyUI/edicao-video');
  try {
    await imageEditor.generate({
      prompt: editPrompt,
      localImagePath: imagePath,
      outputPath: editedPath,
      model: 'qwen21',
    });
  } catch (err) {
    fs.rmSync(editedPath, { force: true });
    throw new Error(`não consegui editar a foto antes de animar: ${err.message}`);
  } finally {
    await comfy.freeMemory('edicao-video'); // libera antes do Wan 2.2 (32 GB de RAM)
  }
  console.log(`✏️  !Video: foto editada em ${Math.round((Date.now() - startedAt) / 1000)}s (Qwen Image 2.1)`);
  return editedPath;
}

/**
 * Gera um MP4 via ComfyUI com swap seguro de VRAM/RAM.
 *  - sem imagePath: texto → vídeo, Wan 2.2 14B (rápido 4 passos / hq 20 passos)
 *  - com imagePath: foto → vídeo, Wan 2.2 I2V 14B ou TI2V 5B (ver resolvePhotoModel);
 *    o tamanho segue a proporção da foto
 *  - com imagePath + editPrompt: antes de animar, edita a foto (editPhotoForVideo)
 *  - com durationSec acima de MAX_SINGLE_SEC: dois trechos iguais emendados; `nextPrompt` é o
 *    que acontece no segundo
 */
async function generateVideo({
  prompt,
  nextPrompt = '',
  imagePath = null,
  editPrompt = '', // instrução em inglês para editar a foto antes de animar ('' = sem edição)
  photoModel = null, // '14b' | '5b' (null = resolvePhotoModel())
  outputPath = null,
  fastMode = config.video.fastMode,
  width = config.video.width,
  height = config.video.height,
  durationSec = config.video.durationSec,
  fps = config.video.fps,
}) {
  await comfy.assertAvailable();

  const cleanDir = config.video.outputDir;
  fs.mkdirSync(cleanDir, { recursive: true });
  const targetPath = outputPath || path.join(cleanDir, `video-${Date.now()}.mp4`);
  const seed = Math.floor(Math.random() * 1e15);
  const startedAt = Date.now();

  const editedPath = imagePath && editPrompt ? await editPhotoForVideo(imagePath, editPrompt, cleanDir) : null;
  if (editedPath) imagePath = editedPath;
  const long = durationSec > MAX_SINGLE_SEC;
  const partSec = long ? durationSec / 2 : durationSec;
  const firstPath = long ? path.join(cleanDir, `video-parte1-${Date.now()}.mp4`) : targetPath;
  if (long && imagePath) photoModel = '14b'; // o mesmo modelo nos dois trechos

  try {
    let workflow;
    let modeLabel;
    let outputNodeId;
    let safeW;
    let safeH;
    if (imagePath) {
      photoModel = photoModel || (await resolvePhotoModel());
      ({ width: safeW, height: safeH } = await i2vDimensions(imagePath, fastMode, photoModel));
      const imageName = await comfy.uploadImage(imagePath);
      const args = { prompt, imageName, fastMode, width: safeW, height: safeH, durationSec: partSec, fps, seed };
      if (photoModel === '14b') {
        workflow = buildWan22I2V14BWorkflow(args);
        outputNodeId = '80';
      } else {
        workflow = buildWan22I2V5BWorkflow(args);
        outputNodeId = '58';
      }
      modeLabel = `wan2.2-${photoModel}-foto-${fastMode ? 'rapido' : 'hq'}`;
    } else {
      photoModel = null;
      safeW = alignTo16(width);
      safeH = alignTo16(height);
      workflow = buildWan22Workflow({ prompt, fastMode, width: safeW, height: safeH, durationSec: partSec, fps, seed });
      modeLabel = fastMode ? 'wan2.2-14b-rapido' : 'wan2.2-14b-hq';
      outputNodeId = '80';
    }

    // Garante VRAM e RAM livres da IA de texto antes dos dois modelos de 13 GB do Wan 2.2 14B
    await unloadModel(`ComfyUI/${modeLabel}`);

    // o prazo conta do início da geração: rápido ~1 min, hq ~6 min (14B) — o rápido não precisa de 15 min
    const timeoutMs = fastMode ? Math.min(config.video.timeoutMs, 6 * 60 * 1000) : config.video.timeoutMs;
    try {
      let saved = await comfy.runWorkflowAndDownload({
        workflow,
        outputField: 'images',
        outputNodeId,
        outputPath: firstPath,
        timeoutMs,
        modelLabel: long ? `${modeLabel}, parte 1 de 2` : modeLabel,
      });
      if (long) {
        // texto → foto troca os dois modelos de 13 GB: sem liberar antes, os quatro não cabem na RAM
        if (!imagePath) await comfy.freeMemory('parte 1');
        saved = await comfy.runWorkflowAndDownload({
          workflow: buildContinuationWorkflow({
            prompt: nextPrompt || prompt,
            videoName: await comfy.uploadImage(firstPath),
            fastMode,
            width: safeW,
            height: safeH,
            durationSec: partSec,
            fps,
            seed: seed + 1,
          }),
          outputField: 'images',
          outputNodeId: '80',
          outputPath: targetPath,
          timeoutMs,
          modelLabel: `${modeLabel}, parte 2 de 2`,
        });
      }
      const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
      console.log(`🎬 !Video: MP4 gerado (ComfyUI/${modeLabel}, ${durationSec}s, ${safeW}x${safeH}, em ${elapsedSec}s)`);
      return {
        videoPath: saved,
        elapsedSec,
        fastMode,
        width: safeW,
        height: safeH,
        durationSec,
        fromPhoto: !!imagePath,
        photoModel,
        edited: !!editedPath,
      };
    } finally {
      await comfy.freeMemory(modeLabel);
    }
  } finally {
    if (editedPath) fs.rmSync(editedPath, { force: true });
    if (long) fs.rmSync(firstPath, { force: true });
  }
}

/** 🧹 Remove vídeos gerados com mais de 24h. */
function cleanOldVideos(maxAgeMs = 24 * 60 * 60 * 1000) {
  return comfy.cleanOldFiles(config.video.outputDir, maxAgeMs);
}

module.exports = {
  generateVideo,
  parseVideoOptions,
  resolvePhotoModel,
  canExtend,
  MAX_SINGLE_SEC,
  i2vDimensions,
  cleanOldVideos,
};
