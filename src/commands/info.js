'use strict';
/** Comandos de informação: !Comandos, !Grupos, !Clima, !Mega e !Dolar. */

const climaMega = require('../services/climaMega');
const config = require('../config');
const warzone = require('../services/warzone');
const { groupAllowedKeys, refuseBlocked } = require('../core/permissions');
const { appName, isGroupId } = require('../core/ids');
const { chatId, deliver, isAdmin, replyWithMention, senderId } = require('../core/whatsapp');

/**
 * Ajuda pública: o que o bot faz (sem revelar comandos admin).
 * Livre — não consome cota, qualquer um pode chamar.
 */
async function handleHelp(msg, userName) {
  // Mostra só o que está liberado NO GRUPO (GROUP_COMMANDS)
  const allowed = groupAllowedKeys(chatId(msg));
  const defaultGame = warzone.gameInfo(config.warzone.game).label;

  const sections = [
    {
      title: '🧠 *IA & Utilidades*',
      items: [
        ['pesquisa', `• *${config.command}* <pergunta> — Pesquisa com IA`],
        ['resumo', `• *${config.resumoCommand}* — Resumo zoeira do dia`],
        ['traduza', `• *${config.traduzaCommand}* <texto> — Traduz PT ↔ EN`],
        ['melhora', `• *${config.melhoraCommand}* <texto> — Tom profissional`],
        ['decisao', `• *${config.decisaoCommand}* [opções] — Decide por você`],
      ],
    },
    {
      title: '🎨 *Diversão & Zoeira*',
      items: [
        ['meme', `• *${config.memeCommand}* [rapido] <tema> — Cria meme (aceita foto)`],
        ['figurinha', `• *${config.figurinhaCommand}* [texto] — Vira sticker (foto = 🆓)`],
        ['musica', `• *${config.musicaCommand}* [hq] [estilo] [tema] — Cria música MP3`],
        ['video', `• *${config.videoCommand}* [10s] [hq] [horizontal|vertical] <cena> — Cria vídeo MP4 (mande com uma *foto* pra animar quem está nela)`],
        ['zoa', `• *${config.zoaCommand}* @pessoa — Zoeira do dia`],
        ['duelo', `• *${config.dueloCommand}* @a @b — Julga a discussão`],
        ['piada', `• *${config.piadaCommand}* [tema] — Piada rápida`],
        ['horoscopo', `• *${config.horoscopoCommand}* [signo] — Horóscopo do dia`],
        ['receita', `• *${config.receitaCommand}* [ingred.] — Receita rápida`],
        ['drink', `• *${config.drinkCommand}* [ingred.] — Drink fácil`],
      ],
    },
    {
      title: '🎮 *COD (MetaRadar)*',
      items: [
        ['meta', `• *${config.metaCommand}* [jogo] — Top 5 + builds`],
        ['arma', `• *${config.armaCommand}* <nome> [jogo] — Build da arma`],
        ['diff', `• *${config.diffCommand}* [jogo] — Buff/nerf do patch`],
      ],
      footer: `_Jogos: warzone, mw4, bo7 (padrão: ${defaultGame})_`,
    },
    {
      title: '🎲 *Jogos do Grupo*',
      items: [
        ['seg10', `• *${config.seg10Command}* 🆓 — 1º em ${config.seg10WindowSec}s paga a rodada`],
        ['quiz', `• *${config.quizCommand}* [tema] — Quiz valendo a coroa`],
        ['votacao', `• *${config.votacaoCommand}* <tema> 🆓 — Vote: !vote sim/não`],
        ['impostor', `• *${config.impostorCommand}* 🆓 — Quem soltou essa pérola?`],
      ],
    },
    {
      title: '📌 *Consultas & Histórico* (🆓)',
      items: [
        ['clima', `• *${config.climaCommand}* <cidade> — Tempo agora e hoje`],
        ['mega', `• *${config.megaCommand}* — Última Mega-Sena`],
        ['dolar', `• *${config.dolarCommand}* — Dólar, euro e bitcoin`],
        ['top10', `• *${config.top10Command}* — Ranking do dia`],
        ['quemdisse', `• *${config.quemDisseCommand}* <texto> — Busca hoje`],
      ],
    },
  ];

  const lines = [
    `🤖 *Comandos do Bot* — Olá, ${userName}!`,
    `_Cota: ${config.rateLimit.maxPerDay}/dia • 🆓 = não gasta cota_`,
  ];

  for (const section of sections) {
    const visible = section.items.filter(([key]) => allowed.has(key)).map(([, line]) => line);
    if (!visible.length) continue;
    lines.push('', section.title, ...visible);
    if (section.footer) lines.push(section.footer);
  }

  lines.push(
    '',
    `📖 *${config.helpCommand}* 🆓 — Mostra este menu`,
    `_Acabou a cota? Só no PIX 😄_`
  );
  await msg.reply(lines.join('\n'));
}

