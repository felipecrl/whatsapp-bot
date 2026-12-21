'use strict';
/** Comandos do histórico do dia: !Top10 e !QuemDisse. */

const config = require('../config');
const historia = require('../core/historia');
const { readGroupToday } = require('../core/history');
const { refuseBlocked } = require('../core/permissions');
const { replyWithMention, senderId, shortId } = require('../core/whatsapp');

/**
 * !Top10 — ranking do dia (quem mais falou, kkk, menções).
 * 100% local (lê o histórico que o WhatsApp já tem) → NÃO consome cota.
 */
async function handleTop10(msg, userName, chat) {
  let msgs, mediaCount;
  try {
    ({ msgs, mediaCount } = await readGroupToday(chat, msg));
  } catch (err) {
    console.error(`❌ Falha no !Top10 para ${userName}: ${err.message}`);
    await replyWithMention(msg, '😔 Não consegui ler o histórico agora. Tenta de novo em instantes.');
    return;
  }

  if (!msgs.length && !mediaCount) {
    await replyWithMention(
      msg,
      `😴 ${userName}, ninguém falou uma palavra hoje. Até grupo de condomínio rende mais.`
    );
    return;
  }
  if (!msgs.length) {
    await replyWithMention(
      msg,
      `📊 Hoje rolaram só ${mediaCount} mídia/sticker e nenhuma palavra. Grupo novo? 🤨`
    );
    return;
  }

  console.log(`✅ Top do dia enviado para ${userName}`);
  await replyWithMention(msg, `@${shortId(senderId(msg))}\n${historia.top10Text(historia.stats(msgs))}`);
}

/**
 * !QuemDisse <texto> — busca "quem disse X" no histórico de hoje.
 * 100% local → NÃO consome cota.
 */
async function handleQuemDisse(msg, userName, chat, query) {
  let msgs;
  try {
    ({ msgs } = await readGroupToday(chat, msg));
  } catch (err) {
    console.error(`❌ Falha no !QuemDisse para ${userName}: ${err.message}`);
    await replyWithMention(msg, '😔 Não consegui ler o histórico agora. Tenta de novo em instantes.');
    return;
  }

  const { found } = historia.quemDisse(msgs, query);
  console.log(`✅ !QuemDisse "${query}" → ${found.length} achado(s) para ${userName}`);
  await replyWithMention(
    msg,
    `@${shortId(senderId(msg))}\n${historia.quemDisseText(found, query, msgs.length)}`
  );
}

// ===== Comandos deste módulo (a ordem geral fica em commands/index.js) =====
const commands = [
  // ===== Comando !Top10 — ranking do dia (100% local, não consome cota) =====
  {
    name: 'top10',
    match: (lower) => lower === config.top10Command,
    async run(ctx) {
      const { msg, chat, userName, chatName } = ctx;
      if (await refuseBlocked(ctx, 'top10', config.top10Command)) return;
      console.log(`🤖 [${chatName}] ${userName}: ${config.top10Command}`);
      await handleTop10(msg, userName, chat);
    },
  },
  // ===== Comando !QuemDisse <texto> — busca no dia (100% local, não consome cota) =====
  {
    name: 'quemdisse',
    match: (lower) => lower === config.quemDisseCommand || lower.startsWith(config.quemDisseCommand + ' '),
    async run(ctx) {
      const { msg, text, chat, userName, chatName } = ctx;
      const query = text.slice(config.quemDisseCommand.length).trim();
      if (!query) {
        await replyWithMention(
          msg,
          `😅 ${userName}, manda assim: ${config.quemDisseCommand} <o que foi dito>\nEx.: ${config.quemDisseCommand} pizza`
        );
        return;
      }
      if (await refuseBlocked(ctx, 'quemdisse', config.quemDisseCommand)) return;
      console.log(`🤖 [${chatName}] ${userName}: ${config.quemDisseCommand} "${query}"`);
      await handleQuemDisse(msg, userName, chat, query);
    },
  },
];

module.exports = { commands };
