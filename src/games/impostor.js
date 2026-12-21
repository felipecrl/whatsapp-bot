'use strict';

const fs = require('fs');
const path = require('path');

const SCORES_FILE = path.join(__dirname, '..', '..', 'data', 'impostor-scores.json');

// Guarda os IDs/chaves das frases já sorteadas no dia por grupo para não repetir seguidamente
const usedByChat = new Map(); // chatJid → { date, keys: Set<string> }

function todayKey() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
}

function norm(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function stripDevice(jid) {
  return String(jid || '').replace(/:\d+(?=@)/, '');
}

function isGoodCandidate(m) {
  if (!m || !m.texto || !m.autor) return false;
  if (!m.nome || m.nome === 'Alguém') return false;
  const t = m.texto.trim();
  if (t.startsWith('!')) return false;
  if (t.length < 18 || t.length > 240) return false;
  if (/https?:\/\/|www\./i.test(t)) return false;
  if (/@\d{7,}/.test(t)) return false; // evita menção numérica bruta de LID
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length < 4) return false;
  // só risada (kkk, haha, rsrs, huehue). Sem quantificador dentro de quantificador: a versão
  // anterior, (k+|ha+...)+, levava minutos numa gargalhada longa seguida de texto e travava o bot
  if (/^(?:k|h(?:a+|e+|ue+)|rs+)+$/i.test(t.replace(/\s+/g, ''))) return false;
  return true;
}

function msgKey(m) {
  return m.id || `${stripDevice(m.autor)}:${m.ts}:${m.texto.slice(0, 32)}`;
}

/**
 * Escolhe uma mensagem real de hoje do grupo para o !Impostor.
 * Retorna { quote } | { empty: true } | { tooFewAuthors: true }.
 */
function pickQuote(msgs, chatJid) {
  const candidates = (msgs || []).filter(isGoodCandidate);
  if (!candidates.length) return { empty: true };

  const distinctAuthors = new Set(candidates.map((m) => stripDevice(m.autor)));
  if (distinctAuthors.size < 2) return { tooFewAuthors: true };

  const today = todayKey();
  let state = usedByChat.get(chatJid);
  if (!state || state.date !== today) {
    state = { date: today, keys: new Set() };
    usedByChat.set(chatJid, state);
  }

  let pool = candidates.filter((m) => !state.keys.has(msgKey(m)));
  if (!pool.length) {
    state.keys.clear();
    pool = candidates;
  }

  const chosen = pool[Math.floor(Math.random() * pool.length)];
  state.keys.add(msgKey(chosen));
  return {
    quote: {
      autor: stripDevice(chosen.autor),
      nome: chosen.nome,
      texto: chosen.texto,
      hora: chosen.hora || '',
    },
  };
}

/**
 * Verifica se o palpite do usuário acertou o autor da frase.
 * Aceita @menção (mentionedIds) ou nome/apelido (>= 3 chars, sem acento).
 */
/** Nome sem acento, pontuação e emoji, para comparar palpites ("Paula!" = "paula"). */
function normWords(s) {
  return norm(s)
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * O palpite acerta quem disse a frase? Vale marcar a pessoa ou escrever o nome (inteiro, ou uma
 * parte com 3+ letras, no meio da frase: "acho que foi a bia"). Chute em várias pessoas na mesma
 * mensagem ("ana bia caio", ou marcando 2+) não vale — senão quem lista o grupo todo sempre ganha.
 * otherNames: nomes de quem mais falou hoje (as partes iguais ao nome do alvo não contam).
 */
function matchGuess({ text, mentionedIds, targetAutor, targetNome, otherNames = [] }) {
  const targetJid = stripDevice(targetAutor);
  const mentions = [...new Set((Array.isArray(mentionedIds) ? mentionedIds : []).map(stripDevice))];
  if (mentions.length) return mentions.length === 1 && mentions[0] === targetJid;

  const guess = normWords(text);
  if (guess.length < 3) return false;
  const words = new Set(guess.split(' '));

  const fullName = normWords(targetNome);
  if (!fullName) return false;
  const parts = fullName.split(' ').filter((p) => p.length >= 3);
  const saidFullName = guess === fullName || (fullName.length >= 3 && ` ${guess} `.includes(` ${fullName} `));
  const hitParts = parts.filter((p) => words.has(p));
  if (!saidFullName && !hitParts.length) return false;

  const targetParts = new Set(parts);
  const otherParts = otherNames.map((nome) => normWords(nome).split(' ').filter((p) => p.length >= 3));
  // citou outra pessoa junto ("paula ou bia")? não vale
  if (otherParts.some((ps) => ps.some((p) => !targetParts.has(p) && words.has(p)))) return false;
  // só disse uma parte que outra pessoa também tem ("ana", com Ana Paula e Ana Clara no grupo)? ambíguo
  if (!saidFullName && hitParts.every((p) => otherParts.some((ps) => ps.includes(p)))) return false;
  return true;
}

function loadScores() {
  try {
    return JSON.parse(fs.readFileSync(SCORES_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function saveScores(data) {
  fs.mkdirSync(path.dirname(SCORES_FILE), { recursive: true });
  const tmp = `${SCORES_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, SCORES_FILE);
}

/** Soma 1 ponto para quem acertou no grupo e retorna o novo total. */
function addPoint(chatJid, autor, nome) {
  const data = loadScores();
  if (!data[chatJid]) data[chatJid] = {};
  const jid = stripDevice(autor);
  const prev = data[chatJid][jid] || { nome: nome || 'Alguém', pts: 0 };
  prev.pts += 1;
  if (nome && nome !== 'Alguém') prev.nome = nome;
  data[chatJid][jid] = prev;
  saveScores(data);
  return prev.pts;
}

/** Ranking formatado do !Impostor no grupo. */
function formatRanking(chatJid) {
  const group = loadScores()[chatJid];
  const entries = group ? Object.values(group).sort((a, b) => b.pts - a.pts) : [];
  if (!entries.length) {
    return '🕵️ Ninguém pontuou no *!Impostor* aqui ainda. Bando de zero à esquerda.';
  }
  const medalhas = ['🥇', '🥈', '🥉'];
  const lines = ['🕵️ *PLACAR DO !IMPOSTOR*', ''];
  entries.slice(0, 10).forEach((e, i) => {
    const prefix = medalhas[i] || `${i + 1}.`;
    lines.push(`${prefix} ${e.nome} — ${e.pts} pt${e.pts > 1 ? 's' : ''}`);
  });
  return lines.join('\n');
}

module.exports = { pickQuote, matchGuess, addPoint, formatRanking };
