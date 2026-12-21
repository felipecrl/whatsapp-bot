'use strict';
/**
 * 🎬 O !Video feito por um serviço da internet (VIDEO_CLOUD_MODEL; com foto, VIDEO_PHOTO_CLOUD_MODEL), com o ComfyUI de
 * reserva.
 *
 * A cena continua sendo escrita pela IA de texto; o serviço recebe a cena (e a foto) e devolve o MP4, com som.
 * Quem escolhe o modo do ComfyUI na mensagem (!Video hq, !Video rapido) fica no ComfyUI.
 */
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const config = require('../config');
const aiServices = require('../core/aiServices');
const tasks = require('../core/tasks');
const ai = require('../services/ai');
const { photoOf } = require('./cloudImage');
const video = require('./video');

const usd = (n) => `US$ ${n.toFixed(n < 0.1 ? 3 : 2).replace('.', ',')}`;
const ASPECTS = { quadrado: '1:1', vertical: '9:16', horizontal: '16:9' };
const KEEP_PEOPLE = 'Start from this photo and keep everyone in it looking exactly like themselves (face, body, clothes), unless the request changes them.';

/**
 * O modelo da internet que faz este vídeo ({ service, model, kind }), ou null: o ComfyUI faz.
 * - photo: o vídeo começa numa foto (vale a escolha do "Vídeo com foto")
 * - chosen: quem pediu escolheu o modo do ComfyUI na mensagem (hq, rapido)
 */
function target({ photo = false, chosen = false } = {}) {
  if (chosen) return null;
  const kind = photo ? 'videoPhoto' : 'video';
  const found = aiServices.mediaReady(kind);
  return found ? { ...found, kind } : null;
}

/** O formato pedido: o do !Video (quadrado, vertical, horizontal) ou, no personalizado, o mais perto da largura x altura. */
function aspectOf({ orientation, width, height }) {
  if (ASPECTS[orientation]) return ASPECTS[orientation];
  if (width > height * 1.2) return '16:9';
  return height > width * 1.2 ? '9:16' : '1:1';
}

/** É um MP4? (a caixa "ftyp" logo no começo) */
const isMp4 = (data) => data.length > 1000 && data.subarray(4, 8).toString('latin1') === 'ftyp';

/** Pede ao serviço e salva o MP4. Lança se ele falhar, recusar ou mandar algo que não é um MP4. */
async function viaService(found, { prompt, editPrompt, photoPath, seconds, aspect }) {
  const { name } = aiServices.info(found.service);
  const startedAt = Date.now();
  tasks.stage(`${name} filmando (${found.model})`);
  let photo = null;
  if (photoPath) {
    photo = await photoOf(photoPath);
    const { width, height } = await sharp(photo.data).metadata();
    aspect = aspectOf({ width, height }); // o vídeo segue a foto
  }
  const text = photo ? [editPrompt && `First change the photo: ${editPrompt.replace(/[.\s]+$/, '')}.`, prompt, KEEP_PEOPLE].filter(Boolean).join(' ') : prompt;
  const answer = await aiServices.makeMedia(found.kind, found, { prompt: text, photo, aspect, seconds });
  const elapsedSec = Math.round((Date.now() - startedAt) / 100) / 10;
  tasks.mediaCall({ kind: 'video', model: found.model, service: name, sec: elapsedSec, cost: answer.cost });
  if (!isMp4(answer.data)) throw new Error('o serviço mandou algo que não é um MP4');
  fs.mkdirSync(config.video.outputDir, { recursive: true });
  const videoPath = path.join(config.video.outputDir, `video-${Date.now()}.mp4`);
  fs.writeFileSync(videoPath, answer.data);
  console.log(`🎬 Vídeo feito pelo ${name} (${found.model}), ${usd(answer.cost)}`);
  return { videoPath, elapsedSec: Math.round(elapsedSec), fromPhoto: Boolean(photo), edited: false, service: name, model: found.model };
}

/**
 * Faz o vídeo: pelo serviço da internet (found, de target()) e, se ele falhar ou recusar, pelo ComfyUI, na vez da GPU.
 * local: o que o video.generateVideo recebe (prompt, nextPrompt, durationSec, imagePath, editPrompt…); orientation: o
 * formato do !Video. Resolve com o que o generateVideo devolve ({ videoPath, elapsedSec, … }, mais service e model).
 */
async function make({ found = null, local, orientation }) {
  // a cena leva um tempo para ser escrita: confere de novo (o limite do mês pode ter acabado nesse meio-tempo)
  if (found && aiServices.mediaReady(found.kind, `${found.service}/${found.model}`)) {
    try {
      const prompt = [local.prompt, local.nextPrompt].filter(Boolean).join(' Then: ');
      return await viaService(found, { prompt, editPrompt: local.editPrompt, photoPath: local.imagePath, seconds: local.durationSec, aspect: aspectOf({ orientation, width: local.width, height: local.height }) });
    } catch (err) {
      console.warn(`⚠️  ${aiServices.info(found.service).name}: ${err.message}. O ComfyUI faz o vídeo.`);
    }
  }
  return ai.onGpu(async () => {
    let { durationSec } = local;
    const fromPhoto = Boolean(local.imagePath);
    if (durationSec > video.MAX_SINGLE_SEC && !(await video.canExtend({ fromPhoto }))) durationSec = video.MAX_SINGLE_SEC;
    const photoModel = fromPhoto ? (durationSec > video.MAX_SINGLE_SEC ? '14b' : local.photoModel || (await video.resolvePhotoModel())) : null;
    return video.generateVideo({ ...local, durationSec, photoModel });
  });
}

module.exports = { aspectOf, make, target };
