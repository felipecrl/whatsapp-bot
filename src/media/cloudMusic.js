'use strict';
/**
 * 🎵 O áudio do !Musica feito por um serviço da internet (MUSIC_CLOUD_MODEL), com o ComfyUI de reserva.
 *
 * A letra continua sendo escrita pela IA de texto; o serviço recebe o estilo, a duração e a letra, e devolve o MP3.
 * Quem pede um modelo na mensagem (!Musica hq) fica no ComfyUI.
 */
const fs = require('fs');
const path = require('path');
const config = require('../config');
const aiServices = require('../core/aiServices');
const tasks = require('../core/tasks');
const ai = require('../services/ai');
const musica = require('./musica');

const usd = (n) => `US$ ${n.toFixed(n < 0.1 ? 3 : 2).replace('.', ',')}`;

/**
 * O modelo da internet que canta este pedido ({ service, model }), ou null: o ComfyUI canta.
 * - model: o modelo que quem pediu escolheu na mensagem (sempre do ComfyUI)
 * - groupMessages: a letra sai da conversa do grupo; com "Mandar a conversa do grupo" desligado, ela não sai do bot
 */
function target({ model = null, groupMessages = false } = {}) {
  if (model) return null;
  if (groupMessages && !config.ai.cloudGroupMessages) return null;
  return aiServices.mediaReady('music');
}

/**
 * O pedido ao serviço: o estilo (em inglês, que os modelos de música entendem melhor), a duração e a letra num texto só
 * (prompt), e também separados, para quem tem um campo para a letra (o ComfyUI pago).
 */
function requestOf(song, profile) {
  const seconds = musica.resolveSongDuration(song, false);
  const style = profile.minimaxCaption || profile.tags;
  return { prompt: promptOf(song, style, seconds), style, lyrics: song.lyrics, title: song.title, seconds };
}

function promptOf(song, style, seconds) {
  return [
    style,
    `Sung in Brazilian Portuguese with clear diction, following the lyrics below exactly. Length: about ${seconds} seconds.`,
    `Title: ${song.title}`,
    `Lyrics:\n${song.lyrics}`,
  ].join('\n\n');
}

/** É um MP3? (com a etiqueta ID3 ou já começando num quadro de áudio) */
const isMp3 = (data) => data.length > 1000 && (data.subarray(0, 3).toString('latin1') === 'ID3' || (data[0] === 0xff && (data[1] & 0xe0) === 0xe0));

/** Pede ao serviço e salva o MP3. Lança se ele falhar, recusar ou mandar algo que não é um MP3. */
async function viaService(found, { song, profile }) {
  const { name } = aiServices.info(found.service);
  const startedAt = Date.now();
  tasks.stage(`${name} compondo (${found.model})`);
  const answer = await aiServices.makeMedia('music', found, requestOf(song, profile));
  tasks.mediaCall({ kind: 'music', model: found.model, service: name, sec: Math.round((Date.now() - startedAt) / 100) / 10, cost: answer.cost });
  if (!isMp3(answer.data)) throw new Error('o serviço mandou algo que não é um MP3');
  fs.mkdirSync(config.musica.outputDir, { recursive: true });
  const audioPath = path.join(config.musica.outputDir, `${musica.safeFileSlug(song.title)}-${Date.now()}.mp3`);
  fs.writeFileSync(audioPath, answer.data);
  console.log(`🎵 Música feita pelo ${name} (${found.model}), ${usd(answer.cost)}`);
  return audioPath;
}

/**
 * Faz o áudio: pelo serviço da internet (found, de target()) e, se ele falhar ou recusar, pelo ComfyUI, na vez da GPU.
 * profile: o perfil do estilo (musica.getStyleProfile). Resolve com { audioPath, model } (o modelo que cantou).
 */
async function make({ found = null, song, profile, model = null }) {
  // a letra leva um tempo: confere de novo (o limite do mês pode ter acabado nesse meio-tempo)
  if (found && aiServices.mediaReady('music', `${found.service}/${found.model}`)) {
    try {
      return { audioPath: await viaService(found, { song, profile }), model: found.model };
    } catch (err) {
      console.warn(`⚠️  ${aiServices.info(found.service).name}: ${err.message}. O ComfyUI faz a música.`);
    }
  }
  const audioPath = await ai.onGpu(() => musica.generateSongAudio(song, { model }));
  return { audioPath, model: musica.resolveMusicModel(model) };
}

module.exports = { make, target };
