'use strict';
/**
 * A letra do !Musica. Na IA local, escreve rascunhos rápidos (sem raciocínio, ~2 s cada), fica com o
 * que mais rima e conserta só as estrofes que não rimam: pede 4 versões da estrofe, o código
 * filtra as que rimam e a IA escolhe a que faz mais sentido. (Pedir a letra inteira de novo fazia a IA repetir a mesma estrofe.) Quem mede é o código
 * (rimas.js): pedir para a IA escolher a melhor não serve, ela vê rima onde não tem.
 * O modelo da internet escreve uma letra só, com raciocínio: cada pedido é pago. O jingle também.
 */
const ai = require('../services/ai');
const { parseLooseJson, parseMusicaAI, findLyricIssues } = require('./musica');
const { lyricRhyme, brokenRhymes, brokenStanzas } = require('./rimas');

const DRAFTS = 3;
const REPAIRS = 3; // por estrofe
const GOOD_RHYME = 0.8; // abaixo disso, tenta também uma letra com raciocínio

const MISSING = '(ESTROFE QUE FALTA)';

// A estrofe ruim não aparece no pedido, nem exemplos de rima: a IA copiava os dois
const STANZA_PROMPT =
  'Você é um letrista brasileiro que escreve músicas engraçadas para um grupo de amigos adultos. ' +
  `Recebe o assunto e uma letra em que falta uma estrofe, marcada com ${MISSING}. Escreva 4 versões dessa estrofe, bem diferentes entre si.\n` +
  'Em cada versão:\n' +
  '- São 4 versos de 5 a 9 palavras, um por linha, que encaixam na história e falam do mesmo personagem.\n' +
  '- Cada verso é uma frase natural do português falado e deixa claro quem faz o quê. Quem ouve entende a cena de primeira.\n' +
  '- O 2º e o 4º verso terminam em palavras DIFERENTES com o mesmo som final. Cada versão usa outra rima, tirada do vocabulário da própria história.\n' +
  '- Todos os versos são novos: nada copiado das outras estrofes.\n' +
  '- Se for o refrão, ele tem o nome do personagem, resume a graça da história e é fácil de cantar.\n' +
  'Responda SOMENTE com JSON válido: {"versoes":["verso 1\\nverso 2\\nverso 3\\nverso 4","...","...","..."]}';

const SENSE_PROMPT =
  'Você revisa letras de música em português do Brasil. Recebe o assunto, uma letra em que falta uma estrofe e as opções para ela. ' +
  'Escolha a opção que faz mais sentido: frases naturais, claras sobre quem faz o quê, que combinam com a história e com o assunto. ' +
  'Descarte as que têm palavra colocada só para rimar. Não julgue a rima. ' +
  'Responda SOMENTE com o número da opção, ou 0 se nenhuma fizer sentido.';

const reviewPrompt = (question, { issue, song }) =>
  `${question}\n\nSua tentativa anterior tem um defeito (${issue}):\n${song.lyrics}\n\n` +
  'Reescreva no mesmo formato JSON, corrigindo o defeito: conte a história com as suas palavras, com rimas de palavras DIFERENTES e versos inéditos no [Verse 2].';

/** O pedido e a letra com o buraco no lugar da estrofe. */
const withGap = (request, lyrics, stanza) => `${request}\n\nLetra:\n${lyrics.split(stanza).join(MISSING)}`;

/** As versões da estrofe que vieram na resposta, limpas. */
function readStanzas(raw) {
  const text = String(raw || '');
  const obj = parseLooseJson(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  return (Array.isArray(obj.versoes) ? obj.versoes : []).map((version) =>
    String(Array.isArray(version) ? version.join('\n') : version)
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !/^\[.*\]$/.test(l))
      .join('\n')
  );
}

/**
 * Escreve a letra. question: o que vai para a IA (estilo, guia e pedido); request: só o pedido, para
 * conferir se a letra o copiou. Devolve a música (parseMusicaAI) ou lança, se nada veio no formato.
 */
