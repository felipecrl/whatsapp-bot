'use strict';
/** Jogos: !10seg, !Quiz, !Votação/!vote e !Impostor, e as respostas dentro de um jogo aberto. */

const { askAI } = require('../ai');
const config = require('../config');
const impostor = require('../impostor');
const jogos = require('../jogos');
const { readGroupToday } = require('../core/history');
const { refuseBlocked } = require('../core/permissions');
const { enqueue } = require('../core/queue');
const { consumeQuota, refuseNoQuota } = require('../core/quota');
const { getMentionedIds, normName, replyWithMention, sendToChat, senderId } = require('../core/whatsapp');

// ===== Timers de apuração do !Votação e !Impostor (um por chat) =====
const votacaoTimers = new Map(); // chatJid → NodeJS.Timeout

function clearVotacaoTimer(chatJid) {
  const t = votacaoTimers.get(String(chatJid));
  if (t) {
    clearTimeout(t);
    votacaoTimers.delete(String(chatJid));
  }
}

const impostorTimers = new Map(); // chatJid → NodeJS.Timeout

function clearImpostorTimer(chatJid) {
  const t = impostorTimers.get(String(chatJid));
  if (t) {
    clearTimeout(t);
    impostorTimers.delete(String(chatJid));
  }
}

/** Contagem de votos (!Votação): { sim: n, nao: n } */
function tallyVotes(votos) {
  let sim = 0;
  let nao = 0;
  for (const v of Object.values(votos || {})) (v === 'sim' ? sim++ : nao++);
  return { sim, nao };
}

/** Apuração do !Votação — mensagem de encerramento (sem IA, sem cota). */
async function finalizeVotacao(chat, game) {
  const { sim, nao } = tallyVotes(game.votos);
  const total = sim + nao;
  let corpo;
  if (total === 0) {
    corpo =
      `🗳️ *VOTAÇÃO ENCERRADA:* "${game.tema}"\n` +
      `Placar: SIM 0 x NÃO 0\n` +
      `Zero votos. Nem pra clicar em sim ou não esse grupo presta.`;
  } else if (sim === nao) {
    corpo =
      `🗳️ *VOTAÇÃO ENCERRADA:* "${game.tema}"\n` +
      `Placar: SIM ${sim} x NÃO ${nao}\n` +
      `Empate. Um bando de indeciso sem coragem de tomar partido.`;
  } else if (sim > nao) {
    corpo =
      `🗳️ *VOTAÇÃO ENCERRADA:* "${game.tema}"\n` +
      `Placar: SIM ${sim} x NÃO ${nao}\n` +
      `O SIM ganhou. Quem votou não agora aceita e para de chorar.`;
  } else {
    corpo =
      `🗳️ *VOTAÇÃO ENCERRADA:* "${game.tema}"\n` +
      `Placar: SIM ${sim} x NÃO ${nao}\n` +
      `O NÃO ganhou. Minoria vencida, argumento descartado.`;
  }
  console.log(`🗳️ [${chat.name}] votação encerrada: SIM ${sim} x NÃO ${nao}`);
  await sendToChat(chat, corpo, 'enviar o resultado da votação');
}

/** Um jogo por chat: se já tem um rolando, avisa quanto falta e retorna true (não inicia outro). */
async function refuseIfGameActive(msg, chat, userName) {
  const g = jogos.activeGame(chat.id._serialized);
  if (!g) return false;
  const secs = Math.max(1, Math.ceil((g.expiresAt - Date.now()) / 1000));
  const nomes = { seg10: 'um !10seg', quiz: 'um !Quiz', votacao: 'uma votação', impostor: 'um !Impostor' };
  await replyWithMention(
    msg,
    `⏳ ${userName}, já tem ${nomes[g.type] || 'um jogo'} rolando aqui (faltam ${secs}s). Espera acabar.`
  );
  return true;
}

