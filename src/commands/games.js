'use strict';
/** Jogos: !10seg, !Quiz, !Votação/!vote e !Impostor, e as respostas dentro de um jogo aberto. */

const { askAI } = require('../services/ai');
const config = require('../config');
const impostor = require('../games/impostor');
const jogos = require('../games/jogos');
const { readGroupToday } = require('../core/history');
const { refuseBlocked } = require('../core/permissions');
const { enqueueText } = require('../core/queue');
const { consumeQuota, refuseNoQuota } = require('../core/quota');
const prompts = require('../core/prompts');
const { getMentionedIds, normName, replyWithMention, sendToChat, senderId } = require('../core/whatsapp');

// Prompt do !Quiz (o painel edita). A mensagem leva só o tema; o formato fica aqui no prompt.
prompts.define('quiz', {
  label: '!Quiz',
  group: 'Jogos',
  help: 'Recebe o tema pedido (ou "Tema livre"). O jogo aceita como certa a "resposta" do JSON. Antes de valer, a IA confere a pergunta sem ver a resposta e troca as que não batem.',
  json: ['pergunta', 'resposta'],
  sample: 'Tema: "futebol brasileiro"',
  text: [
    'Crie UMA pergunta de quiz para um grupo de amigos brasileiros, de dificuldade média.',
    '- Com tema, a pergunta é sobre ele. Em "Tema livre", escolha o assunto e varie: geografia, ciência, história, cinema, música, esporte, comida, bichos, Brasil.',
    '- Use um fato bem conhecido, que você sabe de cor, com uma única resposta possível, de 1 a 4 palavras.',
    '- Nenhuma palavra da resposta aparece na pergunta: quem lê não pode adivinhar só pelo enunciado.',
    '- Nada de opinião nem de dado que muda com o tempo. Só cite ano ou número se a pergunta precisar dele.',
    'Responda SOMENTE com JSON válido, sem markdown e sem texto extra:',
    '{"pergunta":"...","resposta":"..."}',
  ].join('\n'),
});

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

const quizTimers = new Map(); // chatJid → NodeJS.Timeout

function clearQuizTimer(chatJid) {
  const t = quizTimers.get(String(chatJid));
  if (t) {
    clearTimeout(t);
    quizTimers.delete(String(chatJid));
  }
}

// Chats onde um !Impostor está lendo o histórico (antes de o jogo existir): barra o segundo
const impostorStarting = new Set();

// Palavras que sozinhas não acertam um !Quiz ("dos" não acerta "Rio dos Macacos")
const QUIZ_STOPWORDS = new Set([
  'de', 'da', 'do', 'das', 'dos', 'e', 'em', 'o', 'a', 'os', 'as', 'um', 'uma',
  'the', 'of', 'and', 'del', 'la', 'le', 'los', 'las',
]);

/** Texto comparável do !Quiz: minúsculo, sem acento nem pontuação, palavras separadas por 1 espaço. */
function quizWords(s) {
  return normName(s).replace(/[^a-z0-9]+/g, ' ').trim();
}

/**
 * O palpite acerta a resposta? Vale se ele traz a resposta inteira ("acho que é Lisboa") ou um
 * pedaço dela em palavras inteiras com alguma palavra de verdade ("Cabral" para "Pedro Álvares
 * Cabral"). Pedaço de palavra não vale: "boa" não acerta "Lisboa", nem "17" acerta "7".
 */
function quizGuessMatches(text, resposta) {
  const guess = quizWords(text);
  const answer = quizWords(resposta);
  if (!guess || !answer) return false;
  const hasWords = (whole, part) => ` ${whole} `.includes(` ${part} `);
  if (hasWords(guess, answer)) return true;
  return hasWords(answer, guess) && guess.split(' ').some((w) => w.length >= 3 && !QUIZ_STOPWORDS.has(w));
}

// A IA às vezes inventa a pergunta ou erra a resposta dela. Quem confere é a própria IA, numa
// chamada separada que não vê a resposta: se ela responde outra coisa, a pergunta não presta.
const QUIZ_CHECK_PROMPT =
  'Você confere perguntas de quiz antes de elas irem para o jogo. Responda à pergunta com a resposta certa, em 1 a 4 palavras e mais nada. ' +
  'Escreva apenas NÃO SEI se a pergunta cita algo que você não conhece, traz um dado errado ou aceita mais de uma resposta certa.';
