'use strict';
/**
 * A letra do !Musica. Na IA local, escreve rascunhos rápidos (sem raciocínio, ~2 s cada), fica com o
 * que mais rima e pede para consertar os versos que não rimam. Medido com o qwen3.8-flash-next: rima
 * igual ou melhor que uma letra com raciocínio, em ~10 s no lugar de ~60 s. Quem mede é o código
 * (rimas.js): pedir para a IA escolher a melhor não serve, ela vê rima onde não tem.
 * O modelo da internet escreve uma letra só, com raciocínio: cada pedido é pago. O jingle também.
 */
const ai = require('../services/ai');
const { parseMusicaAI, findLyricIssues } = require('./musica');
const { lyricRhyme, brokenRhymes } = require('./rimas');

const DRAFTS = 3;
const REPAIRS = 4;
const GOOD_RHYME = 0.8; // abaixo disso, tenta também uma letra com raciocínio

function repairPrompt(question, best) {
  if (best.issue) {
    return (
      `${question}\n\nSua tentativa anterior tem um defeito (${best.issue}):\n${best.song.lyrics}\n\n` +
      'Reescreva no mesmo formato JSON, corrigindo o defeito: conte a história com as suas palavras, com rimas de palavras DIFERENTES e versos inéditos no [Verse 2].'
    );
  }
  const pairs = brokenRhymes(best.song.lyrics).map(([a, b]) => `- "${a}" com "${b}"`).join('\n');
  return (
    `${question}\n\nEsta letra conta bem a história, mas alguns versos não rimam:\n${best.song.lyrics}\n\n` +
    `Pares que precisam rimar e não rimam:\n${pairs}\n\n` +
    'Reescreva só esses versos (se precisar, a estrofe deles), para o 2º e o 4º terminarem com palavras diferentes de mesmo som, ' +
    'como "carteira / solteira", com sentido na história. Mantenha o resto igual. Responda no mesmo formato JSON, com a letra completa.'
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
  const quick = { maxTokens: 2048, reasoningEffort: 'none', search: false };
  const careful = { maxTokens: 8192, reasoningEffort: 'low' };

  if (isJingle || ai.cloudFor({ groupMessages })) {
    await attempt(question, careful);
    if (!best) await attempt(question, { ...quick, maxRetries: 2 });
    if (best && best.issue) {
      console.log(`🔄 !Musica: a letra precisa de revisão (${best.issue}) — pedindo outra...`);
      await attempt(repairPrompt(question, best), { ...careful, search: false });
    }
  } else {
    const startedAt = Date.now();
    // a primeira insiste se o servidor estiver reiniciando; sem resposta nenhuma, não adianta seguir
    await attempt(question, { ...quick, maxRetries: 2 });
    for (let i = 1; i < DRAFTS && !perfect() && (best || i === 1); i++) await attempt(question, quick);
    for (let i = 0; i < REPAIRS && best && !perfect(); i++) await attempt(repairPrompt(question, best), quick);
    if (!best || best.issue || best.rhyme < GOOD_RHYME) await attempt(question, { ...careful, search: false });
    if (best) console.log(`✍️  !Musica: letra pronta em ${Math.round((Date.now() - startedAt) / 1000)}s (rima ${Math.round(best.rhyme * 100)}%)`);
  }
  if (!best) throw lastError;
  return best.song;
}

module.exports = { writeLyrics };
