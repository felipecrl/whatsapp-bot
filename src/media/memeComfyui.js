/**
 * 🖥️ Provider de imagens via ComfyUI (PC da IA com RTX 4090, via Tailscale).
 *
 * Modelos suportados (parâmetros conferidos com os templates oficiais do ComfyUI):
 *   - qwen21 (padrão): Qwen Image 2.1 — texto→imagem (`qwen_image_2_1_t2i.json`) e edição com foto
 *   - flux3  (atalho "rapido"): FLUX 3 Image Klein — texto→imagem (`flux3_klein_t2i.json`) e edição com foto
 *   - flux1  (legado): Flux 1 Dev (txt2img e img2img clássico)
 *   - z-image (legado): Z-Image Turbo (`z_image_turbo_bf16.safetensors`)
 */
const config = require('../config');
const comfy = require('../services/comfyuiClient');

const SQUARE = '1:1 (Square)';
const DEFAULT_NEGATIVE = 'text, typography, letters, words, watermark, caption, signature';

/** Envia a foto base (modo img2img). Retorna o nome do arquivo no ComfyUI. */
const uploadImage = comfy.uploadImage;

function buildQwen21Workflow({ prompt, seed, aspectRatio, negativePrompt = DEFAULT_NEGATIVE }) {
  const c = config.comfyui;
  const wf = comfy.loadWorkflow('qwen_image_2_1_t2i.json');
  wf['459:474'].inputs.on_false = prompt;
  wf['459:471'].inputs.prompt = prompt;
  wf['459:474'].inputs.switch = Boolean(c.qwenLlmRefine);
  wf['459:452'].inputs.negative_prompt = negativePrompt;
  wf['459:458'].inputs.seed = seed;
  wf['13'].inputs.aspect_ratio = aspectRatio;
  wf['13'].inputs.megapixels = c.megapixels;
  return { workflow: wf, outputNodeId: '461' };
}

function buildFlux3Workflow({ prompt, seed, aspectRatio, negativePrompt = '' }) {
  const c = config.comfyui;
  const wf = comfy.loadWorkflow('flux3_klein_t2i.json');
  wf['18:17'].inputs.value = prompt;
  wf['18:16'].inputs.switch = Boolean(c.flux3LlmRefine);
  wf['18:5'].inputs.text = negativePrompt;
  wf['18:7'].inputs.seed = seed;
  wf['19'].inputs.aspect_ratio = aspectRatio;
  wf['19'].inputs.megapixels = c.megapixels;
  return { workflow: wf, outputNodeId: '9' };
}

/**
 * Trava de identidade para as edições com foto: o editor só muda o que foi pedido e mantém o rosto.
 * Sem ela, pedidos como "astronauta" faziam o editor redesenhar o rosto (ou tirar os óculos escuros e
 * inventar os olhos), deixando a pessoa irreconhecível.
 */
const IDENTITY_LOCK =
  'Apart from the changes asked above, keep the face of the person from image 1 exactly the same: same facial features, ' +
  'face shape, skin tone and facial hair, and any glasses, sunglasses or earrings they already wear.';

function withIdentityLock(prompt) {
  const p = String(prompt || '').trim();
  if (/keep the face of the person from image 1/i.test(p)) return p;
  const suffix = /,?\s*no text, no letters, no words, no watermark\.?\s*$/i;
  const m = p.match(suffix);
  const body = m ? p.slice(0, m.index) : p;
  return `${body.replace(/[.\s]+$/, '')}. ${IDENTITY_LOCK}${m ? ' No text, no letters, no words, no watermark.' : ''}`;
}

/**
 * Edição com foto — FLUX 3 Klein no formato do template oficial (image_flux3_klein_distilled_image_edit):
 * ReferenceMultiLatent codifica a foto e já devolve o latente no tamanho/proporção dela.
 * (O formato antigo — FluxKontextImageScale + ReferenceLatent + reescritor de prompt de texto→imagem —
 * era ~2x mais lento e alterava mais o rosto no teste A/B.)
 */
