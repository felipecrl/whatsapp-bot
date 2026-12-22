'use strict';
/** Aba Modelos: os modelos do servidor de IA e o ajuste de cada tarefa. */
const ai = require('../../services/ai');
const aiServices = require('../../core/aiServices');
const config = require('../../config');
const connectors = require('../../core/connectors');
const queue = require('../../core/queue');
const settings = require('../../core/settings');
const tasks = require('../../core/tasks');
const { cached, hostOf } = require('../util');

const MODEL_KEYS = [
  'AI_MODEL', 'AI_CLOUD_MODEL', 'AI_CLOUD_LIMIT_USD', 'AI_CLOUD_GROUP_MESSAGES', 'AI_CLOUD_SEARCH', 'IMAGE_CLOUD_MODEL', 'MUSIC_CLOUD_MODEL', 'VIDEO_CLOUD_MODEL', 'VIDEO_PHOTO_CLOUD_MODEL', 'AI_CLOUD_PHOTOS',
  'AI_TEMPERATURE', 'AI_REASONING', 'AI_MAX_TOKENS', 'AI_TIMEOUT_MS', 'AI_WARMUP_AFTER_MEDIA',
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
    AI_CLOUD_MODEL: config.ai.cloudModel,
    AI_CLOUD_LIMIT_USD: String(config.ai.cloudLimitUsd),
    AI_CLOUD_GROUP_MESSAGES: String(config.ai.cloudGroupMessages),
    AI_CLOUD_SEARCH: String(config.ai.cloudSearch),
    IMAGE_CLOUD_MODEL: config.ai.cloudImageModel,
    MUSIC_CLOUD_MODEL: config.ai.cloudMusicModel,
    VIDEO_CLOUD_MODEL: config.ai.cloudVideoModel,
    VIDEO_PHOTO_CLOUD_MODEL: config.ai.cloudVideoPhotoModel,
    AI_CLOUD_PHOTOS: String(config.ai.cloudPhotos),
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

const newestFirst = (list) => [...list].sort((a, b) => (b.created || 0) - (a.created || 0) || b.id.localeCompare(a.id, 'en', { numeric: true }));

/**
 * Os modelos de cada serviço da internet conectado, do mais novo para o mais antigo: os de texto (models) e os de
 * mídia (media.image e media.music: { models, error }, com o preço por imagem ou por música; error: por que a lista não veio).
 */
async function cloudModels() {
  const kinds = Object.keys(aiServices.MEDIA_KINDS);
  const services = await Promise.all(
    aiServices.list().filter((s) => s.connected).map(async (s) => {
      const [{ models, error }, ...media] = await Promise.all([aiServices.models(s.id), ...kinds.map((kind) => aiServices.mediaModels(kind, s.id))]);
      return {
        id: s.id, name: s.name, free: s.free, search: s.search, error,
        models: newestFirst(models).map(({ id, name, context, price }) => ({ id, name, context, price })),
        // o ComfyUI pago já vem em ordem: por empresa, depois pelo nome
        media: Object.fromEntries(kinds.map((kind, n) => [kind, { models: (s.mediaOnly ? media[n].models : newestFirst(media[n].models)).map(({ id, name, photo, price, note }) => ({ id, name, photo, price, note: note || null })), error: media[n].error }])),
      };
    })
  );
  // firecrawl: a internet do !Pesquisa quando o serviço não tem uma busca própria
  return {
    services, spent: aiServices.spent(), spentByKind: aiServices.spentByKind(), status: aiServices.status(config.ai.cloudModel),
    mediaStatus: Object.fromEntries(kinds.map((kind) => [kind, aiServices.mediaStatus(kind)])), firecrawl: connectors.available('firecrawl'),
  };
}

async function buildModels() {
  const all = settings.describe();
  const [text, cloud] = await Promise.all([textModels(), cloudModels()]);
  return {
    text: { server: hostOf(config.ai.baseUrl), ...text },
    cloud,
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

const routes = { 'GET /api/modelos': buildModels };

module.exports = { MEDIA_CHOICES, buildModels, cloudModels, preloadTextModel, routes, textModels };
