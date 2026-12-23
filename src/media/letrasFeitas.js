'use strict';
/**
 * As últimas letras de cada grupo — data/letras.json. Quem pede a mesma zoeira de novo recebia a mesma
 * piada: a IA não sabe o que já escreveu. Aqui ela recebe a ideia e o refrão das parecidas, para fugir delas.
 * Best-effort: sem o arquivo, a letra sai do mesmo jeito.
 */
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', '..', 'data', 'letras.json');
const KEEP = 60; // no total
const SHOW = 4; // parecidas que vão no pedido

const words = (text) =>
  new Set(
    String(text || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4 && !/^(para|pela|pelo|como|quando|muito|mais|sobre|musica|fazendo|dele|dela|esta|esse|essa|isso|aquele|aquela|nunca|sempre|quem|porque)$/.test(w))
  );

function read(file) {
  try {
    const list = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** O 1º refrão da letra, numa linha só. */
function chorusOf(lyrics) {
  const block = /\[chorus[^\]]*\]\s*([\s\S]*?)(?=\n\s*\[|$)/i.exec(String(lyrics || ''));
  return block ? block[1].split('\n').map((l) => l.trim()).filter(Boolean).join(' / ') : '';
}

/** Guarda a letra que acabou de ser cantada. */
function remember({ chatId, request, song }, file = FILE) {
  if (!chatId) return;
  try {
    const list = read(file);
    list.push({ at: Date.now(), chatId, request, title: song.title, idea: song.idea || '', chorus: chorusOf(song.lyrics) });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(list.slice(-KEEP), null, 1));
    fs.renameSync(`${file}.tmp`, file);
  } catch (err) {
    console.log(`⚠️  !Musica: não consegui guardar a letra (${err.message})`);
  }
}

/** O aviso com as letras parecidas que o grupo já ouviu ('' = nenhuma). */
function alreadyDone({ chatId, request }, file = FILE) {
  if (!chatId) return '';
  const asked = words(request);
  const similar = read(file)
    .filter((l) => l.chatId === chatId && [...words(l.request)].some((w) => asked.has(w)))
    .slice(-SHOW);
  if (!similar.length) return '';
  const list = similar.map((l) => `- "${l.title}"${l.idea ? `: ${l.idea}` : ''}${l.chorus ? ` Refrão: ${l.chorus}` : ''}`).join('\n');
  return `\n\nO grupo já ouviu estas sobre o mesmo assunto. Conte outra história, com outra piada, outra cena e outro refrão:\n${list}`;
}

module.exports = { remember, alreadyDone };
