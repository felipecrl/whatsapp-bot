'use strict';
/**
 * Texto do bot ↔ Telegram.
 * Saída: os comandos escrevem com a marcação do WhatsApp (*negrito*, _itálico_, ```código```) e
 * citam pessoas como "@ID"; aqui vira o HTML do Telegram, dividido no limite de cada mensagem.
 * Entrada: menções viram "@ID", como no WhatsApp, e "/comando" vira "!comando".
 */
const config = require('../config');
const settings = require('../core/settings');
const { fromTelegramId, toTelegramId } = require('../core/ids');

const MAX_TEXT = 3900; // o limite é 4096; sobra para os nomes que entram no lugar dos IDs
const MAX_CAPTION = 1000; // o limite é 1024

const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const BOLD_RE = /(?<![\p{L}\p{N}*])(\*{1,2})(?!\s)([^*\n]+?)(?<!\s)\1(?![\p{L}\p{N}*])/gu;
const ITALIC_RE = /(?<![\p{L}\p{N}_])_(?!\s)([^\n]+?)(?<!\s)_(?![\p{L}\p{N}_])/gu;

/** Negrito e itálico de um trecho já escapado. Marcação cruzada (*a _b* c_) fica como texto. */
function formatInline(html) {
  return html
    .replace(BOLD_RE, '<b>$2</b>')
    .replace(ITALIC_RE, (all, inner) => (/<\/?b>/.test(inner.replace(/<b>[^<]*<\/b>/g, '')) ? all : `<i>${inner}</i>`));
}

/**
 * Marcação do WhatsApp → HTML do Telegram. `mentions` são os IDs citados e nameOf(id) dá o nome:
 * "@123456" vira um link com o nome da pessoa (que recebe a notificação).
 */
function toHtml(text, mentions = [], nameOf = () => '') {
  const parts = escapeHtml(text).split(/(```[\s\S]+?```|`[^`\n]+`)/);
  let html = parts
    .map((part, i) => {
      if (i % 2 === 0) return formatInline(part);
      return part.startsWith('```') ? `<pre>${part.slice(3, -3).trim()}</pre>` : `<code>${part.slice(1, -1)}</code>`;
    })
    .join('');
  for (const jid of new Set(mentions)) {
    const id = fromTelegramId(jid);
    if (!/^\d+$/.test(id)) continue; // "@usuario" o próprio Telegram já transforma em link
    const link = `<a href="tg://user?id=${id}">@${escapeHtml(nameOf(jid) || 'você')}</a>`;
    html = html.replace(new RegExp(`@${id}(?!\\d)`, 'g'), () => link);
  }
  return html;
}

/** Divide um texto longo em mensagens, de preferência entre linhas (a marcação não passa de uma linha). */
function splitText(text, max = MAX_TEXT) {
  const out = [];
  let rest = String(text);
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n', max);
    if (cut < max / 2) cut = rest.lastIndexOf(' ', max);
    if (cut < max / 2) cut = /[\uD800-\uDBFF]/.test(rest[max - 1]) ? max - 1 : max; // não parte um emoji ao meio
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\s/, '');
  }
  if (rest.trim() || !out.length) out.push(rest);
  return out;
}

function cutCaption(text) {
  const s = String(text || '');
  return s.length > MAX_CAPTION ? `${splitText(s, MAX_CAPTION - 1)[0]}…` : s;
}

const plainName = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^[^\p{L}\p{N}]+/u, '');

/**
 * "/pesquisa x" e "/pesquisa@meu_bot x" → "!pesquisa x", com o nome em vigor do comando (o painel
 * pode mudar) e sem exigir acento: /votacao = !votação. "/algo" que não é comando daqui fica como
 * está (pode ser para outro bot do grupo), a não ser que venha endereçado a este bot.
 */
function slashToCommand(text, botUsername) {
  const m = /^\/([\p{L}\p{N}_]+)(?:@(\w+))?(?=\s|$)/u.exec(text);
  if (!m) return text;
  const forMe = !!m[2] && m[2].toLowerCase() === String(botUsername || '').toLowerCase();
  if (m[2] && !forMe) return text;
  const name = plainName(m[1]);
  const names = [...settings.COMMANDS.map(([, field]) => config[field]), '!vote', '!voto', '!sticker'];
  const command = names.find((c) => plainName(c) === name) || (forMe ? `!${name}` : null);
  return command ? command + text.slice(m[0].length) : text;
}

/**
 * Lê o texto de uma mensagem do Telegram. idOf(usuario) devolve o ID de quem o bot já viu.
 * - body: o texto para os comandos, com as menções como "@ID"
 * - display: o texto como as pessoas veem (vai para o histórico do dia)
 * - mentionedIds: quem foi citado. De um @usuario que o bot nunca viu só se sabe o nome: ele vira
 *   "usuario@tg", que não bate com ninguém do histórico (igual a quem não falou hoje).
 */
function parseIncoming(message, { botUsername, idOf }) {
  const original = String(message.text || message.caption || '');
  const entities = (message.entities || message.caption_entities || [])
    .filter((e) => e.type === 'mention' || e.type === 'text_mention')
    .sort((a, b) => a.offset - b.offset);
  let body = '';
  let display = '';
  let at = 0;
  const mentionedIds = [];
  for (const e of entities) {
    const before = original.slice(at, e.offset);
    const label = original.slice(e.offset, e.offset + e.length);
    at = e.offset + e.length;
    const username = e.type === 'mention' ? label.slice(1).toLowerCase() : '';
    const id = e.type === 'text_mention' ? toTelegramId(e.user.id) : idOf(username) || toTelegramId(username);
    mentionedIds.push(id);
    body += `${before}@${fromTelegramId(id)}`;
    display += before + (label.startsWith('@') ? label : `@${label}`);
  }
  body = slashToCommand(body + original.slice(at), botUsername);
  display += original.slice(at);
  return { body, display: body.startsWith('!') ? body : display, mentionedIds };
}

module.exports = { cutCaption, parseIncoming, slashToCommand, splitText, toHtml };
