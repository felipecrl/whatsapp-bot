'use strict';
/** Comandos do Warzone (MetaRadar): !Meta, !Arma e !Diff. */

const config = require('../config');
const warzone = require('../services/warzone');
const { refuseBlocked } = require('../core/permissions');
const { consumeQuota, quotaStatusText, refuseNoQuota } = require('../core/quota');
const { replyWithMention, senderId, shortId } = require('../core/whatsapp');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Envia a meta do Warzone em cards separados: intro (com menção) +
 * uma mensagem por arma (🥇–5º), com pequeno intervalo entre elas.
 * Usado pelo !Meta e pelo !Arma sem nome.
 */
async function sendMetaCards(msg, sender, meta) {
  await replyWithMention(
    msg,
    `@${shortId(sender)}\n${warzone.metaIntro(meta)}\n\nTop 5 do momento — 1 card por arma, bora lá 👇`
  );
  for (const card of warzone.top5Cards(meta, 5)) {
    await msg.reply(card);
    await sleep(350);
  }
}

/**
 * !Meta [jogo] — top 5 do momento (Warzone, MW4 ou BO7 — via MetaRadar, cache de 1h por jogo).
 * Consome cota; se a API falhar, a cota NÃO é consumida.
 */
async function handleMeta(msg, userName, game, gameLabel) {
  const sender = senderId(msg);
  if (await refuseNoQuota(msg, userName)) return;

  await msg.reply(`🎯 ${userName}, buscando a meta do ${gameLabel}...`);

  let meta;
  try {
    meta = await warzone.getMeta(game ? game.slug : config.warzone.game);
  } catch (err) {
    console.error(`❌ MetaRadar falhou para ${userName}:`, err.message);
    await replyWithMention(
      msg,
      `😔 ${userName}, a API do MetaRadar tá fora agora. Tenta de novo em instantes — sua cota de hoje NÃO foi consumida.`
    );
    return;
  }

  consumeQuota(msg);
  console.log(`✅ Meta do ${gameLabel} enviada para ${userName} (${quotaStatusText(msg)})`);
  await sendMetaCards(msg, sender, meta);
}

/**
 * !Diff [jogo] — quem subiu (buff) / desceu (nerf) no último patch.
 * Mesma fonte e cache do !Meta. Consome cota; se a API falhar, a cota NÃO é consumida.
 */
async function handleDiff(msg, userName, game, gameLabel) {
  const sender = senderId(msg);
  if (await refuseNoQuota(msg, userName)) return;

  await msg.reply(`📊 ${userName}, puxando o diff do ${gameLabel}...`);

  let meta;
  try {
    meta = await warzone.getMeta(game ? game.slug : config.warzone.game);
  } catch (err) {
    console.error(`❌ MetaRadar falhou para ${userName}:`, err.message);
    await replyWithMention(
      msg,
      `😔 ${userName}, a API do MetaRadar tá fora agora. Tenta de novo em instantes — sua cota de hoje NÃO foi consumida.`
    );
    return;
  }

  consumeQuota(msg);
  console.log(`✅ Diff do ${gameLabel} enviado para ${userName} (${quotaStatusText(msg)})`);
  await replyWithMention(msg, `@${shortId(sender)}\n${warzone.diffList(meta)}`);
}

/**
 * !Arma <nome da arma> [jogo] — build recomendada de uma arma (Warzone, MW4 ou BO7 — via MetaRadar).
 * !Arma sem nome → top 5 (mesmo que !Meta).
 * Consome cota só quando responde; arma não encontrada ou API fora → não consome.
 */
async function handleArma(msg, userName, weaponQuery, game, gameLabel) {
  const sender = senderId(msg);
  if (await refuseNoQuota(msg, userName)) return;

  await msg.reply(`🔫 ${userName}, procurando essa arma no ${gameLabel}...`);

  let meta;
  try {
    meta = await warzone.getMeta(game ? game.slug : config.warzone.game);
  } catch (err) {
    console.error(`❌ MetaRadar falhou para ${userName}:`, err.message);
    await replyWithMention(
      msg,
      `😔 ${userName}, a API do MetaRadar tá fora agora. Tenta de novo em instantes — sua cota de hoje NÃO foi consumida.`
    );
    return;
  }

  // Sem nome da arma → top 5 (mesma resposta do !Meta)
  if (!weaponQuery) {
    consumeQuota(msg);
    console.log(`✅ !Arma sem nome → top 5 para ${userName} (${quotaStatusText(msg)})`);
    await sendMetaCards(msg, sender, meta);
    return;
  }

  const weapon = warzone.findWeapon(meta, weaponQuery);
  if (!weapon) {
    await replyWithMention(
      msg,
      `😕 ${userName}, não achei a arma \"${weaponQuery}\" na meta do ${gameLabel}.\n` +
        `Armas parecidas: ${warzone.similarWeapons(meta, weaponQuery)}\n` +
        `(Cota não consumida — tenta de novo com o nome certinho.)`
    );
    return;
  }

  consumeQuota(msg);
  console.log(`✅ Build de ${weapon.name} enviada para ${userName} (${quotaStatusText(msg)})`);
  await replyWithMention(msg, `@${shortId(sender)}\n${warzone.formatWeapon(weapon, meta)}`);
}

