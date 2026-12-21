'use strict';
/** Os nomes que o painel mostra: grupos e pessoas, do WhatsApp e do Telegram. */
const historiaFile = require('../core/historiaFile');
const { isTelegramId } = require('../core/ids');
const botStatus = require('../core/botStatus');
const telegram = require('../telegram');
const { cached, withTimeout } = require('./util');

/** O WhatsApp do bot: quem abre o painel preenche (server.js). `guard.restart` reconecta. */
const whatsapp = { client: null, guard: null };

function whatsappReady() {
  return whatsapp.client && botStatus.snapshot().whatsapp === 'conectado';
}

async function listWhatsappGroups() {
  if (!whatsappReady()) return { ok: false, error: 'o WhatsApp não está conectado agora' };
  try {
    const chats = await withTimeout(whatsapp.client.getChats(), 20000, 'lista de conversas do WhatsApp');
    const groups = chats
      .filter((c) => c.isGroup)
      .map((c) => ({
        id: c.id._serialized,
        name: c.name || '(sem nome)',
        members: Array.isArray(c.participants) ? c.participants.length : null,
      }));
    return { ok: true, groups };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/**
 * Os grupos dos dois apps. Com o Telegram ligado e o WhatsApp fora do ar, a lista vem só com os do
 * Telegram e `missing` diz o motivo (o painel não pode tratar os do WhatsApp como "não existem mais").
 */
async function listGroups() {
  const wa = await listWhatsappGroups();
  if (!telegram.enabled()) return wa.ok ? { ...wa, groups: sortByName(wa.groups), at: Date.now() } : wa;
  const groups = (await telegram.client.getChats()).map((c) => ({
    id: c.id._serialized,
    name: c.name,
    members: c.memberCount,
    app: 'telegram',
  }));
  return { ok: true, groups: sortByName([...(wa.ok ? wa.groups : []), ...groups]), missing: wa.ok ? null : wa.error, at: Date.now() };
}

const sortByName = (groups) => groups.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

const nameCache = new Map(); // jid → { name, at }
function toJid(id) {
  const s = String(id).trim();
  return s.includes('@') ? s.replace(/:\d+(?=@)/, '') : `${s.replace(/\D/g, '')}@c.us`;
}

/** Nomes das pessoas: primeiro o que o bot já viu nos grupos (no Telegram, só isso), depois os contatos do WhatsApp. */
async function namesFor(ids) {
  const out = {};
  const missing = [];
  for (const id of ids) {
    const jid = toJid(id);
    const fromHistory = historiaFile.cachedName(jid) || (isTelegramId(jid) ? telegram.nameOf(jid) : '');
    const hit = nameCache.get(jid);
    if (fromHistory) out[id] = fromHistory;
    else if (hit && Date.now() - hit.at < 10 * 60 * 1000) out[id] = hit.name;
    else if (!isTelegramId(jid)) missing.push([id, jid]);
  }
  if (whatsappReady()) {
    await Promise.all(
      missing.slice(0, 40).map(async ([id, jid]) => {
        try {
          const c = await withTimeout(whatsapp.client.getContactById(jid), 3000, 'contato');
          const name = (c && (c.name || c.pushname || c.shortName)) || '';
          nameCache.set(jid, { name, at: Date.now() });
          out[id] = name;
        } catch {
          nameCache.set(jid, { name: '', at: Date.now() });
        }
      })
    );
  }
  return out;
}

/** A lista de grupos, que vale por um minuto; `refresh` lê de novo. */
const groupList = (refresh = false) => cached('groups', refresh ? 0 : 60000, listGroups);

module.exports = { groupList, namesFor, whatsapp };
