/**
 * 📝 Log diário de histórico em arquivo — data/historia/AAAA-MM-DD.jsonl.
 * Uma linha JSON por mensagem dos grupos permitidos (texto ou mídia).
 * Arquivo de dias anteriores é deletado automaticamente: só existe "hoje".
 * Best-effort: falha de log NUNCA quebra o processamento da mensagem.
 */

const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', '..', 'data', 'historia');

const TIMEZONE = 'America/Sao_Paulo';

/** Chave de data em São Paulo (ex.: 2026-12-16). */
function localDateKey(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE }).format(d);
}

function stripDevice(jid) {
  return String(jid || '').replace(/:\d+(?=@)/, '');
}

/** Apende uma entrada no arquivo de hoje (cria pasta/arquivo se preciso). */
async function append(entry) {
  fs.mkdirSync(DIR, { recursive: true });
  const arquivo = path.join(DIR, `${localDateKey()}.jsonl`);
  await fs.promises.appendFile(arquivo, JSON.stringify(entry) + '\n');
}

const nomesCache = new Map();

/**
 * Loga uma mensagem de grupo: resolve o nome do remetente
 * (uma vez por pessoa, em cache) e grava no arquivo do dia.
 */
async function logGroupMessage(msg) {
  const chatId = msg.fromMe ? msg.to : msg.from;
  const autor = stripDevice(msg.author || msg.from);
  let nome = nomesCache.get(autor) || (msg._data && msg._data.notifyName) || '';
  if (!nome) {
    try {
      nome = (await msg.getContact()).pushname || 'Alguém';
    } catch {
      nome = 'Alguém';
    }
  }
  if (!nomesCache.has(autor)) {
    if (nome !== 'Alguém') {
      if (nomesCache.size > 2000) nomesCache.clear();
      nomesCache.set(autor, nome);
    }
  }
  // historyText (Telegram): as menções com o @nome, em vez do ID que os comandos leem no body
  const texto = (msg.historyText || msg.body || '').trim().replace(/\s+/g, ' ');
  await append({
    id: msg.id && msg.id._serialized ? msg.id._serialized : undefined,
    chatId,
    ts: Number(msg.timestamp) || Math.floor(Date.now() / 1000),
    autor,
    nome,
    texto,
    midia: !texto,
  });
}

/** Entradas de HOJE (filtradas por chatId quando informado; [] se não houver arquivo). */
async function readToday(chatId = null) {
  let raw;
  try {
    raw = await fs.promises.readFile(path.join(DIR, `${localDateKey()}.jsonl`), 'utf8');
  } catch {
    return [];
  }
  const out = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line);
      if (chatId && entry.chatId !== chatId) continue;
      out.push(entry);
    } catch {
      /* linha corrompida — ignora */
    }
  }
  return out;
}

/** Remove arquivos de dias que não são hoje (chamado no start). Retorna qtd removida. */
async function cleanup() {
  let arquivos;
  try {
    arquivos = await fs.promises.readdir(DIR);
  } catch {
    return 0;
  }
  const hoje = localDateKey();
  let removidos = 0;
  for (const nomeArquivo of arquivos) {
    if (nomeArquivo.endsWith('.jsonl') && !nomeArquivo.startsWith(hoje)) {
      await fs.promises.unlink(path.join(DIR, nomeArquivo)).catch(() => {});
      removidos++;
    }
  }
  return removidos;
}

/**
 * Completa o arquivo do dia com mensagens que o bot não viu ao vivo (ele estava desligado),
 * vindas do histórico do WhatsApp. Grava só as que ainda não estão no arquivo (pelo id).
 */
async function appendMissing(chatId, fileEntries, cache) {
  const jaTem = new Set(fileEntries.map((e) => e.id).filter(Boolean));
  const novas = [];
  for (const m of cache.msgs || []) {
    if (m.id && !jaTem.has(m.id)) novas.push({ id: m.id, chatId, ts: m.ts, autor: m.autor, nome: m.nome, texto: m.texto, midia: false });
  }
  for (const m of cache.mediaMsgs || []) {
    if (m.id && !jaTem.has(m.id)) novas.push({ id: m.id, chatId, ts: m.ts, autor: m.autor, nome: m.nome || 'Alguém', texto: '', midia: true });
  }
  if (!novas.length) return 0;
  novas.sort((a, b) => a.ts - b.ts);
  fs.mkdirSync(DIR, { recursive: true });
  await fs.promises.appendFile(
    path.join(DIR, `${localDateKey()}.jsonl`),
    novas.map((e) => JSON.stringify(e)).join('\n') + '\n'
  );
  return novas.length;
}

/** Nome de exibição já visto para esse autor (sem consultar o WhatsApp); '' se não houver. */
function cachedName(autor) {
  return nomesCache.get(stripDevice(autor)) || '';
}

module.exports = { append, logGroupMessage, readToday, cleanup, cachedName, appendMissing, localDateKey };