async function handleListGroups(msg, userName) {
  // Comando restrito: só o dono do bot (ou ADMIN_IDS no .env)
  if (!isAdmin(msg)) {
    console.log(`🔒 [${userName}] tentou usar ${config.listGroupsCommand} — bloqueado (não é admin)`);
    await msg.reply(
      `🤫 ${userName}, esse comando é só pra quem está por trás do bot.\n` +
        `O que eu faço de verdade? Manda ${config.helpCommand} 😉`
    );
    return;
  }

  let groups = [];
  try {
    const chats = await msg.client.getChats();
    groups = chats.filter((c) => c.isGroup);
  } catch (err) {
    console.error('Erro ao listar grupos:', err.message);
    await msg.reply('⚠️ Não consegui listar os grupos agora. Tente novamente em instantes.');
    return;
  }

  if (groups.length === 0) {
    await msg.reply(
      `Olá, ${userName}! 🤖\nO bot não está em nenhum grupo no momento.\nEntre em um grupo e me chame de novo.`
    );
    return;
  }

  const lines = [];
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const members = g.memberCount ?? (Array.isArray(g.participants) ? g.participants.length : '?');
    lines.push(`${i + 1}. ${g.name} — ${g.id._serialized} (${members} membros)`);
  }

  const text =
    `Olá, ${userName}! 📋\n` +
    `Grupos do ${appName(msg)} em que o bot está (${groups.length}):\n\n` +
    lines.join('\n') +
    `\n\n🔒 Para restringir o bot a grupos específicos, edite o .env:\n` +
    `ALLOWED_GROUPS=id1,id2\n` +
    `(Deixe vazio para responder em todos os grupos)`;

  // A lista expõe todos os grupos do número: nunca responde dentro de um grupo.
  if (!isGroupId(chatId(msg))) {
    await deliver(msg, 'enviar a lista de grupos', () => msg.reply(text));
  } else {
    const ownId = msg.client.info && msg.client.info.wid && msg.client.info.wid._serialized;
    const privateTo = msg.fromMe ? ownId : senderId(msg);
    try {
      await deliver(msg, 'enviar a lista de grupos no privado', () => msg.client.sendMessage(privateTo, text));
    } catch (err) {
      if (msg.platform !== 'telegram' || err.code !== 403) throw err;
      // no Telegram, o bot só fala no privado com quem já mandou /start para ele
      await msg.reply('📬 Não consigo te chamar no privado ainda. Abre uma conversa comigo, manda /start e pede a lista de novo.');
      return;
    }
    await deliver(msg, 'avisar que a lista foi pro privado', () =>
      msg.reply('📬 Mandei a lista de grupos no seu privado (não mostro isso no grupo).')
    );
  }
  console.log(`📋 Lista de grupos enviada a ${userName} no privado (${groups.length} grupos)`);
}

