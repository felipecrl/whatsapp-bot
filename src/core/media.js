'use strict';
/** Fotos recebidas e arquivos gerados: download, preparo para o ComfyUI e limpeza ao fim de cada pedido. */

const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const config = require('../config');

/**
 * Arquivos de um pedido (foto baixada, imagem/figurinha/vídeo/música gerados): ficam só
 * enquanto o pedido roda e são apagados quando ele termina (enviado ou não). A limpeza
 * por idade em runDailyCleanups pega o que sobrar se o bot cair no meio.
 */
function trackTempFile(msg, filePath) {
  if (msg && filePath) (msg._tempFiles || (msg._tempFiles = [])).push(filePath);
  return filePath;
}

function removeTempFiles(msg) {
  const files = msg && msg._tempFiles;
  if (!files || !files.length) return;
  msg._tempFiles = [];
  for (const f of files) fs.promises.unlink(f).catch(() => {});
}

/**
 * Prepara a foto para o ComfyUI: gira conforme o EXIF (foto de celular deitada), pega só o
 * 1º quadro de sticker animado, troca a transparência por branco (o LoadImage vira máscara
 * e o fundo "invisível" pode ter lixo), limita o lado maior a 2048px e salva em JPEG.
 * Se der qualquer erro, devolve o arquivo original.
 */
async function normalizeForComfy(inputPath, logTag) {
  const outPath = inputPath.replace(/\.[a-z0-9]+$/i, '') + '-n.jpg';
  try {
    const info = await sharp(inputPath, { pages: 1, failOn: 'none' })
      .rotate()
      .resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 92 })
      .toFile(outPath);
    await fs.promises.unlink(inputPath).catch(() => {});
    if (config.verbose) console.log(`🖼️  ${logTag}: foto preparada (${info.width}x${info.height} JPEG)`);
    return outPath;
  } catch (e) {
    console.log(`⚠️  ${logTag}: não consegui preparar a foto (${e.message}); usando a original`);
    await fs.promises.unlink(outPath).catch(() => {});
    return inputPath;
  }
}

/**
 * Baixa foto/sticker anexado na mensagem ou na mensagem respondida (quoted).
 * Retorna caminho local do arquivo ou null. forComfy: normaliza (ver normalizeForComfy).
 */
async function downloadCommandImage(msg, logTag, { forComfy = false } = {}) {
  let mediaMsg = null;
  if (msg.hasMedia && (msg.type === 'image' || msg.type === 'sticker')) {
    mediaMsg = msg;
  } else if (msg.hasQuotedMsg) {
    try {
      const quoted = await msg.getQuotedMessage();
      if (quoted && quoted.hasMedia && (quoted.type === 'image' || quoted.type === 'sticker')) {
        mediaMsg = quoted;
      }
    } catch {}
  }
  if (!mediaMsg) return null;
  try {
    const media = await mediaMsg.downloadMedia();
    if (!media || !media.data) return null;
    const rawSub = String(media.mimetype || 'image/jpeg').split('/')[1] || 'jpg';
    const ext = rawSub.split(';')[0].replace(/[^a-z0-9]/gi, '').toLowerCase() || 'jpg';
    const outPath = path.join(
      config.comfyui.outputDir,
      `src-${Date.now()}-${Math.floor(Math.random() * 1e6)}.${ext}`
    );
    fs.mkdirSync(config.comfyui.outputDir, { recursive: true });
    fs.writeFileSync(outPath, Buffer.from(media.data, 'base64'));
    return trackTempFile(msg, forComfy ? await normalizeForComfy(outPath, logTag) : outPath);
  } catch (e) {
    console.log(`⚠️  ${logTag}: falha ao baixar a imagem (${e.message})`);
    return null;
  }
}

const IMAGE_SHORTCUTS = {
  rapido: 'flux3',
  rápido: 'flux3',
  flux3: 'flux3',
  klein: 'flux3',
  qwen: 'qwen21',
  qwen21: 'qwen21',
  flux1: 'flux1',
  zimage: 'z-image',
  'z-image': 'z-image',
};

// Sem "pro": é a contração de "para o" ("!musica pro aniversário da Ana") e trocava o modelo sem querer
const MUSIC_SHORTCUTS = {
  hq: 'minimax',
  minimax: 'minimax',
  rapido: 'acestep-xl',
  rápido: 'acestep-xl',
  xl: 'acestep-xl',
  acestep: 'acestep-xl',
  aio: 'acestep-aio',
};

/** Extrai um atalho opcional de modelo do início do texto (ex.: "rapido gato" -> { model: 'flux3', rest: 'gato' }). */
function extractModelPrefix(rawText, shortcuts) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return { model: null, rest: '' };
  const spaceIdx = trimmed.search(/\s/);
  const firstWord = (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).toLowerCase();
  if (Object.prototype.hasOwnProperty.call(shortcuts, firstWord)) {
    return {
      model: shortcuts[firstWord],
      rest: spaceIdx === -1 ? '' : trimmed.slice(spaceIdx).trim(),
    };
  }
  return { model: null, rest: trimmed };
}

module.exports = { IMAGE_SHORTCUTS, MUSIC_SHORTCUTS, downloadCommandImage, extractModelPrefix, removeTempFiles, trackTempFile };