function buildFlux3EditWorkflow({ prompt, seed, uploadedImage }) {
  return {
    outputNodeId: 'save',
    workflow: {
      unet: { class_type: 'UNETLoader', inputs: { unet_name: 'flux3-image-klein-int8-convrot.safetensors', weight_dtype: 'default' } },
      clip: { class_type: 'CLIPLoader', inputs: { clip_name: 'qwen3vl_4b_int8_convrot.safetensors', type: 'flux3', device: 'default' } },
      vae: { class_type: 'VAELoader', inputs: { vae_name: 'flux2-vae.safetensors' } },
      img: { class_type: 'LoadImage', inputs: { image: uploadedImage } },
      pos: { class_type: 'CLIPTextEncode', inputs: { text: withIdentityLock(prompt), clip: ['clip', 0] } },
      neg: { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['pos', 0] } },
      ref: {
        class_type: 'ReferenceMultiLatent',
        inputs: {
          positive: ['pos', 0],
          negative: ['neg', 0],
          vae: ['vae', 0],
          resolution: 'resize',
          'resolution.megapixels': 1,
          'images.image0': ['img', 0],
        },
      },
      k: {
        class_type: 'KSampler',
        inputs: {
          seed,
          steps: 16,
          cfg: 1,
          sampler_name: 'euler',
          scheduler: 'simple',
          denoise: 1,
          model: ['unet', 0],
          positive: ['ref', 0],
          negative: ['ref', 1],
          latent_image: ['ref', 2],
        },
      },
      dec: { class_type: 'VAEDecode', inputs: { samples: ['k', 0], vae: ['vae', 0] } },
      save: { class_type: 'SaveImage', inputs: { filename_prefix: 'botmeme_edit_flux3', images: ['dec', 0] } },
    },
  };
}

/**
 * Edição com foto — Qwen Image 2.1 (template oficial image_qwen_image_2_1_image_edit; o mesmo arquivo
 * de modelo do texto→imagem). No teste A/B foi o que melhor manteve o rosto e seguiu o pedido.
 * O TextEncodeQwenImage21 recebe a foto e devolve o latente no tamanho/proporção dela (~1 MP).
 */
function buildQwen21EditWorkflow({ prompt, seed, uploadedImage }) {
  return {
    outputNodeId: 'save',
    workflow: {
      unet: { class_type: 'UNETLoader', inputs: { unet_name: 'qwen_image_2.1_int8_convrot.safetensors', weight_dtype: 'default' } },
      cache: { class_type: 'QwenImage21Cache', inputs: { model: ['unet', 0], device: 'auto', dtype: 'default' } },
      clip: { class_type: 'CLIPLoader', inputs: { clip_name: 'qwen3vl_8b_int8_convrot.safetensors', type: 'qwen_image', device: 'default' } },
      vae: { class_type: 'VAELoader', inputs: { vae_name: 'qwen_image_2.1_vae_bf16.safetensors' } },
      img: { class_type: 'LoadImage', inputs: { image: uploadedImage } },
      enc: {
        class_type: 'TextEncodeQwenImage21',
        inputs: {
          clip: ['clip', 0],
          prompt: withIdentityLock(prompt),
          negative_prompt: '',
          resolution: 1024,
          vae: ['vae', 0],
          'images.image_1': ['img', 0],
        },
      },
      k: {
        class_type: 'KSampler',
        inputs: {
          seed,
          steps: 25,
          cfg: 1,
          sampler_name: 'euler',
          scheduler: 'simple',
          denoise: 1,
          model: ['cache', 0],
          positive: ['enc', 0],
          negative: ['enc', 1],
          latent_image: ['enc', 2],
        },
      },
      dec: { class_type: 'VAEDecode', inputs: { samples: ['k', 0], vae: ['vae', 0] } },
      save: { class_type: 'SaveImage', inputs: { filename_prefix: 'botmeme_edit_qwen', images: ['dec', 0] } },
    },
  };
}