async function writeLyrics({ question, systemPrompt, request, style, theme, isJingle = false, groupMessages = false }) {
  let best = null;
  let lastError = null;
  const better = (a, b) => !b || (!a.issue && b.issue) || (Boolean(a.issue) === Boolean(b.issue) && a.rhyme > b.rhyme);
  const perfect = () => best && !best.issue && best.rhyme === 1;

  /** Uma tentativa. Guarda a letra se for a melhor até aqui. */
  const attempt = async (prompt, options) => {
    try {
      const raw = await ai.askAI(prompt, { systemPrompt, groupMessages, maxRetries: 0, ...options });
      const song = parseMusicaAI(raw, style, theme);
      if (song.fallback) throw new Error('a resposta não veio no formato da letra');
      const made = { song, rhyme: lyricRhyme(song.lyrics), issue: isJingle ? null : findLyricIssues(song.lyrics, request) };
      if (better(made, best)) best = made;
    } catch (err) {
      lastError = err;
      console.log(`⚠️  !Musica: uma tentativa de letra falhou (${err.message})`);
    }
  };
  /** Das estrofes que rimam, a que faz mais sentido (null = nenhuma). */
  const pickBySense = async (gap, options) => {
    const list = options.map((stanza, i) => `OPÇÃO ${i + 1}:\n${stanza}`).join('\n\n');
    const raw = await ai.askAI(`${gap}\n\n${list}`, { ...quick, maxTokens: 10, systemPrompt: SENSE_PROMPT, groupMessages, maxRetries: 0 });
    return options[Number((/\d+/.exec(raw) || [])[0]) - 1] || null;
  };

  /** Troca as estrofes sem rima da melhor letra por estrofes novas, que rimam e fazem sentido. */
  const repair = async () => {
    for (const stanza of brokenStanzas(best.song.lyrics)) {
      const lyrics = best.song.lyrics.split('\n').map((l) => l.trim()).join('\n');
      const gap = withGap(request, lyrics, stanza);
      const place = (version) => lyrics.split(stanza).join(version);
      const others = new Set(gap.split('\n').map((l) => l.toLowerCase())); // verso copiado de outra estrofe não serve
      const good = (version) => {
        const lines = version.split('\n');
        return lines.length === 4 && lyricRhyme(version) === 1 && !lines.some((l) => others.has(l.toLowerCase())) && !findLyricIssues(place(version), request);
      };
      const options = new Set();
      for (let i = 0; i < REPAIRS; i++) {
        try {
          const raw = await ai.askAI(gap, { ...quick, systemPrompt: STANZA_PROMPT, groupMessages, maxRetries: 0 });
          readStanzas(raw).filter(good).forEach((version) => options.add(version));
          const chosen = options.size ? await pickBySense(gap, [...options]) : null;
          if (!chosen) continue;
          best = { song: { ...best.song, lyrics: place(chosen) }, rhyme: lyricRhyme(place(chosen)), issue: null };
          break;
        } catch (err) {
          console.log(`⚠️  !Musica: um conserto de rima falhou (${err.message})`);
        }
      }
    }
  };
  const quick = { maxTokens: 2048, reasoningEffort: 'none', search: false };
  const careful = { maxTokens: 8192, reasoningEffort: 'low' };

  if (isJingle || ai.cloudFor({ groupMessages })) {
    await attempt(question, careful);
    if (!best) await attempt(question, { ...quick, maxRetries: 2 });
    if (best && best.issue) {
      console.log(`🔄 !Musica: a letra precisa de revisão (${best.issue}) — pedindo outra...`);
      await attempt(reviewPrompt(question, best), { ...careful, search: false });
    }
  } else {
    const startedAt = Date.now();
    // a primeira insiste se o servidor estiver reiniciando; sem resposta nenhuma, não adianta seguir
    await attempt(question, { ...quick, maxRetries: 2 });
    for (let i = 1; i < DRAFTS && !perfect() && (best || i === 1); i++) await attempt(question, quick);
    if (best && best.issue) await attempt(reviewPrompt(question, best), quick);
    if (best && !best.issue) await repair();
    if (!best || best.issue || best.rhyme < GOOD_RHYME) {
      await attempt(question, { ...careful, search: false });
      if (best && !best.issue) await repair();
    }
    if (best) console.log(`✍️  !Musica: letra pronta em ${Math.round((Date.now() - startedAt) / 1000)}s (rima ${Math.round(best.rhyme * 100)}%)`);
  }
  if (!best) throw lastError;
  return best.song;
}

module.exports = { writeLyrics };
