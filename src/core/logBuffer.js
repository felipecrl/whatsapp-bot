'use strict';
/** Últimas linhas do terminal, para a aba Logs do painel. Só na memória: recomeça quando o bot reinicia. */

const util = require('util');

const MAX_LINES = 2000;
const MAX_CHARS = 4000;
const lines = [];
let seq = 0;

/** Guarda uma linha (o index.js chama a cada console.*) e devolve o texto formatado. */
function push(level, args) {
  let text = util.format(...args);
  if (text.length > MAX_CHARS) text = `${text.slice(0, MAX_CHARS)}…`;
  lines.push({ seq: ++seq, t: Date.now(), level, text });
  if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES);
  return text;
}

/** Linhas depois de `after` (seq), no máximo `limit` (as mais novas). */
function since(after = 0, limit = 500) {
  const out = lines.filter((l) => l.seq > after);
  return { lines: out.slice(-limit), last: seq };
}

module.exports = { push, since };
