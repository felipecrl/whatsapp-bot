'use strict';

const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { burnCaption } = require('./memeCaption');

/**
 * Converte uma imagem para 512x512 PNG com fundo transparente (formato ideal para
 * sticker do WhatsApp), respeitando a orientação EXIF, e opcionalmente queima
 * uma legenda estilo meme em cima.
 */
async function prepareSticker({ inputPath, outputPath, caption = '' }) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  await sharp(inputPath)
    .rotate()
    .resize(512, 512, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toFile(outputPath);

  if (caption && String(caption).trim()) {
    await burnCaption(outputPath, caption);
  }
  return outputPath;
}

module.exports = { prepareSticker };