const QUIZ_TRIES = 4;
const QUIZ_MAX_TOKENS = 2048; // pensou demais: o askAI repete sem raciocínio, em segundos
const QUIZ_RECENT = 30;
const recentQuizAnswers = []; // o que já saiu desde que o bot subiu, para não repetir

async function askQuiz(tema) {
  const used = recentQuizAnswers.length ? `\n\nRespostas que já saíram (escolha outra): ${recentQuizAnswers.join('; ')}` : '';
  const raw = await askAI((tema ? `Tema: "${tema}"` : 'Tema livre') + used, { systemPrompt: prompts.system('quiz'), maxTokens: QUIZ_MAX_TOKENS });
  const m = String(raw).match(/\{[\s\S]*\}/);
  if (!m) throw new Error('JSON não encontrado na resposta da IA');
  const parsed = JSON.parse(m[0]);
  if (!parsed.pergunta || !parsed.resposta) throw new Error('campos pergunta/resposta ausentes');
  return { pergunta: String(parsed.pergunta).trim(), resposta: String(parsed.resposta).trim().slice(0, 120) };
}

/** Gera uma pergunta e só devolve se a conferência chegar à mesma resposta. */
async function makeQuiz(tema) {
  let problem = '';
  for (let i = 0; i < QUIZ_TRIES; i++) {
    const quiz = await askQuiz(tema);
    recentQuizAnswers.push(quiz.resposta); // a reprovada também: não adianta tentar a mesma de novo
    recentQuizAnswers.splice(0, recentQuizAnswers.length - QUIZ_RECENT);
    const check = await askAI(`Pergunta: ${quiz.pergunta}`, { systemPrompt: QUIZ_CHECK_PROMPT, maxTokens: QUIZ_MAX_TOKENS });
    if (quizGuessMatches(check, quiz.resposta)) return quiz;
    problem = `"${quiz.pergunta}" (${quiz.resposta}; na conferência: ${String(check).trim().slice(0, 60)})`;
    console.log(`🧠 !Quiz: pergunta reprovada na conferência: ${problem}`);
  }
  throw new Error(`nenhuma pergunta passou na conferência; a última foi ${problem}`);
}