/**
 * Entrada de jogo (!10seg / !Quiz / !Votação) — chamada ANTES do roteamento de comandos.
 * Regras:
 * - !Votação: só "!vote sim" / "!vote não" são entradas do jogo (aceita acento ou não)
 * - os demais jogos: mensagem começando com "!" → NÃO é resposta (segue o roteamento normal)
 * - o host não responde o próprio jogo (fora a votação, onde ele pode votar)
 * - !10seg = 1º a responder PAGA; !Quiz = acerta (inclução, sem acento) ganha; errada → silêncio, jogo continua
 * - janela expirada → a PRÓXIMA mensagem comum revela "tempo esgotado"
 * Retorna: 'end' (consumiu e o jogo terminou) | 'keep' (consumiu, jogo continua) | false (não era do jogo).
 */
async function handleGameInput(game, { msg, text, userName, chat }) {
  const chatJid = chat.id._serialized;
  // Quem encerra o jogo chama jogos.endGame ANTES do primeiro await: se duas mensagens chegam
  // juntas, só a primeira encerra/anuncia; a outra recebe false e fica quieta.

  // ===== Votação: !vote sim / !vote não (contada MESMO com "!", antes da checagem genérica) =====
  if (game.type === 'votacao') {
    if (Date.now() > game.expiresAt) {
      // rede de segurança caso o timer de apuração não tenha disparado
      if (jogos.endGame(chatJid, game)) {
        clearVotacaoTimer(chatJid);
        await finalizeVotacao(chat, game);
      }
      // um !vote atrasado é consumido; qualquer outra mensagem (até comando) segue o roteamento
      return /^!(vote|voto)(\s|$)/i.test(text.trim()) ? 'end' : false;
    }
    const m = /^!(vote|voto)(\s+(\S+))?/i.exec(text.trim());
    if (!m) return false; // qualquer outra mensagem → roteamento normal (jogo continua no fundo)
    const raw = normName(m[3] || '');
    const value = raw === 'sim' ? 'sim' : raw === 'nao' ? 'nao' : null;
    if (!value) {
      await sendToChat(chat, `🗳️ ${userName}, ou é !vote sim ou !vote não. Não é tão difícil.`);
      return 'keep';
    }
    game.votos[senderId(msg)] = value; // grava antes do await: votos simultâneos contam todos
    const { sim, nao } = tallyVotes(game.votos);
    await sendToChat(
      chat,
      `✅ ${userName} votou: ${value === 'sim' ? 'SIM 👍' : 'NÃO 👎'}\nPlacar até agora: SIM ${sim} x NÃO ${nao}`,
      'confirmar o voto'
    );
    return 'keep';
  }

  if (text.startsWith('!')) return false; // comandos continuam funcionando durante o jogo

  if (game.type === 'impostor') {
    if (Date.now() > game.expiresAt) {
      if (jogos.endGame(chatJid, game)) {
        clearImpostorTimer(chatJid);
        await sendToChat(chat, `⏰ Tempo esgotado. Quem soltou essa pérola foi *${game.targetNome}*.`);
      }
      return 'end';
    }
    const guesserId = senderId(msg);
    if (guesserId === game.targetAutor) return 'keep'; // autor da frase não pode entregar o jogo
    const acertou = impostor.matchGuess({
      text,
      mentionedIds: getMentionedIds(msg),
      targetAutor: game.targetAutor,
      targetNome: game.targetNome,
      otherNames: game.suspectNames || [],
    });
    if (!acertou) return 'keep';
    if (!jogos.endGame(chatJid, game)) return 'end'; // outra pessoa acertou um instante antes
    clearImpostorTimer(chatJid);
    const pts = impostor.addPoint(chatJid, guesserId, userName);
    await replyWithMention(
      msg,
      `🎯 ${userName} acertou na lata — foi *${game.targetNome}*.\n` +
        `+1 ponto (total: *${pts}*). Pelo menos prestam atenção nas besteiras do grupo.`
    );
    return 'end';
  }

  if (senderId(msg) === game.host) return false;

  if (game.type === 'seg10') {
    if (!jogos.endGame(chatJid, game)) return 'end';
    if (Date.now() > game.expiresAt) {
      await sendToChat(chat, `⏰ Tempo esgotado. Um bando de covarde olhando a tela em silêncio.`);
    } else {
      const secs = ((Date.now() - game.startedAt) / 1000).toFixed(1);
      await replyWithMention(
        msg,
        `🍻 ${userName} não aguentou ficar quieto por ${secs}s.\nPAGA A RODADA. Bem feito.`
      );
    }
    return 'end';
  }

  if (game.type === 'quiz') {
    const guess = normName(text);
    const answer = normName(game.resposta);
    const acertou =
      guess.length >= 3 &&
      answer.length >= 3 &&
      (guess.includes(answer) || answer.includes(guess));

    if (acertou) {
      if (!jogos.endGame(chatJid, game)) return 'end'; // alguém acertou um instante antes
      await sendToChat(
        chat,
        `👑 ${userName} acertou: *${game.resposta}*.\nPelo menos um neurônio ainda funciona aqui.`
      );
      return 'end';
    }
    if (Date.now() > game.expiresAt) {
      if (jogos.endGame(chatJid, game)) {
        await sendToChat(
          chat,
          `⏰ Tempo esgotado. A resposta era *${game.resposta}*.\nO nível desse grupo continua decepcionando.`
        );
      }
      return 'end';
    }
    return 'keep'; // errada → silêncio, jogo continua
  }

  jogos.endGame(chatJid, game);
  return 'end';
}