// ===== Comandos deste módulo (a ordem geral fica em commands/index.js) =====
const commands = [
  // ===== Comando !Comandos — ajuda (livre, não consome cota) =====
  {
    name: 'help',
    match: (lower) => lower === config.helpCommand || lower.startsWith(config.helpCommand + ' '),
    async run(ctx) {
      const { msg, userName, chatName } = ctx;
      console.log(`🤖 [${chatName}] ${userName}: ${config.helpCommand}`);
      await handleHelp(msg, userName);
    },
  },
  // ===== Comando !Grupos — ADMIN ONLY: lista os grupos onde o bot está =====
  {
    name: 'grupos',
    match: (lower) => lower === config.listGroupsCommand || lower.startsWith(config.listGroupsCommand + ' '),
    async run(ctx) {
      const { msg, userName, chatName } = ctx;
      console.log(`🤖 [${chatName}] ${userName}: ${config.listGroupsCommand}`);
      await handleListGroups(msg, userName);
    },
  },
  // ===== Comando !Clima <cidade> — tempo via Open-Meteo (grátis, não consome cota) =====
  {
    name: 'clima',
    match: (lower) => lower === config.climaCommand || lower.startsWith(config.climaCommand + ' '),
    async run(ctx) {
      const { msg, text, userName, chatName } = ctx;
      const cidade = text.slice(config.climaCommand.length).trim();
      if (!cidade) {
        await replyWithMention(
          msg,
          `😅 ${userName}, manda assim: ${config.climaCommand} <cidade>\nEx.: ${config.climaCommand} Curitiba`
        );
        return;
      }
      if (await refuseBlocked(ctx, 'clima', config.climaCommand)) return;
      console.log(`🤖 [${chatName}] ${userName}: ${config.climaCommand} ${cidade}`);
      try {
        const resposta = await climaMega.getClima(cidade);
        await replyWithMention(msg, resposta);
      } catch (err) {
        const cidadeNaoEncontrada = String(err.message || '').startsWith('NÃO_ENCONTROU');
        await replyWithMention(
          msg,
          cidadeNaoEncontrada
            ? `🤷 ${userName}, não achei a cidade "${cidade}"... confere o nome e tenta de novo?`
            : `😔 ${userName}, o serviço de clima tá fora do ar agora. Tenta de novo em instantes.`
        );
      }
    },
  },
  // ===== Comando !Mega — último resultado da Mega-Sena (grátis, não consome cota) =====
  {
    name: 'mega',
    match: (lower) => lower === config.megaCommand,
    async run(ctx) {
      const { msg, userName, chatName } = ctx;
      if (await refuseBlocked(ctx, 'mega', config.megaCommand)) return;
      console.log(`🤖 [${chatName}] ${userName}: ${config.megaCommand}`);
      try {
        const resposta = await climaMega.getMegaSena();
        await replyWithMention(msg, resposta);
      } catch (err) {
        await replyWithMention(
          msg,
          `😔 ${userName}, a Mega-Sena não quis responder agora (API fora do ar). Tenta de novo em instantes.`
        );
      }
    },
  },
  // ===== Comando !Dolar / !Dólar — cotação USD/EUR/BTC (grátis, não consome cota) =====
  {
    name: 'dolar',
    match: (lower) => lower === config.dolarCommand || lower === '!dólar',
    async run(ctx) {
      const { msg, userName, chatName } = ctx;
      if (await refuseBlocked(ctx, 'dolar', config.dolarCommand)) return;
      console.log(`🤖 [${chatName}] ${userName}: ${config.dolarCommand}`);
      try {
        const resposta = await climaMega.getDolar();
        await replyWithMention(msg, resposta);
      } catch (err) {
        await replyWithMention(
          msg,
          `😔 ${userName}, não consegui puxar a cotação do dólar agora (API fora do ar). Tenta de novo em instantes.`
        );
      }
    },
  },
];

module.exports = { commands };
