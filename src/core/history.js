'use strict';
/** Mensagens de hoje de um grupo (arquivo do dia + histórico do WhatsApp na 1ª leitura). */

const config = require('../config');
const historia = require('./historia');
const historiaFile = require('./historiaFile');
const { chatId } = require('./whatsapp');

/**
 * Mensagens de hoje do grupo. A fonte é o arquivo do dia, que o bot grava ao vivo.
 * Só na 1ª leitura de cada grupo em cada dia (desde que o bot subiu) busca o histórico do
 * WhatsApp para completar o que aconteceu com o bot desligado — e grava isso no arquivo.
 * Antes, todo !Top10/!QuemDisse/!Zoa/!Duelo/!Impostor/!Resumo puxava 5000 mensagens da aba.
 * O Telegram não deixa o bot buscar mensagens antigas (o chat não tem fetchMessages): vale só o arquivo.
 */
const historyBackfilled = new Map(); // chatId → dia (YYYY-MM-DD) já completado com o WhatsApp

async function readGroupToday(chat, msg) {
  const cid = chatId(msg);
  const dia = historiaFile.localDateKey();
  const fileEntries = await historiaFile.readToday(cid).catch(() => []);
  if (typeof chat.fetchMessages === 'function' && historyBackfilled.get(cid) !== dia) {
    const startedAt = Date.now();
    const cache = await historia
      .todayMessages(chat, config.historiaMaxMessages, { cachedName: historiaFile.cachedName })
      .catch((err) => {
        console.error('⚠️ Falha ao ler o histórico do WhatsApp:', err.message);
        return null;
      });
    if (cache) {
      const added = await historiaFile.appendMissing(cid, fileEntries, cache).catch(() => 0);
      historyBackfilled.set(cid, dia);
      console.log(`📜 Histórico de hoje completado com o WhatsApp (+${added} msgs, ${Date.now() - startedAt}ms)`);
      return historia.mergeToday(fileEntries, cache);
    }
  }
  return historia.mergeToday(fileEntries, { msgs: [], mediaMsgs: [] });
}

module.exports = { historyBackfilled, readGroupToday };