// ===== Comandos deste módulo (a ordem geral fica em commands/index.js) =====
const commands = [
  // ===== Comando !Meta [jogo] — top 5 do COD (MetaRadar) =====
  {
    name: 'meta',
    match: (lower) => lower === config.metaCommand || lower.startsWith(config.metaCommand + ' '),
    async run(ctx) {
      const { msg, text, userName, chatName } = ctx;
      if (await refuseBlocked(ctx, 'meta', config.metaCommand)) return;
      const metaArg = text.slice(config.metaCommand.length).trim().toLowerCase();
      let metaGame = null;
      if (metaArg) {
        metaGame = warzone.resolveGame(metaArg);
        if (!metaGame) {
          console.log(`🤖 [${chatName}] ${userName}: ${config.metaCommand} ${metaArg} (jogo desconhecido)`);
          await replyWithMention(
            msg,
            `😅 ${userName}, jogo desconhecido: "${metaArg}".\nJogos: warzone, mw4, bo7\nEx.: !meta mw4`
          );
          return;
        }
      }
      const metaLabel = metaGame ? metaGame.label : warzone.gameInfo(config.warzone.game).label;
      console.log(`🤖 [${chatName}] ${userName}: ${config.metaCommand} ${metaGame ? metaGame.label : '(padrão: ' + metaLabel + ')'}`);
      await handleMeta(msg, userName, metaGame, metaLabel);
    },
  },
  // ===== Comando !Arma <nome da arma> — build de uma arma (MetaRadar) =====
  // (!Armas, no plural, sem nome → top 5, igual ao !Meta — tolerância a digitação)
  {
    name: 'arma',
    match: (lower) => lower === config.armaCommand || lower === config.armaCommand + 's' || lower.startsWith(config.armaCommand + ' '),
    async run(ctx) {
      const { msg, text, lower, userName, chatName } = ctx;
      // !Arma / !Armas (sem nome) → armaQuery vazio → top 5
      const rawArmaQuery =
        lower === config.armaCommand || lower === config.armaCommand + 's'
          ? ''
          : text.slice(config.armaCommand.length).trim();
      if (await refuseBlocked(ctx, 'arma', config.armaCommand)) return;
      // Separa o jogo do final (opcional): "!Arma kg7 mw4"
      const { name: weaponQuery, game: armaGame } = warzone.splitGame(rawArmaQuery);
      const armaLabel = armaGame ? armaGame.label : warzone.gameInfo(config.warzone.game).label;
      console.log(
        `🤖 [${chatName}] ${userName}: ${config.armaCommand} ${weaponQuery || '(sem nome → top 5)'}${armaGame ? ' ' + armaGame.label : ''}`
      );
      await handleArma(msg, userName, weaponQuery, armaGame, armaLabel);
    },
  },
  // ===== Comando !Diff [jogo] — buff/nerf do último patch (MetaRadar) =====
  {
    name: 'diff',
    match: (lower) => lower === config.diffCommand || lower.startsWith(config.diffCommand + ' '),
    async run(ctx) {
      const { msg, text, userName, chatName } = ctx;
      if (await refuseBlocked(ctx, 'diff', config.diffCommand)) return;
      const diffArg = text.slice(config.diffCommand.length).trim().toLowerCase();
      let diffGame = null;
      if (diffArg) {
        diffGame = warzone.resolveGame(diffArg);
        if (!diffGame) {
          console.log(`🤖 [${chatName}] ${userName}: ${config.diffCommand} ${diffArg} (jogo desconhecido)`);
          await replyWithMention(
            msg,
            `😅 ${userName}, jogo desconhecido: "${diffArg}".\nJogos: warzone, mw4, bo7\nEx.: !diff mw4`
          );
          return;
        }
      }
      const diffLabel = diffGame ? diffGame.label : warzone.gameInfo(config.warzone.game).label;
      console.log(`🤖 [${chatName}] ${userName}: ${config.diffCommand} ${diffGame ? diffGame.label : '(padrão: ' + diffLabel + ')'}`);
      await handleDiff(msg, userName, diffGame, diffLabel);
    },
  },
];

module.exports = { commands };
