'use strict';
/**
 * Rima em português, pelo som do fim das palavras: a IA erra ao julgar as próprias rimas, então
 * quem confere é o código. A rima vai da vogal tônica até o fim ("carteira / solteira" → eira).
 */
const VOWELS = 'aeiouáéíóúâêôàãõ';
const plain = (s) => s.replace(/[ãâ]/g, (c) => (c === 'ã' ? 'ã' : 'a')).replace(/[áà]/g, 'a').replace(/[éê]/g, 'e').replace(/í/g, 'i').replace(/[óô]/g, 'o').replace(/ú/g, 'u');

/** O fim da palavra a partir da vogal tônica, sem acento e sem o "s" do plural. */
function rhymeTail(word) {
  const w = String(word || '').normalize('NFC').toLowerCase().replace(/[^a-zà-ÿ]/g, '').replace(/([gq])u(?=[eiéêí])/g, '$1');
  if (!w) return '';
  let at = w.search(/[áéíóúâêô]/);
  if (at < 0) at = w.search(/[ãõ][oe]?s?$/);
  if (at < 0) {
    const groups = [...w.matchAll(new RegExp(`[${VOWELS}]+`, 'g'))];
    if (!groups.length) return w;
    const last = groups[groups.length - 1];
    const weakEnd = /(?:[aeo]s?|[ae]m|ens)$/.test(w); // paroxítona: "casa", "foge", "falam"
    if (!weakEnd) at = last.index; // "cantar", "azul", "chegou"
    else if (last[0].length > 1) at = last.index + last[0].length - 2; // "maria", "rua"
    else at = groups.length > 1 ? groups[groups.length - 2].index : last.index;
  }
  // "fiado" e "fiel": o i/u antes da tônica não faz parte da rima ("parado", "aluguel")
  if (/^[iu][aeoáéóâêôãõ]/.test(w.slice(at)) && !/^[iu][aeo]s?$/.test(w.slice(at))) at += 1;
  return plain(w.slice(at)).replace(/s$/, '').replace(/z$/, '');
}

const lastWord = (line) => String(line).replace(/[^\p{L}\s-]/gu, ' ').trim().split(/[\s-]+/).pop() || '';

/** 1 = rima ("carteira / solteira"); 0,5 = rima aproximada, só as vogais ("cerveja / mesa"); 0 = não rima ou repete a palavra. */
function rhymeScore(lineA, lineB) {
  const [a, b] = [lastWord(lineA).toLowerCase(), lastWord(lineB).toLowerCase()];
  if (!a || !b || a === b) return 0;
  const [ta, tb] = [rhymeTail(a), rhymeTail(b)];
  if (ta === tb) return 1;
  const vowels = (t) => t.replace(/[^aeiouãõ]/g, '');
  return vowels(ta) === vowels(tb) ? 0.5 : 0;
}

/** As estrofes da letra, sem as marcações. O refrão repetido conta uma vez. */
function stanzasOf(lyrics) {
  return [
    ...new Set(
      String(lyrics || '')
        .split(/\[[^\]]*\]/)
        .map((block) => block.split('\n').map((l) => l.trim()).filter(Boolean).join('\n'))
        .filter(Boolean)
    ),
  ];
}

/** Os pares que precisam rimar: o 2º verso com o 4º de cada estrofe. */
function rhymePairs(lyrics) {
  const pairs = [];
  for (const stanza of stanzasOf(lyrics)) {
    const lines = stanza.split('\n');
    for (let i = 0; i + 3 < lines.length; i += 4) pairs.push([lines[i + 1], lines[i + 3]]);
  }
  return pairs;
}

/** De 0 a 1: quanto a letra (ou uma estrofe) rima. */
function lyricRhyme(lyrics) {
  const pairs = rhymePairs(lyrics);
  return pairs.length ? pairs.reduce((sum, [a, b]) => sum + rhymeScore(a, b), 0) / pairs.length : 0;
}

/** Os pares de versos que não rimam direito. */
const brokenRhymes = (lyrics) => rhymePairs(lyrics).filter(([a, b]) => rhymeScore(a, b) < 1);

/** As estrofes que têm algum par sem rima, para pedir o conserto. */
const brokenStanzas = (lyrics) => stanzasOf(lyrics).filter((stanza) => brokenRhymes(stanza).length);

module.exports = { rhymeScore, lyricRhyme, brokenRhymes, brokenStanzas };