function buildFlux1Workflow({ prompt, width, height, steps, denoise, seed, uploadedImage }) {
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
    pos: { class_type: 'FluxGuidance', inputs: { conditioning: ['posBase', 0], guidance: 3.5 } },
    k: {
      class_type: 'KSampler',
      inputs: {
        seed,
        steps,
        cfg: 1.0,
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
  return { workflow: wf, outputNodeId: 'save' };
}

function buildZImageWorkflow({ prompt, width, height, seed }) {
  const c = config.comfyui;
  return {
    outputNodeId: 'save',
    workflow: {
      unet: { class_type: 'UNETLoader', inputs: { unet_name: c.zImageUnetName, weight_dtype: 'default' } },
      aura: { class_type: 'ModelSamplingAuraFlow', inputs: { model: ['unet', 0], shift: 3 } },
      clip: { class_type: 'CLIPLoader', inputs: { clip_name: c.zImageClipName, type: 'lumina2' } },
      vae: { class_type: 'VAELoader', inputs: { vae_name: c.vaeName } },
      pos: { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['clip', 0] } },
      neg: { class_type: 'CLIPTextEncode', inputs: { text: '', clip: ['clip', 0] } },
      latent: { class_type: 'EmptySD3LatentImage', inputs: { width, height, batch_size: 1 } },
      k: {
        class_type: 'KSampler',
        inputs: {
          seed,
          steps: 8,
          cfg: 1.0,
          sampler_name: 'euler',
          scheduler: 'simple',
          denoise: 1.0,
          model: ['aura', 0],
          positive: ['pos', 0],
          negative: ['neg', 0],
          latent_image: ['latent', 0],
        },
      },
      dec: { class_type: 'VAEDecode', inputs: { samples: ['k', 0], vae: ['vae', 0] } },
      save: { class_type: 'SaveImage', inputs: { filename_prefix: 'botmeme', images: ['dec', 0] } },
    },
  };
}

/**
 * Resolve o modelo de imagem efetivo (pedido > IMAGE_MODEL). Com foto: edição pelo Qwen Image 2.1, ou pelo
 * FLUX 3 Klein quando pedem "rapido"/flux3 (~5s em vez de ~10s); flux1 = img2img legado.
 */
function resolveImageModel(requested, hasPhoto) {
  const m = String(requested || config.comfyui.imageModel || 'qwen21')
    .trim()
    .toLowerCase();
  if (m === 'flux1' || m === 'flux') return 'flux1';
  if (hasPhoto) return m === 'flux3' || m === 'klein' || m === 'rapido' ? 'flux3' : 'qwen21';
  if (m === 'z-image' || m === 'zimage' || m === 'z_image') return 'z-image';
  if (m === 'flux3' || m === 'klein' || m === 'rapido') return 'flux3';
  return 'qwen21';
}

/** Os modelos antigos recebem o tamanho em pixels: a mesma área de COMFYUI_WIDTH x HEIGHT, no formato pedido. */
function sizeForRatio(width, height, aspectRatio) {
  const [, w, h] = /^(\d+):(\d+)/.exec(aspectRatio) || [];
  if (!w || !h || w === h) return { width, height };
  const side = (ratio) => Math.round(Math.sqrt(width * height * ratio) / 16) * 16;
  return { width: side(w / h), height: side(h / w) };
}

/**
 * Gera uma imagem via ComfyUI. Resolve com o caminho local do PNG (outputPath).
 * O formato é o IMAGE_ASPECT_RATIO (square: sempre quadrada); com foto, segue a foto.
 */
async function generate({
  prompt,
  width,
  height,
  steps,
  denoise,
  localImagePath = null,
  outputPath,
  model = null,
  square = false,
}) {
  const aspectRatio = square ? SQUARE : config.comfyui.aspectRatio;
  ({ width, height } = sizeForRatio(width, height, aspectRatio));
  const seed = Math.floor(Math.random() * 1e15);
  const effectiveModel = resolveImageModel(model, Boolean(localImagePath));

  let built;
  if (effectiveModel === 'qwen21' && localImagePath) {
    const uploadedImage = await uploadImage(localImagePath);
    built = buildQwen21EditWorkflow({ prompt, seed, uploadedImage });
  } else if (effectiveModel === 'flux3' && localImagePath) {
    const uploadedImage = await uploadImage(localImagePath);
    built = buildFlux3EditWorkflow({ prompt, seed, uploadedImage });
  } else if (effectiveModel === 'flux3') {
    built = buildFlux3Workflow({ prompt, seed, aspectRatio });
  } else if (effectiveModel === 'flux1') {
    let uploadedImage = null;
    if (localImagePath) uploadedImage = await uploadImage(localImagePath);
    built = buildFlux1Workflow({ prompt, width, height, steps, denoise, seed, uploadedImage });
  } else if (effectiveModel === 'z-image') {
    built = buildZImageWorkflow({ prompt, width, height, seed });
  } else {
    built = buildQwen21Workflow({ prompt, seed, aspectRatio });
  }

  return comfy.runWorkflowAndDownload({
    workflow: built.workflow,
    outputField: 'images',
    outputNodeId: built.outputNodeId,
    outputPath,
    modelLabel: effectiveModel,
  });
}

module.exports = {
  withIdentityLock,
  generate,
  resolveImageModel,
  isAvailable: comfy.isAvailable,
  freeMemory: comfy.freeMemory,
};
