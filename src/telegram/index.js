'use strict';
/**
 * 📨 Telegram: recebe as mensagens pela Bot API (getUpdates, sem abrir porta nenhuma) e as entrega
 * no mesmo formato do whatsapp-web.js que os comandos já usam (msg.reply, msg.getChat,
 * chat.sendMessage, msg.downloadMedia...). O que muda é `platform: 'telegram'` e o final dos IDs
 * (@tg, core/ids.js). Liga com TELEGRAM_BOT_TOKEN no .env.
 *
 * Diferenças do Telegram que aparecem aqui:
 * - o bot só recebe as mensagens comuns do grupo com o Privacy Mode desligado ou sendo admin;
 * - não dá para buscar mensagens antigas: o chat não tem fetchMessages. As que chegaram com o bot
 *   desligado (o Telegram guarda por até 24 h) vêm marcadas como `stale`: entram no histórico do
 *   dia, mas não rodam comando;
 * - um bot não recebe as próprias mensagens, então fromMe é sempre false.
 */
const path = require('path');
const sharp = require('sharp');
const config = require('../config');
const api = require('./api');
const store = require('./store');
const { cutCaption, parseIncoming, splitText, toHtml } = require('./text');
const botStatus = require('../core/botStatus');
const settings = require('../core/settings');
const { fromTelegramId, isGroupId, toTelegramId } = require('../core/ids');

const POLL_SEC = 50; // o getUpdates fica aberto esperando mensagem por até 50 s
const STALE_SEC = 5 * 60; // mensagem mais velha que isso não roda comando
const RETRY_MS = [1000, 3000, 10000, 30000];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fullName = (user) => [user.first_name, user.last_name].filter(Boolean).join(' ') || user.username || 'Alguém';

let me = null; // o próprio bot (getMe)

// ===== Envio =====
/** Manda com a formatação; se o Telegram não entender a marcação, manda o texto puro. */
async function sendFormatted(method, params, field, text, mentions, options) {
  try {
    return await api.call(method, { ...params, [field]: toHtml(text, mentions, store.nameOf), parse_mode: 'HTML' }, options);
  } catch (err) {
    if (err.code !== 400 || !/parse entities/i.test(err.message)) throw err;
    return api.call(method, { ...params, [field]: text }, options);
  }
}

/** MessageMedia (whatsapp-web.js) → o método do Telegram que mostra aquele tipo de arquivo. */
async function sendMedia(target, media, { caption, sendMediaAsSticker, sendMediaAsDocument }) {
  const mimetype = String(media.mimetype || 'application/octet-stream').split(';')[0];
  const data = Buffer.from(media.data, 'base64');
  const filename = media.filename || 'arquivo';
  if (sendMediaAsSticker) {
    const webp = await sharp(data).resize(512, 512, { fit: 'inside' }).webp({ quality: 90 }).toBuffer();
    const file = { field: 'sticker', data: webp, filename: `${path.parse(filename).name}.webp`, mimetype: 'image/webp' };
    return api.call('sendSticker', target, { file });
  }
  const [kind] = mimetype.split('/');
  const [method, field] =
    (!sendMediaAsDocument && { image: ['sendPhoto', 'photo'], video: ['sendVideo', 'video'], audio: ['sendAudio', 'audio'] }[kind]) ||
    ['sendDocument', 'document'];
  const params = method === 'sendVideo' ? { ...target, supports_streaming: true } : target;
  const options = { file: { field, data, filename, mimetype } };
  return caption ? sendFormatted(method, params, 'caption', cutCaption(caption), [], options) : api.call(method, params, options);
}

/** Texto (dividido se for longo) ou mídia. `replyTo` = a mensagem que está sendo respondida. */
async function sendTo(jid, content, options = {}, { threadId, replyTo } = {}) {
  const target = { chat_id: fromTelegramId(jid), message_thread_id: threadId };
  const reply = replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {};
  const opts = options || {};
  if (content && typeof content === 'object' && content.data) return sendMedia({ ...target, ...reply }, content, opts);
  let first = null;
  for (const [i, part] of splitText(content).entries()) {
    const params = i === 0 ? { ...target, ...reply } : target;
    const sent = await sendFormatted('sendMessage', params, 'text', part, opts.mentions || []);
    if (!first) first = sent;
  }
  return first;
}