/** Fim do !Quiz por tempo — mensagem com a resposta. */
function quizTimeUpText(game) {
  return `⏰ Tempo esgotado. A resposta era *${game.resposta}*.\nO nível desse grupo continua decepcionando.`;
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
 * - !10seg = 1º a responder PAGA; !Quiz = acerta (palavras inteiras, sem acento) ganha; errada → silêncio, jogo continua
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

  // no grupo, quem lançou o jogo não responde; na conversa direta ele é o único jogador
  if (chat.isGroup && senderId(msg) === game.host) return false;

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
    // o prazo vem antes da resposta: acerto depois do tempo não vale
    // (rede de segurança caso o timer do quiz não tenha disparado)
    if (Date.now() > game.expiresAt) {
      if (jogos.endGame(chatJid, game)) {
        clearQuizTimer(chatJid);
        await sendToChat(chat, quizTimeUpText(game));
      }
      return 'end';
    }
    if (!quizGuessMatches(text, game.resposta)) return 'keep'; // errada → silêncio, jogo continua
    if (!jogos.endGame(chatJid, game)) return 'end'; // alguém acertou um instante antes
    clearQuizTimer(chatJid);
    await sendToChat(
      chat,
      `👑 ${userName} acertou: *${game.resposta}*.\nPelo menos um neurônio ainda funciona aqui.`
    );
    return 'end';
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
      if (!ctx.isGroup) {
        await replyWithMention(msg, `⏱️ ${userName}, *${config.seg10Command}* só funciona em grupo (aqui só tem você pra pagar a rodada).`);
        return;
      }
      if (await refuseIfGameActive(msg, chat, userName)) return;
      const chatJid = chat.id._serialized;
      const game = jogos.startGame(chatJid, {
        type: 'seg10',
        host: senderId(msg),
        hostName: userName,
        chatName,
        expiresAt: Date.now() + config.seg10WindowSec * 1000,
      });
      // encerrar pelo painel: ninguém pagou
      game.finish = () => {
        if (!jogos.endGame(chatJid, game)) return Promise.resolve(false);
        return sendToChat(chat, '⏰ Desafio encerrado. Ninguém pagou a rodada desta vez.', 'encerrar o !10seg').then(() => true);
      };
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
      const result = await enqueueText(async () => {
        try {
          return await makeQuiz(tema);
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
      const chatJid = chat.id._serialized;
      const quizId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const game = jogos.startGame(chatJid, {
        type: 'quiz',
        host: sender,
        hostName: userName,
        chatName,
        pergunta: result.pergunta,
        resposta: result.resposta,
        quizId,
        expiresAt: Date.now() + config.quizWindowSec * 1000,
      });
      // fim do tempo (o timer ou o painel): revela a resposta
      const timeUp = () => {
        const g = jogos.getGame(chatJid);
        if (!g || g.type !== 'quiz' || g.quizId !== quizId) return Promise.resolve(false); // já acertaram
        clearQuizTimer(chatJid);
        if (!jogos.endGame(chatJid, g)) return Promise.resolve(false);
        return sendToChat(chat, quizTimeUpText(g), 'avisar o fim do !Quiz').then(
          () => true,
          (err) => console.error('⚠️ Falha ao encerrar o !Quiz:', err.message)
        );
      };
      game.finish = timeUp;
      // anuncia o fim na hora (antes só aparecia na próxima mensagem do grupo, às vezes horas depois)
      clearQuizTimer(chatJid);
      quizTimers.set(chatJid, setTimeout(timeUp, config.quizWindowSec * 1000));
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
      const game = jogos.startGame(chatJid, {
        type: 'votacao',
        host: senderId(msg),
        hostName: userName,
        chatName,
        tema,
        votos: {},
        voteId,
        expiresAt: Date.now() + config.votacaoWindowSec * 1000,
      });
      // fim da votação (o timer ou o painel): apura e mostra o placar
      const timeUp = () => {
        const g = jogos.getGame(chatJid);
        if (!g || g.type !== 'votacao' || g.voteId !== voteId) return Promise.resolve(false); // já apurada
        clearVotacaoTimer(chatJid);
        if (!jogos.endGame(chatJid, g)) return Promise.resolve(false);
        // timer: erro aqui não pode virar rejeição solta (derrubava o processo)
        return finalizeVotacao(chat, g).then(
          () => true,
          (err) => console.error('⚠️ Falha ao apurar a votação:', err.message)
        );
      };
      game.finish = timeUp;
      clearVotacaoTimer(chatJid);
      votacaoTimers.set(chatJid, setTimeout(timeUp, config.votacaoWindowSec * 1000));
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
      // ler o histórico leva segundos: um segundo !Impostor nesse meio tempo também passaria pela
      // checagem acima e sortearia outra frase por cima desta
      if (impostorStarting.has(chatJid)) {
        await replyWithMention(msg, `⏳ ${userName}, já tô sorteando uma frase. Calma.`);
        return;
      }
      impostorStarting.add(chatJid);
      let msgs;
      try {
        ({ msgs } = await readGroupToday(chat, msg));
      } finally {
        impostorStarting.delete(chatJid);
      }
      // outro jogo (!10seg, !Quiz...) pode ter começado enquanto o histórico era lido
      if (await refuseIfGameActive(msg, chat, userName)) return;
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
      const game = jogos.startGame(chatJid, {
        type: 'impostor',
        host: senderId(msg),
        hostName: userName,
        chatName,
        targetAutor: quote.autor,
        targetNome: quote.nome,
        quoteText: quote.texto,
        // quem mais falou hoje: palpite que cita outra pessoa junto não vale (ver impostor.matchGuess)
        suspectNames: [...new Set(msgs.filter((m) => m.autor !== quote.autor && m.nome).map((m) => m.nome))],
        roundId,
        expiresAt: Date.now() + config.impostorWindowSec * 1000,
      });
      // fim do tempo (o timer ou o painel): revela quem disse
      const timeUp = () => {
        const g = jogos.getGame(chatJid);
        if (!g || g.type !== 'impostor' || g.roundId !== roundId) return Promise.resolve(false); // já acertaram
        clearImpostorTimer(chatJid);
        if (!jogos.endGame(chatJid, g)) return Promise.resolve(false);
        return sendToChat(
          chat,
          `⏰ Tempo esgotado. Quem soltou essa pérola foi *${g.targetNome}*.\nMemória de peixe desse grupo.`,
          'avisar o fim do !Impostor'
        ).then(
          () => true,
          (err) => console.error('⚠️ Falha ao encerrar o !Impostor:', err.message)
        );
      };
      game.finish = timeUp;
      clearImpostorTimer(chatJid);
      impostorTimers.set(chatJid, setTimeout(timeUp, config.impostorWindowSec * 1000));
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
