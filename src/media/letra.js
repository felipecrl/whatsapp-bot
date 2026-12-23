'use strict';
/**
 * A letra do !Musica. Na IA local, escreve rascunhos rápidos (sem raciocínio, ~2 s cada), fica com o
 * mais fiel ao pedido e conserta só as estrofes que não rimam: pede 6 versões da estrofe, o código
 * filtra as que rimam e a IA escolhe a que faz mais sentido. (Pedir a letra inteira de novo fazia a IA repetir a mesma estrofe.) Quem mede é o código
 * (rimas.js): pedir para a IA escolher a melhor não serve, ela vê rima onde não tem.
 * O modelo da internet escreve uma letra só, com o raciocínio no alto: cada pedido é pago. O jingle também.
 */
const ai = require('../services/ai');
const { parseMusicaAI, findLyricIssues } = require('./musica');
const { lyricRhyme, brokenRhymes, brokenStanzas } = require('./rimas');

const DRAFTS = 3;
const REPAIRS = 3; // por estrofe
const GOOD_RHYME = 0.8; // abaixo disso, tenta também uma letra com raciocínio

const MISSING = '(ESTROFE QUE FALTA)';

// A estrofe ruim não aparece no pedido, nem exemplos de rima: a IA copiava os dois
const STANZA_PROMPT =
  'Você é um letrista brasileiro que escreve músicas engraçadas para um grupo de amigos adultos. ' +
  `Recebe o assunto e uma letra em que falta uma estrofe, marcada com ${MISSING}. Escreva 6 versões dessa estrofe, bem diferentes entre si.\n` +
  'Em cada versão:\n' +
  '- São 4 versos de 5 a 9 palavras, um por linha, que encaixam na história e falam do mesmo personagem.\n' +
  '- Cada verso é uma frase natural do português falado e deixa claro quem faz o quê. Quem ouve entende a cena de primeira.\n' +
  '- O 2º e o 4º verso terminam em palavras DIFERENTES com o mesmo som final. Cada versão usa outra rima, tirada do vocabulário da própria história.\n' +
  '- Todos os versos são novos: nada copiado das outras estrofes.\n' +
  '- Se for o refrão: versos de 3 a 7 palavras, com um gancho curto com o nome do personagem no 1º verso, que volta no 3º.\n' +
  '- Fique no assunto pedido: a estrofe fala do que o pedido conta, sem inventar outra história.\n' +
  'Responda só com as estrofes, em texto simples, com uma linha em branco entre elas, sem números nem títulos.';

const SENSE_PROMPT =
  'Você revisa letras de música em português do Brasil. Recebe o assunto, uma letra em que falta uma estrofe e as opções para ela. ' +
  'Escolha a opção que faz mais sentido: frases naturais, claras sobre quem faz o quê, que combinam com a história e com o assunto. ' +
  'Descarte as que têm palavra colocada só para rimar. Não julgue a rima. ' +
  'Responda SOMENTE com o número da opção, ou 0 se nenhuma fizer sentido.';

const FAITHFUL_PROMPT =
  'Você revisa letras de música em português do Brasil. Recebe o assunto pedido e as letras escritas para ele. ' +
  'Escolha a melhor nestes critérios, nesta ordem: 1) conta o que o pedido diz, com a mesma pessoa fazendo a mesma coisa, sem trocar por outra história; ' +
  '2) a história tem começo, meio e fim, e cada verso é claro e natural. Não julgue a rima. ' +
  'Responda SOMENTE com o número da letra.';

const reviewPrompt = (question, { issue, song }) =>
  `${question}\n\nSua tentativa anterior tem um defeito (${issue}):\n${song.lyrics}\n\n` +
  'Reescreva no mesmo formato JSON, corrigindo o defeito: conte a história com as suas palavras, com rimas de palavras DIFERENTES e versos inéditos no [Verse 2].';

/** O pedido e a letra com o buraco no lugar da estrofe. */
const withGap = (request, lyrics, stanza) => `${request}\n\nLetra:\n${lyrics.split(stanza).join(MISSING)}`;

/** As estrofes que vieram na resposta. Texto simples: no JSON, a IA esquecia o fim e perdia todas. */
function readStanzas(raw) {
  const blocks = String(raw || '')
    .replace(/\r/g, '')
    .split(/\n\s*\n/)
    .map((block) =>
      block
        .split('\n')
        .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim())
        .filter((l) => l && !/^\[.*\]$/.test(l) && !/^\W*(?:vers[ãa]o|estrofe|op[çc][ãa]o)\b.*\d/i.test(l) && !/^[-*_]+$/.test(l))
    )
    .filter((lines) => lines.length);
  // sem a linha em branco entre as estrofes: de 4 em 4 versos
  return blocks.flatMap((lines) => {
    if (lines.length % 4) return [];
    return Array.from({ length: lines.length / 4 }, (_, i) => lines.slice(i * 4, i * 4 + 4).join('\n'));
  });
}