// ===== O "client" que os comandos veem em msg.client =====
const client = {
  platform: 'telegram',
  info: null, // { pushname, wid } do bot, depois do getMe
  sendMessage: (jid, content, options) => sendTo(jid, content, options),
  /** Grupos que o bot já viu, com o número de membros de agora. */
  async getChats() {
    return Promise.all(
      store.groups().map(async (g) => {
        const members = await api
          .call('getChatMemberCount', { chat_id: fromTelegramId(g.id) }, { timeoutMs: 5000 })
          .catch(() => g.members);
        store.rememberGroup(g.id, g.name, members);
        return { ...makeChat(g.id, g.name), memberCount: members };
      })
    );
  },
  async getContactById(jid) {
    const id = fromTelegramId(jid);
    const name = store.nameOf(jid) || (/^-?\d+$/.test(id) ? '' : id);
    return name ? { pushname: name, name } : null;
  },
};

function makeChat(jid, name, threadId) {
  return {
    platform: 'telegram',
    id: { _serialized: jid },
    name,
    isGroup: isGroupId(jid),
    sendMessage: (content, options) => sendTo(jid, content, options, { threadId }),
    sendStateTyping: () =>
      api.call('sendChatAction', { chat_id: fromTelegramId(jid), message_thread_id: threadId, action: 'typing' }),
  };
}

// ===== Recebimento =====
/** A imagem que dá para usar de uma mensagem: { fileId, mimetype, type }, ou null. */
function imageOf(m) {
  if (m.photo && m.photo.length) return { fileId: m.photo[m.photo.length - 1].file_id, mimetype: 'image/jpeg', type: 'image' };
  if (m.document && /^image\//.test(m.document.mime_type || '')) {
    return { fileId: m.document.file_id, mimetype: m.document.mime_type, type: 'image' };
  }
  if (m.sticker) {
    // figurinha animada ou de vídeo não abre como imagem: usa a miniatura
    const still = m.sticker.is_animated || m.sticker.is_video ? m.sticker.thumbnail : m.sticker;
    if (still) return { fileId: still.file_id, mimetype: 'image/webp', type: 'sticker' };
  }
  return null;
}

/** Quem mandou. Admin anônimo e canal não têm pessoa: quem assina é o grupo ou o canal. */
function authorOf(m) {
  if (m.sender_chat) return { id: toTelegramId(m.sender_chat.id), name: m.sender_chat.title || 'Alguém', user: null };
  return { id: toTelegramId(m.from.id), name: fullName(m.from), user: m.from };
}

function makeMessage(m) {
  const jid = toTelegramId(m.chat.id);
  const author = authorOf(m);
  const image = imageOf(m);
  const quoted = m.reply_to_message;
  const { body, display, mentionedIds } = parseIncoming(m, { botUsername: me && me.username, idOf: store.idOf });
  const threadId = m.is_topic_message ? m.message_thread_id : undefined;
  return {
    platform: 'telegram',
    client,
    id: { _serialized: `${m.chat.id}_${m.message_id}@tg` },
    fromMe: false,
    from: jid,
    to: me ? toTelegramId(me.id) : '',
    author: author.id,
    _data: { notifyName: author.name },
    timestamp: m.date,
    stale: Date.now() / 1000 - m.date > STALE_SEC,
    body,
    historyText: display,
    mentionedIds,
    type: image ? image.type : 'chat',
    hasMedia: !!image,
    hasQuotedMsg: !!quoted,
    getQuotedMessage: async () => (quoted ? makeMessage(quoted) : null),
    getContact: async () => ({ pushname: author.name, name: author.name }),
    getChat: async () => makeChat(jid, m.chat.title || author.name, threadId),
    async downloadMedia() {
      if (!image) return null;
      return { mimetype: image.mimetype, data: (await api.download(image.fileId)).toString('base64') };
    },
    reply: (content, _chatId, options) => sendTo(jid, content, options, { threadId, replyTo: m.message_id }),
  };
}

