'use strict';
/** Ajudantes das mensagens: entrega no app certo (deliver), envio seguro (respostas nunca viram comando), menções, ids e quem é admin. */

const config = require('../config');
const settings = require('./settings');
const { isTelegramId } = require('./ids');

// 🩺 Auto-recuperação da aba do WhatsApp Web (criado em createBot)
let wa = null;
/** Registra o guardião da aba (chamado uma vez em createBot). */
function setWa(guard) {
  wa = guard;
  return guard;
}

/**
 * Envio que sobrevive à aba do WhatsApp morrer (reinicia o cliente e tenta de novo). `target` é a
 * mensagem ou a conversa: as do Telegram vão direto, sem esperar o WhatsApp estar no ar.
 */
function deliver(target, label, fn) {
  return wa && target.platform !== 'telegram' ? wa.run(label, fn) : fn();
}

/**
 * 🛡️ Nada que o bot envia pode virar comando. O message_create também recebe as mensagens
 * do próprio número (fromMe) e as trata como comandos do dono — então uma boas-vindas
 * "{nome} entrou" com alguém chamado "!Grupos", ou uma resposta da IA começando com "!",
 * rodaria como admin. Todo envio passa por client.sendMessage (inclusive chat.sendMessage
 * e msg.reply); se o texto ou a legenda começa com "!", ganha um caractere invisível na
 * frente e deixa de começar com "!". Os comandos que você digita no celular não passam
 * por aqui e continuam funcionando.
 */
const ZERO_WIDTH_SPACE = '\u200B';

function neutralizeCommandText(text) {
  return typeof text === 'string' && /^\s*!/.test(text) ? ZERO_WIDTH_SPACE + text : text;
}

function neutralizeOutgoingCommands(client) {
  const original = client.sendMessage.bind(client);
  client.sendMessage = (chatIdTo, content, options = {}) => {
    const opts =
      options && typeof options.caption === 'string'
        ? { ...options, caption: neutralizeCommandText(options.caption) }
        : options;
    return original(chatIdTo, neutralizeCommandText(content), opts);
  };
}

