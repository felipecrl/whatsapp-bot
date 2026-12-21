'use strict';
/**
 * 🖼️ Galeria do painel: uma cópia de cada meme, figurinha, música e vídeo que o bot gerou e
 * conseguiu enviar. Os arquivos de trabalho somem quando o pedido termina (core/media.js); a cópia
 * fica em data/galeria por GALERIA_DIAS dias (0 = não guarda nada), com no máximo 400 itens e
 * 3 GB. Fotos recebidas nunca entram aqui: só o que o próprio bot gerou.
 */
const fs = require('fs');
const path = require('path');

const config = require('../config');
const tasks = require('./tasks');

const MAX_ITEMS = 400;
const MAX_BYTES = 3 * 1024 ** 3;
const KINDS = { meme: 'Meme', figurinha: 'Figurinha', musica: 'Música', video: 'Vídeo' };
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.mp4': 'video/mp4', '.webm': 'video/webm' };

const dir = () => config.galeria.dir;
const indexFile = () => path.join(dir(), 'index.json');

let items = null; // mais novo primeiro
let seq = 0;

function load() {
  if (items) return items;
  try {
    const saved = JSON.parse(fs.readFileSync(indexFile(), 'utf8'));
    items = Array.isArray(saved.items) ? saved.items.filter((i) => i && i.file && KINDS[i.kind]) : [];
  } catch {
    items = [];
  }
  seq = Math.max(0, ...items.map((i) => i.id || 0));
  return items;
}

function save() {
  try {
    fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
    const tmp = `${indexFile()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ savedAt: Date.now(), items }), { mode: 0o600 });
    fs.renameSync(tmp, indexFile());
  } catch (err) {
    console.warn(`⚠️  Galeria: não consegui salvar o índice (${err.message})`);
  }
}

function unlinkItem(item) {
  fs.promises.unlink(path.join(dir(), item.file)).catch(() => {});
}

/** Tira o que passou do prazo, do limite de itens ou do limite de espaço (os mais antigos saem). */
function prune() {
  load();
  const days = config.galeria.days;
  const cutoff = days > 0 ? Date.now() - days * 86400000 : Infinity;
  let bytes = 0;
  const keep = [];
  for (const item of items) {
    bytes += item.size || 0;
    if (item.createdAt < cutoff || keep.length >= MAX_ITEMS || bytes > MAX_BYTES) unlinkItem(item);
    else keep.push(item);
  }
  const removed = items.length - keep.length;
  if (removed) {
    items = keep;
    save();
  }
  return removed;
}

/**
 * Guarda uma cópia do arquivo gerado (chamado logo depois de enviar, antes de o pedido apagar o
 * original). Quem pediu, onde e o texto do pedido vêm do registro do pedido. Nunca lança erro.
 */
async function keep(filePath, kind, extra = {}) {
  try {
    if (!(config.galeria.days > 0) || !KINDS[kind] || !filePath) return null;
    load();
    const ext = path.extname(filePath).toLowerCase();
    if (!MIME[ext]) return null;
    fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
    const id = ++seq;
    const file = `${Date.now()}-${id}-${kind}${ext}`;
    const dest = path.join(dir(), file);
    try {
      await fs.promises.link(filePath, dest); // mesmo disco: instantâneo, sem ocupar o dobro
    } catch {
      await fs.promises.copyFile(filePath, dest);
    }
    const { size } = await fs.promises.stat(dest);
    const rec = tasks.current();
    items.unshift({
      id,
      kind,
      file,
      size,
      createdAt: Date.now(),
      title: String(extra.title || '').slice(0, 140),
      command: rec ? rec.command : '',
      args: rec ? rec.args : '',
      user: rec ? rec.user : '',
      chat: rec ? rec.chat : '',
      recId: rec ? rec.id : null,
    });
    prune();
    save();
    return id;
  } catch (err) {
    console.warn(`⚠️  Galeria: não guardei a cópia (${err.message})`);
    return null;
  }
}

function list() {
  load();
  return { items, kinds: KINDS, days: config.galeria.days, bytes: items.reduce((n, i) => n + (i.size || 0), 0), maxItems: MAX_ITEMS };
}

/** Caminho do arquivo de um item (só os que estão no índice: nunca um caminho vindo de fora). */
function fileOf(id) {
  load();
  const item = items.find((i) => i.id === Number(id));
  if (!item) return null;
  const full = path.join(dir(), path.basename(item.file));
  return { path: full, mime: MIME[path.extname(full).toLowerCase()] || 'application/octet-stream', item };
}

function remove(id) {
  load();
  const idx = items.findIndex((i) => i.id === Number(id));
  if (idx < 0) return false;
  unlinkItem(items[idx]);
  items.splice(idx, 1);
  save();
  return true;
}

function clear() {
  load();
  const n = items.length;
  for (const item of items) unlinkItem(item);
  items = [];
  save();
  return n;
}

module.exports = { keep, list, fileOf, remove, clear, prune, KINDS };