// ===== Comandos deste módulo (a ordem geral fica em commands/index.js) =====
const commands = [
  // ===== Jogo !10seg — quem responder primeiro dentro da janela PAGA a rodada (sem IA/cota) =====
  {
    name: 'seg10',
    match: (lower) => lower === config.seg10Command,
    async run(ctx) {
      const { msg, chat, userName, chatName } = ctx;
      if (await refuseBlocked(ctx, 'seg10', config.seg10Command)) return;
      console.log(`🤖 [${chatName}] ${userName}: ${config.seg10Command}`);
      if (await refuseIfGameActive(msg, chat, userName)) return;
      jogos.startGame(chat.id._serialized, {
        type: 'seg10',
        host: senderId(msg),
        hostName: userName,
        expiresAt: Date.now() + config.seg10WindowSec * 1000,
      });
      await replyWithMention(
        msg,
        `⏱️ ${userName} lançou o desafio: quem mandar qualquer coisa nos próximos ${config.seg10WindowSec}s *PAGA A RODADA* 🍻`
      );
    },
  },
  // ===== Jogo !Quiz — IA gera a pergunta, 1º a responder certo vence (cota só na geração) =====
  {
    name: 'quiz',
    match: (lower) => lower === config.quizCommand || lower.startsWith(config.quizCommand + ' '),
    async run(ctx) {
      const { msg, text, lower, chat, userName, chatName } = ctx;
      if (await refuseBlocked(ctx, 'quiz', config.quizCommand)) return;
      const tema = lower.startsWith(config.quizCommand + ' ')
        ? text.slice(config.quizCommand.length).trim()
        : '';
      console.log(`🤖 [${chatName}] ${userName}: ${config.quizCommand}${tema ? ' ' + tema : ''}`);

      const sender = senderId(msg);
      if (await refuseNoQuota(msg, userName)) return;

      if (await refuseIfGameActive(msg, chat, userName)) return;
      await msg.reply(`🧠 ${userName}, preparando a pergunta...`);
      const result = await enqueue(async () => {
        try {
          const raw = await askAI(
            tema
              ? `Gere UMA pergunta de cultura geral SOBRE O TEMA "${tema}" para um grupo de WhatsApp (divertida, objetiva, com resposta única e curta). Responda SOMENTE com JSON válido no formato {"pergunta":"...","resposta":"...resposta curta e canônica..."}, sem markdown.`
              : `Gere UMA pergunta de cultura geral divertida para um grupo de WhatsApp (contexto brasileiro é bem-vindo), com resposta única e curta. Responda SOMENTE com JSON válido no formato {"pergunta":"...","resposta":"...resposta curta e canônica..."}, sem markdown.`,
            {
              systemPrompt:
                'Você é um gerador de perguntas de quiz. Responda APENAS com o objeto JSON pedido, sem texto extra.',
            }
          );
          const m = String(raw).match(/\{[\s\S]*\}/);
          if (!m) throw new Error('JSON não encontrado na resposta da IA');
          const parsed = JSON.parse(m[0]);
          if (!parsed.pergunta || !parsed.resposta) throw new Error('campos pergunta/resposta ausentes');
          return { pergunta: String(parsed.pergunta).trim(), resposta: String(parsed.resposta).trim().slice(0, 120) };
        } catch (err) {
          console.error(`❌ Falha no quiz para ${userName}: ${err.message}`);
          return null;
        }
      });

      if (!result) {
        await replyWithMention(
          msg,
          `😔 ${userName}, meu cérebro deu um bug agora (IA ocupada). Tenta de novo em instantes — sua cota NÃO foi consumida.`
        );
        return;
      }

      // a pergunta demorou na fila: se outro jogo começou nesse meio tempo, não atropela (e não cobra)
      if (await refuseIfGameActive(msg, chat, userName)) return;
      consumeQuota(msg); // só cobra quando o quiz começa de fato
      jogos.startGame(chat.id._serialized, {
        type: 'quiz',
        host: sender,
        hostName: userName,
        resposta: result.resposta,
        expiresAt: Date.now() + config.quizWindowSec * 1000,
      });
      await replyWithMention(
        msg,
        `🧠 *QUIZ* (${userName}):\n\n❓ ${result.pergunta}\n\n_${config.quizWindowSec}s. Vamos ver se alguém acerta sem apelar pro Google._`
      );
    },
  },
  // ===== Comando !Votação <tema> — votação do grupo com apuração automática (sem IA/cota) =====
  {
    name: 'votacao',
    match: (lower) => lower === config.votacaoCommand || lower.startsWith(config.votacaoCommand + ' '),
    async run(ctx) {
      const { msg, text, lower, chat, userName, chatName } = ctx;
      if (await refuseBlocked(ctx, 'votacao', config.votacaoCommand)) return;
      const tema = lower.startsWith(config.votacaoCommand + ' ')
        ? text.slice(config.votacaoCommand.length).trim()
        : '';
      if (!tema) {
        await replyWithMention(
          msg,
          `😅 ${userName}, manda assim: ${config.votacaoCommand} <tema>\n` +
            `Ex.: ${config.votacaoCommand} pizza ou churrasco hoje?\n` +
            `Depois o grupo vota com !vote sim / !vote não.`
        );
        return;
      }
      console.log(`🤖 [${chatName}] ${userName}: ${config.votacaoCommand} ${tema}`);
      if (await refuseIfGameActive(msg, chat, userName)) return;
      const chatJid = chat.id._serialized;
      const voteId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      jogos.startGame(chatJid, {
        type: 'votacao',
        host: senderId(msg),
        hostName: userName,
        tema,
        votos: {},
        voteId,
        expiresAt: Date.now() + config.votacaoWindowSec * 1000,
      });
      clearVotacaoTimer(chatJid);
      votacaoTimers.set(
        chatJid,
        setTimeout(() => {
          votacaoTimers.delete(chatJid);
          const g = jogos.getGame(chatJid);
          if (!g || g.type !== 'votacao' || g.voteId !== voteId) return; // já apurada
          if (!jogos.endGame(chatJid, g)) return;
          // timer: erro aqui não pode virar rejeição solta (derrubava o processo)
          finalizeVotacao(chat, g).catch((err) => console.error('⚠️ Falha ao apurar a votação:', err.message));
        }, config.votacaoWindowSec * 1000)
      );
      await replyWithMention(
        msg,
        `🗳️ ${userName} abriu a votação: "${tema}"\n\n` +
          `⏳ Tempo de votação: ${config.votacaoWindowSec}s\n` +
          `Como votar: !vote sim ou !vote não\n` +
          `1 voto por pessoa (pode trocar — vale o último).\n` +
          `Quando fechar, eu mostro o placar e quem votou errado que engula.`
      );
    },
  },
  // ===== !vote sem votação ativa — não deixa ninguém no escuro =====
  {
    name: 'vote',
    match: (lower) => /^!(vote|voto)(\s|$)/.test(lower),
    async run(ctx) {
      const { msg, userName } = ctx;
      if (await refuseBlocked(ctx, 'votacao', config.votacaoCommand)) return;
      await replyWithMention(
        msg,
        `🗳️ ${userName}, não há votação aberta agora!\n` +
          `Quer votar em algo? Abra uma: ${config.votacaoCommand} <tema>`
      );
    },
  },
  // ===== Comando !Impostor — quem falou essa pérola hoje? (sem IA, não consome cota) =====
  {
    name: 'impostor',
    match: (lower) => lower === config.impostorCommand || lower.startsWith(config.impostorCommand + ' '),
    async run(ctx) {
      const { msg, text, chat, isGroup, userName, chatName } = ctx;
      if (await refuseBlocked(ctx, 'impostor', config.impostorCommand)) return;
      if (!isGroup) {
        await replyWithMention(msg, `🕵️ ${userName}, *${config.impostorCommand}* só funciona em grupo.`);
        return;
      }
      const arg = text.slice(config.impostorCommand.length).trim().toLowerCase();
      const chatJid = chat.id._serialized;
      if (arg === 'placar' || arg === 'ranking' || arg === 'top') {
        await sendToChat(chat, impostor.formatRanking(chatJid), 'enviar o placar do !Impostor');
        return;
      }
      if (await refuseIfGameActive(msg, chat, userName)) return;

      const { msgs } = await readGroupToday(chat, msg);
      const picked = impostor.pickQuote(msgs, chatJid);
      if (picked.empty) {
        await replyWithMention(
          msg,
          `🕵️ ${userName}, não achei nenhuma frase decente hoje nesse grupo pra sortear. Conversem mais.`
        );
        return;
      }
      if (picked.tooFewAuthors) {
        await replyWithMention(
          msg,
          `🕵️ ${userName}, só uma pessoa falou algo aproveitável hoje — assim não tem nem graça adivinhar.`
        );
        return;
      }

      const { quote } = picked;
      const roundId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      jogos.startGame(chatJid, {
        type: 'impostor',
        host: senderId(msg),
        hostName: userName,
        targetAutor: quote.autor,
        targetNome: quote.nome,
        quoteText: quote.texto,
        // quem mais falou hoje: palpite que cita outra pessoa junto não vale (ver impostor.matchGuess)
        suspectNames: [...new Set(msgs.filter((m) => m.autor !== quote.autor && m.nome).map((m) => m.nome))],
        roundId,
        expiresAt: Date.now() + config.impostorWindowSec * 1000,
      });
      clearImpostorTimer(chatJid);
      impostorTimers.set(
        chatJid,
        setTimeout(() => {
          impostorTimers.delete(chatJid);
          const g = jogos.getGame(chatJid);
          if (!g || g.type !== 'impostor' || g.roundId !== roundId) return; // já acertaram
          if (!jogos.endGame(chatJid, g)) return;
          sendToChat(
            chat,
            `⏰ Tempo esgotado. Quem soltou essa pérola foi *${g.targetNome}*.\nMemória de peixe desse grupo.`,
            'avisar o fim do !Impostor'
          ).catch((err) => console.error('⚠️ Falha ao encerrar o !Impostor:', err.message));
        }, config.impostorWindowSec * 1000)
      );
      console.log(`🕵️ [${chatName}] !Impostor iniciado (alvo: ${quote.nome})`);
      await sendToChat(chat,
        `🕵️ *QUEM DISSE ISSO HOJE?*\n\n` +
          `_"${quote.texto}"_\n\n` +
          `⏳ ${config.impostorWindowSec}s — manda o nome ou marca @quem falou.`,
        'enviar a frase do !Impostor'
      );
    },
  },
];

module.exports = { commands, handleGameInput };
