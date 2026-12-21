'use strict';
/**
 * 🎨 A imagem do !Meme e da !Figurinha feita por um serviço da internet (IMAGE_CLOUD_MODEL), com o ComfyUI de reserva.
 *
 * Quem decide é o painel: o modelo escolhido na linha Imagem da aba Modelos, e se as fotos podem ir junto
 * (AI_CLOUD_PHOTOS). Quem pede um modelo na mensagem (!Meme rapido) fica no ComfyUI.
 */
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const config = require('../config');
const aiServices = require('../core/aiServices');
const tasks = require('../core/tasks');
const ai = require('../services/ai');
const meme = require('./meme');
const { withIdentityLock } = require('./memeComfyui');

const PHOTO_SIDE = 1536; // a foto vai menor: chega mais rápido, e os modelos não usam mais do que isso
const usd = (n) => `US$ ${n.toFixed(n < 0.1 ? 3 : 2).replace('.', ',')}`;

/**
 * O modelo da internet que desenha este pedido ({ service, model, photo }), ou null: o ComfyUI desenha.
 * - photo: o pedido tem foto
 * - model: o modelo que quem pediu escolheu na mensagem (sempre do ComfyUI)
 */
function target({ photo = false, model = null } = {}) {
  if (model) return null;
  const found = aiServices.imageReady(config.ai.cloudImageModel);
  if (!found || (photo && (!config.ai.cloudPhotos || !found.photo))) return null;
  return found;
}

/** "1:1 (Square)" → "1:1". A figurinha é sempre quadrada; com foto, o serviço segue a foto. */
function aspectOf({ square, photo }) {
  if (square) return '1:1';
  if (photo) return null;
  const match = /^(\d+):(\d+)/.exec(config.comfyui.aspectRatio || '');
  return match ? `${match[1]}:${match[2]}` : '1:1';
}

/** A foto como vai para o serviço: menor, em JPEG e sem os dados do arquivo (lugar, celular). */
async function photoOf(path) {
  const data = await sharp(path).rotate().resize(PHOTO_SIDE, PHOTO_SIDE, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
  return { data, mime: 'image/jpeg' };
}

/** Pede ao serviço e salva o PNG em outputPath. Lança se ele falhar, recusar ou mandar algo que não é imagem. */
async function viaService(found, { prompt, outputPath, photoPath, square }) {
  const { name } = aiServices.info(found.service);
  const startedAt = Date.now();
  tasks.stage(`${name} desenhando (${found.model})`);
  const answer = await aiServices.makeImage(found, {
    prompt: photoPath ? withIdentityLock(prompt) : prompt,
    photo: photoPath ? await photoOf(photoPath) : null,
    aspect: aspectOf({ square, photo: Boolean(photoPath) }),
  });
  tasks.mediaCall({ kind: 'image', model: found.model, service: name, sec: Math.round((Date.now() - startedAt) / 100) / 10, cost: answer.cost });
  fs.mkdirSync(path.dirname(outputPath), { recursive: true }); // o primeiro meme do bot pode ser este
  try {
    await sharp(answer.data).png().toFile(outputPath);
  } catch {
    fs.rmSync(outputPath, { force: true });
    throw new Error('o serviço mandou algo que não é uma imagem');
  }
  console.log(`🎨 Imagem feita pelo ${name} (${found.model}), ${usd(answer.cost)}`);
  return outputPath;
}

/**
 * Faz a imagem: pelo serviço da internet (found, de target()) e, se ele falhar ou recusar, pelo ComfyUI, na vez da
 * GPU. Resolve com o caminho do PNG.
 */
async function make({ found = null, prompt, outputPath, photoPath = null, model = null, square = false }) {
  if (found) {
    try {
      return await viaService(found, { prompt, outputPath, photoPath, square });
    } catch (err) {
      console.warn(`⚠️  ${aiServices.info(found.service).name}: ${err.message}. O ComfyUI faz a imagem.`);
    }
  }
  return ai.onGpu(() => meme.generateMemeImage({ prompt, outputPath, imagePath: photoPath, model, square }));
}

module.exports = { make, target };
