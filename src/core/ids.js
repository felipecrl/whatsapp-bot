'use strict';
/**
 * IDs de pessoas e conversas. O bot usa um formato só para os dois apps, e o final diz de onde é:
 * - WhatsApp: pessoa 5511999999999@c.us (ou ...@lid), grupo 1203...@g.us
 * - Telegram: pessoa 123456789@tg, grupo -1001234567890@tg (no Telegram, ID de grupo é negativo)
 * Assim cota, admins, jogos e GROUP_COMMANDS funcionam igual, sem misturar uma pessoa com outra.
 * Não lê nenhum outro módulo do projeto (todos podem usar este).
 */
const GROUP_ID_RE = /^(?:[\d-]+@g\.us|-\d+@tg)$/i;
const ADMIN_ID_RE = /^(?:\+?[\d\s-]+(?:@c\.us|@lid)?|\d+@tg)$/i;

const isTelegramId = (id) => /@tg$/i.test(String(id || ''));
const isGroupId = (id) => /(?:@g\.us|^-\d+@tg)$/i.test(String(id || ''));

/** ID do Telegram (número) → ID do bot. */
const toTelegramId = (id) => `${id}@tg`;
/** ID do bot → o que a API do Telegram espera ("-100123@tg" → "-100123"). */
const fromTelegramId = (id) => String(id).replace(/@tg$/i, '');

/** "WhatsApp" ou "Telegram", para as mensagens: vale para a mensagem e para a conversa. */
const appName = (target) => (target && target.platform === 'telegram' ? 'Telegram' : 'WhatsApp');

module.exports = { ADMIN_ID_RE, GROUP_ID_RE, appName, fromTelegramId, isGroupId, isTelegramId, toTelegramId };
