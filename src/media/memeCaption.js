'use strict';
// Queima a legenda engraçada NA imagem do meme (estilo meme clássico:
// texto branco bold com contorno preto, CAIXA ALTA, no topo).
// Desenhamos o texto AQUI (100% confiável) em vez de pedir ao modelo de
// arte para escrever (ele é ruim e desenha texto aleatório).

const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

// Archivo Black (fonte livre, licença SIL OFL: assets/fonts/OFL.txt) embutida via data-URL
// no SVG → o resvg SEMPRE usa essa fonte (se o arquivo sumir, caímos no fallback do sistema)
const FONT_PATH = path.join(__dirname, '..', '..', 'assets', 'fonts', 'ArchivoBlack-Regular.ttf');
let FONT_DATA_URL = null;
try {
  FONT_DATA_URL = 'data:font/ttf;base64,' + fs.readFileSync(FONT_PATH).toString('base64');
} catch {
  /* sem a fonte embutida → usa fallback do sistema */
}
const FONT_FAMILY = FONT_DATA_URL
  ? 'MemeFont'
  : 'Archivo Black, Arial Black, Arial, Helvetica, sans-serif';

const esc = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** Quebra em palavras respeitando o limite de caracteres por linha. */
function wrap(text, maxChars) {
  const words = text.split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (test.length <= maxChars) {
      cur = test;
    } else {
      if (cur) lines.push(cur);
      let rest = w;
      while (rest.length > maxChars) {
        lines.push(rest.slice(0, maxChars));
        rest = rest.slice(maxChars);
      }
      cur = rest;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

/** Evita "órfão": última linha curtinha → puxa a última palavra da anterior. */
function balance(lines, maxChars) {
  if (lines.length >= 3) {
    const last = lines[lines.length - 1];
    if (last.length < maxChars * 0.45) {
      const prevWords = lines[lines.length - 2].split(' ');
      const moved = prevWords.pop();
      if (moved) {
        lines[lines.length - 2] = prevWords.join(' ');
        lines[lines.length - 1] = `${moved} ${last}`;
      }
    }
  }
  return lines;
}

/**
 * Desenha a legenda no topo da imagem e grava sobre o próprio arquivo.
 * @param {string} imagePath PNG gerado pelo ComfyUI
 * @param {string} caption legenda PT-BR vinda da IA
 * @returns {string} o mesmo imagePath (agora com texto)
 */
async function burnCaption(imagePath, caption) {
  const text = String(caption || '').trim().toUpperCase();
  if (!text) return imagePath;

  const { width, height } = await sharp(imagePath).metadata();
  const maxW = Math.round(width * 0.88);

  // Arial Black é larga: ~0.68em por caractere em média (estimativa segura)
  const sizeFor = (size) => Math.floor(maxW / (size * 0.68));

  // Tenta caber em até 2 linhas primeiro (visual mais limpo); só cai pra 3 linhas se for longa
  let size = Math.max(30, Math.round(width / 22)); // 1024 → 46px
  let lines = wrap(text, sizeFor(size));
  while (lines.length > 2 && size > 32) {
    size -= 2;
    lines = wrap(text, sizeFor(size));
  }
  while (lines.length > 3 && size > 26) {
    size -= 2;
    lines = wrap(text, sizeFor(size));
  }
  lines = balance(lines, sizeFor(size));

  const lh = Math.round(size * 1.18);
  const top = Math.round(height * 0.032);
  const strokeW = Math.max(3, Math.round(size / 8));
  const texts = lines
    .map(
      (l, i) =>
        `<text x="${Math.round(width / 2)}" y="${top + i * lh + size}" ` +
        `font-family="${FONT_FAMILY}" font-size="${size}" ` +
        `font-weight="900" fill="#ffffff" stroke="#000000" stroke-width="${strokeW}" ` +
        `stroke-linejoin="round" paint-order="stroke" text-anchor="middle">${esc(l)}</text>`
    )
    .join('');
  const svgH = Math.min(height, top + lines.length * lh + Math.round(height * 0.04));
  const fontFace = FONT_DATA_URL
    ? `<defs><style>@font-face { font-family: 'MemeFont'; src: url('${FONT_DATA_URL}'); }</style></defs>`
    : '';
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${svgH}">${fontFace}${texts}</svg>`;

  // sharp não aceita input/output no mesmo arquivo → passa por um temp e renomeia
  const tmpPath = `${imagePath}.caption.tmp`;
  await sharp(imagePath)
    .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
    .toFile(tmpPath);
  fs.renameSync(tmpPath, imagePath);

  return imagePath;
}

module.exports = { burnCaption };