const rememberPerson = (user) => store.rememberUser(toTelegramId(user.id), fullName(user), user.username || '');

/** /start na conversa direta: o Telegram pede isso antes de o bot poder falar com a pessoa. */
async function handleStart(m) {
  const id = toTelegramId(m.from.id);
  console.log(`📨 Telegram: ${fullName(m.from)} abriu conversa com o bot (ID ${id})`);
  await sendTo(
    toTelegramId(m.chat.id),
    `Oi, ${fullName(m.from)}! ` +
      (config.allowDirect ? `Manda ${config.helpCommand} para ver o que eu faço.` : 'Eu respondo nos grupos em que estou liberado.') +
      `\n\nSeu ID aqui no bot: ${id}`
  );
}

/** O grupo virou supergrupo (acontece sozinho, ex.: ao dar admin ao bot) e o ID mudou: as regras vão junto. */
function migrateGroup(oldId, newId, name) {
  store.forgetGroup(oldId);
  store.rememberGroup(newId, name);
  const changes = {};
  if (config.groups.includes(oldId)) changes.ALLOWED_GROUPS = config.groups.map((id) => (id === oldId ? newId : id)).join(',');
  if (config.groupCommands.has(oldId)) {
    const rules = [...config.groupCommands].map(([id, cmds]) => [id === oldId ? newId : id, cmds]);
    changes.GROUP_COMMANDS = settings.formatGroupCommands(new Map(rules));
  }
  if (Object.keys(changes).length) settings.update(config, changes);
  console.log(`📨 Telegram: o grupo "${name}" mudou de ID (${oldId} → ${newId})${Object.keys(changes).length ? '; as regras dele foram atualizadas' : ''}`);
}

async function handleMessage(m, { accepts, onMessage, onGroupNotice }) {
  const jid = toTelegramId(m.chat.id);
  const isGroup = isGroupId(jid);
  if (m.migrate_to_chat_id) return migrateGroup(jid, toTelegramId(m.migrate_to_chat_id), m.chat.title || '');
  if (m.migrate_from_chat_id) return undefined; // o mesmo aviso, do lado do grupo novo
  if (!isGroup && /^\/start(\s|$)/.test(m.text || '')) return handleStart(m);
  if (isGroup) noteGroup(jid, m.chat.title || '(sem nome)');

  const msg = makeMessage(m);
  if (!accepts(msg)) return undefined;
  const joined = m.new_chat_members || [];
  const left = m.left_chat_member ? [m.left_chat_member] : [];
  // quem falou, quem foi respondido, quem foi citado e quem entrou: é assim que "@fulano" ganha dono
  const quoted = m.reply_to_message;
  const cited = (m.entities || m.caption_entities || []).filter((e) => e.type === 'text_mention').map((e) => e.user);
  for (const user of [quoted && !quoted.sender_chat && quoted.from, ...cited, ...joined, ...left, authorOf(m).user]) {
    if (user && !(me && user.id === me.id)) rememberPerson(user);
  }
  if (joined.length || left.length) {
    if (msg.stale) return undefined;
    const notice = (people) => ({ chatId: jid, recipientIds: people.map((u) => toTelegramId(u.id)), getChat: msg.getChat });
    if (joined.length) return onGroupNotice(client, notice(joined), 'add');
    return onGroupNotice(client, notice(left), 'remove');
  }
  return onMessage(msg);
}

/** Anota o grupo; na primeira vez, diz no terminal o ID e se o bot já responde lá. */
function noteGroup(jid, name) {
  if (!store.rememberGroup(jid, name)) return;
  const allowed = config.groups.length === 0 || config.groups.includes(jid);
  console.log(
    `📨 Telegram: o bot está no grupo "${name}" (${jid})` +
      (allowed ? '' : '. Ele ainda não responde lá: ligue o grupo na aba Grupos do painel ou em ALLOWED_GROUPS')
  );
}