/** Normaliza nome para comparação (minúsculas, sem acento). */
function normName(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

/** Envia texto num chat sobrevivendo à aba do WhatsApp reiniciar (waGuard). */
function sendToChat(chat, text, label = 'enviar mensagem') {
  return deliver(chat, label, () => chat.sendMessage(text));
}

async function replyWithMention(msg, body) {
  try {
    await deliver(msg, 'responder', () => msg.reply(body, undefined, { mentions: [senderId(msg)] }));
  } catch {
    await deliver(msg, 'responder', () => msg.reply(body.replace(/^@\S+\s*/, '')));
  }
}

function shortId(jid) {
  return String(jid).split('@')[0];
}

/**
 * ID do chat (grupo ou DM) da mensagem.
 * ⚠️ No whatsapp-web.js, quando msg.fromMe === true, o chat fica em msg.to
 * (msg.from passa a ser o próprio número conectado).
 */
function chatId(msg) {
  return msg.fromMe ? msg.to : msg.from;
}

/** Remove o sufixo de dispositivo (":XX") de um deviceWid (ex.: 5531...:12@c.us → 5531...@c.us). */
function stripDevice(jid) {
  return String(jid || '').replace(/:\d+(?=@)/, '');
}

/**
 * IDs mencionados na mensagem.
 * No whatsapp-web.js 1.34.8 o campo correto é msg.mentionedIds (não msg.mentions).
 */
function getMentionedIds(msg) {
  const raw = Array.isArray(msg.mentionedIds) ? msg.mentionedIds : [];
  return raw
    .map((m) => (typeof m === 'object' && m !== null ? m._serialized || m.user : m))
    .map((m) => stripDevice(m))
    .filter(Boolean);
}

/** Nome de exibição de uma pessoa, no app de onde veio a mensagem; '' se não der para saber. */
async function contactName(msg, jid) {
  try {
    const c = await msg.client.getContactById(jid);
    return (c && (c.pushname || c.name || c.shortName)) || '';
  } catch {
    return '';
  }
}

/**
 * Troca as @menções do texto (que chegam como número/LID, ex.: "@5531999...") pelo nome da pessoa.
 * Sem isso a IA recebe só números e inventa quem é a pessoa.
 */
async function resolveMentionNames(msg, text) {
  let out = String(text || '');
  for (const jid of getMentionedIds(msg)) {
    const num = jid.split('@')[0];
    const nome = await contactName(msg, jid);
    if (nome) out = out.replace(new RegExp(`@${num}\\b`, 'g'), nome);
  }
  return out;
}

/**
 * ID de QUEM enviou a mensagem (chave do rate limiter e das menções).
 * ⚠️ Em GRUPOS, msg.from é o ID do GRUPO — o remetente real fica em msg.author.
 * (Antes usávamos msg.from, o que fazia TODOS os membros do grupo
 * compartilharem a mesma cota de 3/dia. BUG corrigido.)
 * Remove também sufixo ":XX" de deviceWid em mensagens fromMe para evitar erro
 * em getContactById/getAlternateUserWid e manter cota/isAdmin consistentes.
 */
function senderId(msg) {
  return stripDevice(msg.author || msg.from);
}

/**
 * true se o próprio dono chamou !Grupos — liberado mesmo fora de ALLOWED_GROUPS / DMs. No WhatsApp
 * o dono é o número do bot (fromMe); no Telegram o bot não é uma pessoa: vale quem está em ADMIN_IDS.
 */
function isOwnListGroups(msg) {
  if (!msg.body || !(msg.platform === 'telegram' ? isAdmin(msg) : msg.fromMe)) return false;
  const lower = msg.body.trim().toLowerCase();
  return lower === config.listGroupsCommand || lower.startsWith(config.listGroupsCommand + ' ');
}

/**
 * true se o remetente é admin (dono do bot).
 * Admin = o PRÓPRIO NÚMERO do bot (fromMe ou client.info.wid)
 *        + qualquer JID listado em ADMIN_IDS no .env.
 */
/**
 * ADMIN_IDS aceita número puro (5511999999999), @c.us, @lid ou, no Telegram, 123456789@tg. Nos grupos em que o WhatsApp
 * identifica as pessoas por @lid, o autor chega como "123...@lid" e não bateria com o número:
 * no 'ready' o bot pergunta ao WhatsApp a outra forma de cada admin e guarda as duas.
 */
function normalizeAdminId(id) {
  const s = String(id).trim();
  if (!s.includes('@')) return `${s.replace(/\D/g, '')}@c.us`;
  return stripDevice(s);
}
let adminIds = new Set(config.adminIds.map(normalizeAdminId));
let adminClient = null;

async function resolveAdminIds(client) {
  adminClient = client;
  const onWhatsapp = [...adminIds].filter((id) => !isTelegramId(id));
  if (!onWhatsapp.length || typeof client.getContactLidAndPhone !== 'function') return;
  try {
    const before = adminIds.size;
    const pairs = await client.getContactLidAndPhone(onWhatsapp);
    for (const p of pairs || []) {
      if (p && p.lid) adminIds.add(stripDevice(p.lid));
      if (p && p.pn) adminIds.add(stripDevice(p.pn));
    }
    if (adminIds.size > before) console.log(`ℹ️  ADMIN_IDS: ${adminIds.size - before} ID(s) @lid/número equivalentes reconhecidos`);
  } catch (err) {
    console.warn(`⚠️  ADMIN_IDS: não consegui buscar os IDs @lid dos admins (${err.message})`);
  }
}

// O painel mudou os admins: refaz a lista e busca de novo a forma @lid de cada um
settings.onChange((key) => {
  if (key !== 'ADMIN_IDS') return;
  adminIds = new Set(config.adminIds.map(normalizeAdminId));
  if (adminClient) resolveAdminIds(adminClient).catch(() => {});
});

function isAdmin(msg) {
  if (msg.fromMe) return true;
  const sender = senderId(msg);
  if (!sender) return false;
  if (adminIds.has(sender)) return true;
  const ownId = msg.client?.info?.wid?._serialized;
  return !!ownId && ownId === sender;
}

module.exports = { chatId, contactName, deliver, getMentionedIds, isAdmin, isOwnListGroups, neutralizeOutgoingCommands, normName, replyWithMention, resolveAdminIds, resolveMentionNames, sendToChat, senderId, setWa, shortId, stripDevice };