/**
 * Escreve a letra. question: o que vai para a IA (estilo, guia e pedido); request: só o pedido, para
 * conferir se a letra o copiou. Devolve a música (parseMusicaAI) ou lança, se nada veio no formato.
 */
async function writeLyrics({ question, systemPrompt, request, style, theme, isJingle = false, groupMessages = false }) {
  const cloud = Boolean(ai.cloudFor({ groupMessages }));
  let best = null;
  let lastError = null;
  const better = (a, b) => !b || (!a.issue && b.issue) || (Boolean(a.issue) === Boolean(b.issue) && a.rhyme > b.rhyme);

  /** Uma tentativa. Guarda a letra se for a melhor até aqui. */
  const attempt = async (prompt, options, keep = (made) => better(made, best) && (best = made)) => {
    try {
      const raw = await ai.askAI(prompt, { systemPrompt, groupMessages, maxRetries: 0, ...options });
      const song = parseMusicaAI(raw, style, theme);
      if (song.fallback) throw new Error('a resposta não veio no formato da letra');
      const made = { song, rhyme: lyricRhyme(song.lyrics), issue: isJingle ? null : findLyricIssues(song.lyrics, request, { onlyCopied: cloud }) };
      keep(made);
    } catch (err) {
      lastError = err;
      console.log(`⚠️  !Musica: uma tentativa de letra falhou (${err.message})`);
    }
  };
  /** A IA escolhe uma das opções pelo sentido (null = nenhuma). A rima fica com o código. */
  const pick = async (prompt, context, options) => {
    const list = options.map((text, i) => `OPÇÃO ${i + 1}:\n${text}`).join('\n\n');
    const raw = await ai.askAI(`${context}\n\n${list}`, { ...quick, maxTokens: 10, systemPrompt: prompt, groupMessages, maxRetries: 0 });
    return Number((/\d+/.exec(raw) || [])[0]) - 1;
  };

  /** Escreve os rascunhos e fica com o mais fiel ao pedido: a rima se conserta depois, a história não. */
  const draft = async () => {
    const drafts = [];
    const keep = (made) => drafts.push(made);
    // a primeira insiste se o servidor estiver reiniciando; sem resposta nenhuma, não adianta seguir
    await attempt(question, { ...quick, maxRetries: 2 }, keep);
    for (let i = 1; i < DRAFTS && (drafts.length || i === 1); i++) await attempt(question, quick, keep);
    const clean = drafts.filter((d) => !d.issue);
    const list = clean.length ? clean : drafts;
    let chosen = null;
    if (list.length > 1) {
      try {
        chosen = list[await pick(FAITHFUL_PROMPT, request, list.map((d) => d.song.lyrics))];
      } catch (err) {
        console.log(`⚠️  !Musica: não consegui comparar os rascunhos (${err.message})`);
      }
    }
    best = chosen || list.sort((a, b) => b.rhyme - a.rhyme)[0] || null;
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
          const list = [...options];
          const chosen = list.length ? list[await pick(SENSE_PROMPT, gap, list)] : null;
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
  // letra é trabalho de criação: com o esforço no mínimo, o modelo da internet entrega a primeira ideia que tem
  const careful = { maxTokens: 8192, reasoningEffort: cloud ? 'high' : 'low', search: false };

  if (isJingle || cloud) {
    await attempt(question, careful);
    if (!best) await attempt(question, { ...quick, maxRetries: 2 });
    if (best && best.issue) {
      console.log(`🔄 !Musica: a letra precisa de revisão (${best.issue}) — pedindo outra...`);
      await attempt(reviewPrompt(question, best), careful);
    }
  } else {
    const startedAt = Date.now();
    await draft();
    if (best && best.issue) await attempt(reviewPrompt(question, best), quick);
    if (best && !best.issue) await repair();
    if (!best || best.issue || best.rhyme < GOOD_RHYME) {
      await attempt(question, careful);
      if (best && !best.issue) await repair();
    }
    if (best) console.log(`✍️  !Musica: letra pronta em ${Math.round((Date.now() - startedAt) / 1000)}s (rima ${Math.round(best.rhyme * 100)}%)`);
  }
  if (!best) throw lastError;
  return best.song;
}

module.exports = { writeLyrics };