/** O bot entrou, saiu ou foi tirado de um grupo. */
function handleMembership(update) {
  const jid = toTelegramId(update.chat.id);
  if (!isGroupId(jid) || update.chat.type === 'channel') return;
  const { status, is_member: isMember } = update.new_chat_member;
  if (status === 'left' || status === 'kicked' || (status === 'restricted' && !isMember)) {
    store.forgetGroup(jid);
    console.log(`📨 Telegram: o bot saiu do grupo "${update.chat.title}" (${jid})`);
  } else {
    noteGroup(jid, update.chat.title || '(sem nome)');
  }
}

async function handleUpdate(update, handlers) {
  if (update.my_chat_member) handleMembership(update.my_chat_member);
  else if (update.message) await handleMessage(update.message, handlers);
}

// ===== Conexão =====
async function connect() {
  me = await api.call('getMe');
  client.info = { pushname: me.first_name, wid: { _serialized: toTelegramId(me.id), user: String(me.id) } };
  botStatus.setTelegram('conectado');
  botStatus.setTelegramAccount({ name: me.first_name, username: me.username });
  console.log(`✅ Telegram conectado: @${me.username}`);
  if (!me.can_read_all_group_messages) {
    console.warn(
      '⚠️  Telegram: o Privacy Mode está ligado, então o bot não vê as mensagens comuns dos grupos (nem "!comando") ' +
        'onde não for admin. No @BotFather: /setprivacy → Disable, e depois tire e ponha o bot de novo no grupo.'
    );
  }
}

/** Fica recebendo mensagens para sempre; sem conexão, espera e tenta de novo. */
async function poll(handlers, onReady) {
  let offset;
  let fails = 0;
  for (;;) {
    try {
      if (!me) {
        await connect();
        onReady();
      }
      // depois de uma falha, a 1ª consulta volta na hora: não espera 50 s para saber que reconectou
      const updates = await api.call(
        'getUpdates',
        { offset, timeout: fails ? 0 : POLL_SEC, allowed_updates: ['message', 'my_chat_member'] },
        { timeoutMs: (POLL_SEC + 15) * 1000 }
      );
      if (fails > 1) {
        console.log('✅ Telegram reconectado');
        botStatus.setTelegram('conectado');
      }
      fails = 0;
      for (const update of updates) {
        offset = update.update_id + 1;
        handleUpdate(update, handlers).catch((err) => console.error(`❌ Telegram: falha ao processar a mensagem: ${err.message}`));
      }
    } catch (err) {
      if (err.code === 401 || err.code === 404) {
        console.error('❌ Telegram: o TELEGRAM_BOT_TOKEN não é válido. Confira no @BotFather, corrija o .env e reinicie o bot.');
        botStatus.setTelegram('desconectado', 'TELEGRAM_BOT_TOKEN inválido');
        return;
      }
      // 409 = outro programa usando o mesmo token (ou o próprio bot, segundos depois de reiniciar)
      // Uma falha isolada não é queda (nada se perde, o Telegram guarda as mensagens): só avisa na 2ª seguida
      if (fails === 1) console.warn(`⚠️  Telegram: ${err.message}. Tentando de novo...`);
      if (fails) botStatus.setTelegram('desconectado', err.message);
      await sleep(RETRY_MS[Math.min(fails, RETRY_MS.length - 1)]);
      fails += 1;
    }
  }
}

const enabled = () => !!config.telegram.token;

/**
 * Liga o Telegram (uma vez, em createBot). handlers:
 * - accepts(msg): o bot responde nessa conversa? (as outras são descartadas)
 * - onMessage(msg) e onGroupNotice(client, aviso, 'add' | 'remove'): os mesmos do WhatsApp
 */
function startTelegram(handlers, onReady = () => {}) {
  if (!enabled()) return null;
  botStatus.setTelegram('iniciando');
  poll(handlers, onReady).catch((err) => {
    console.error('❌ Telegram: o recebimento de mensagens parou:', (err && err.stack) || err);
    botStatus.setTelegram('desconectado', err.message);
  });
  return client;
}

module.exports = { client, enabled, nameOf: store.nameOf, startTelegram };
