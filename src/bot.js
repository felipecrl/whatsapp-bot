const path = require('path');
const fs = require('fs');
const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const config = require('./config');
const { askAI } = require('./ai');
const warzone = require('./warzone');
const climaMega = require('./climaMega');
const jogos = require('./jogos');
const historia = require('./historia');
const historiaFile = require('./historiaFile');
const meme = require('./meme');
const memeCaption = require('./memeCaption');
const RateLimiter = require('./rateLimiter');

const rateLimiter = new RateLimiter(
  path.join(__dirname, '..', 'data', 'rate-limits.json'),
  config.rateLimit.maxPerDay
);

// Fila global: processa UMA pesquisa por vez (a IA local atende 1 request de cada vez,
// e assim a ordem das respostas no grupo fica igual à ordem das perguntas).
let queue = Promise.resolve();
function enqueue(task) {
  const run = queue.then(task);
  queue = run.catch(() => {});
  return run;
}

// ===== Timers de apuração do !Votação (um por chat; substituído a cada nova votação) =====
const votacaoTimers = new Map(); // chatJid → NodeJS.Timeout
function clearVotacaoTimer(chatJid) {
  const t = votacaoTimers.get(String(chatJid));
  if (t) {
    clearTimeout(t);
    votacaoTimers.delete(String(chatJid));
  }
}

// ===== Permissões de comandos por grupo (GROUP_COMMANDS no .env) =====
// key → label do comando (para a mensagem "o que rola aqui")
const GROUP_COMMAND_DEFS = [
  ['pesquisa', `${config.command} <pergunta>`],
  ['resumo', config.resumoCommand],
  ['meta', config.metaCommand],
  ['arma', `${config.armaCommand} <nome> [jogo]`],
  ['diff', `${config.diffCommand} [jogo]`],
  ['quemdisse', `${config.quemDisseCommand} <texto>`],
  ['top10', config.top10Command],
  ['clima', `${config.climaCommand} <cidade>`],
  ['mega', config.megaCommand],
  ['dolar', config.dolarCommand],
  ['zoa', `${config.zoaCommand} @pessoa`],
  ['seg10', config.seg10Command],
  ['quiz', `${config.quizCommand} [tema]`],
  ['votacao', `${config.votacaoCommand} <tema>`],
  ['duelo', `${config.dueloCommand} @lutador1 @lutador2`],
  ['meme', `${config.memeCommand} <tema>`],
  ['traduza', `${config.traduzaCommand} <texto>`],
  ['melhora', `${config.melhoraCommand} <texto>`],
  ['decisao', `${config.decisaoCommand} [opções]`],
  ['piada', `${config.piadaCommand} [tema]`],
  ['horoscopo', `${config.horoscopoCommand} [signo]`],
  ['receita', `${config.receitaCommand} [ingrediente]`],
  ['drink', `${config.drinkCommand} [ingrediente]`],
];

/**
 * Comandos "IA fofa" — IA local com personalidade (consome cota).
 * `aliases` = grafias alternativas aceitas (ex.: !Decisão também como !decisao).
 */
const FUN_COMMANDS = {
  traduza: { cmd: config.traduzaCommand, aliases: [] },
  melhora: { cmd: config.melhoraCommand, aliases: [] },
  decisao: { cmd: config.decisaoCommand, aliases: ['!decisao'] },
  piada: { cmd: config.piadaCommand, aliases: [] },
  horoscopo: { cmd: config.horoscopoCommand, aliases: ['!horoscopo'] },
  receita: { cmd: config.receitaCommand, aliases: [] },
  drink: { cmd: config.drinkCommand, aliases: [] },
};

/** Feedback "pensando" de cada comando (mostrado na hora). */
const FUN_LABELS = {
  traduza: 'traduzindo',
  melhora: 'lapidando seu texto',
  decisao: 'decidindo por você',
  piada: 'pegando a piada',
  horoscopo: 'consultando as estrelas',
  receita: 'acendendo o fogo',
  drink: 'chamando o barman',
};

/** Casa a mensagem com um comando "IA fofa" (ou null). Preserva o argumento original. */
function matchFunCommand(lower, text) {
  for (const [key, def] of Object.entries(FUN_COMMANDS)) {
    for (const cmd of [def.cmd, ...def.aliases]) {
      if (lower === cmd || lower.startsWith(cmd + ' ')) {
        return { key, matched: cmd, arg: text.slice(cmd.length).trim() };
      }
    }
  }
  return null;
}

/** Signos canônicos — aceita grafia com ou sem acento (leão/leao, Áries/aries...). */
const SIGNOS = {
  aries: 'Áries',
  touro: 'Touro',
  gemeos: 'Gêmeos',
  cancer: 'Câncer',
  leao: 'Leão',
  virgem: 'Virgem',
  libra: 'Libra',
  escorpiao: 'Escorpião',
  sagitario: 'Sagitário',
  capricornio: 'Capricórnio',
  aquario: 'Aquário',
  peixes: 'Peixes',
};

/** Normaliza o signo digitado (sem acento, maiúsculo etc.). Se não for signo, devolve como veio. */
function normalizeSigno(arg) {
  const limpo = (arg || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  return SIGNOS[limpo] || arg;
}

/** Pergunta + systemPrompt de cada comando "IA fofa". */
function funQuestion(key, arg) {
  switch (key) {
    case 'traduza':
      return {
        question: `Texto: "${arg}"`,
        systemPrompt:
          'Você é um tradutor. Traduza o texto para o português do Brasil. ' +
          'Se o texto JÁ estiver em português, traduza para o inglês. ' +
          'Retorne APENAS a tradução, sem comentários, sem aspas, sem saudações. Mantenha o tom do original (formal ou informal).',
      };
    case 'melhora':
      return {
        question: `Texto: "${arg}"`,
        systemPrompt:
          'Você é um revisor profissional. Reescreva o texto em português do Brasil, claro, profissional e educado (estilo e-mail de trabalho), ' +
          'corrigindo erros e removendo gírias, mas preservando o significado. ' +
          'Retorne APENAS o texto reescrito, sem comentários, sem aspas, sem saudações.',
      };
    case 'decisao':
      return {
        question: arg
          ? `Decisão em aberto: ${arg}`
          : 'Decisão em aberto: (a pessoa nem deu opções — esculache a indecisão, invente 2 opções e escolha uma)',
        systemPrompt:
          'Você é o conselheiro cínico e sem paciência de um grupo de WhatsApp adulto. ' +
          'Escolha UMA das opções e dê uma justificativa ácida, seca, sarcástica e com veneno — esculachando a indecisão de quem perguntou. ' +
          '1 a 2 frases curtas em português do Brasil. Sem emojis fofos, sem rodeios, sem ficar em cima do muro. Retorne APENAS a resposta.',
      };
    case 'piada':
      return {
        question: arg ? `Piada sobre: ${arg}` : 'Piada livre (qualquer tema)',
        systemPrompt:
          'Conte UMA piada de humor ácido, cínico e adulto (nível boteco / stand-up sem filtro leve) em português do Brasil. ' +
          'PROIBIDO: trocadilho bobo, piada de tiozão infantil, piada de "o pontinho" ou moral da história. ' +
          'Máximo 3 linhas, direto no punchline. Nada de discriminação nem ataques sobre saúde/família/deficiência. Retorne APENAS a piada.',
      };
    case 'horoscopo':
      return {
        question: arg ? `Horóscopo para: ${normalizeSigno(arg)}` : 'Horóscopo universal do dia',
        systemPrompt:
          'Escreva um horóscopo do dia ÁCIDO, cínico e cruelmente sincero em português do Brasil — como quem não aguenta mais ler gente culpando os astros pelos próprios fracassos. ' +
          'Se um signo foi informado, esculache o estereótipo desse signo; senão, esculache o grupo inteiro. ' +
          'Máximo 4 linhas, sem emojis fofos e sem "mas vai ficar tudo bem". Retorne APENAS o horóscopo.',
      };
    case 'receita':
      return {
        question: arg ? `Receita com/para: ${arg}` : 'Receita rápida livre',
        systemPrompt:
          'Sugira uma receita rápida e fácil com ingredientes comuns no Brasil (máx. 6 ingredientes, preparo em 3-4 passos), ' +
          'mas narrada por um chef rabugento, sarcástico e convencido de que a pessoa não sabe nem ferver água. ' +
          'A receita precisa ser REAL e funcional; o tempero é a humilhação culinária. Sem fofura. Retorne APENAS a receita.',
      };
    case 'drink':
      return {
        question: arg ? `Drink com/para: ${arg}` : 'Drink livre',
        systemPrompt:
          'Sugira um drink fácil de fazer em casa (ingredientes e preparo em 3-4 passos), ' +
          'narrado por um bartender cínico que já viu gente demais estragando bebida boa pra esquecer as próprias escolhas ruins. ' +
          'A receita precisa ser REAL e boa; o tom é seco e debochado. Retorne APENAS o drink.',
      };
    default:
      return { question: arg || '', systemPrompt: '' };
  }
}

/** Comandos liberados num grupo. Grupo não configurado → todos liberados. */
function groupAllowedKeys(chatId) {
  const configured = config.groupCommands.get(String(chatId).toLowerCase());
  if (!configured) return new Set(GROUP_COMMAND_DEFS.map(([key]) => key));
  const keys = new Set();
  for (const [key] of GROUP_COMMAND_DEFS) {
    if (configured.has(key) || configured.has('all')) keys.add(key);
  }
  return keys;
}

function commandAllowed(msg, key) {
  return groupAllowedKeys(chatId(msg)).has(key);
}

/** Resposta amigável quando o comando não é liberado no grupo */
function blockedCommandMessage(msg, userName, cmdLabel) {
  const keys = groupAllowedKeys(chatId(msg));
  const labels = GROUP_COMMAND_DEFS.filter(([key]) => keys.has(key)).map(([, label]) => label);
  const here = labels.length ? `aqui só rola: ${labels.join(', ')} 🙈` : 'aqui meu chefe bloqueou até isso 🧘‍♂️';
  return [
    `🚫 ${userName}, ${cmdLabel} não é liberado nesse grupo... ${here}`,
    `Manda ${config.helpCommand} que eu te mostro o cardápio completo 😉`,
  ].join('\n');
}

function createBot() {
  const client = new Client({
    authStrategy: new LocalAuth({ dataPath: path.join(__dirname, '..', '.wwebjs_auth') }),
    puppeteer: {
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    },
  });

  client.on('qr', (qr) => {
    qrcode.generate(qr, { small: true });
    console.log('\n📱 Escaneie o QR code acima com o WhatsApp do seu número\n   (WhatsApp > Aparelhos conectados > Conectar aparelho)\n');
  });

  // ===== Ouvindo =====
  // O Client (whatsapp-web.js) entrega TODAS as mensagens num evento global —
  // nessa versão do pacote, Chat não é EventEmitter (chat.on não existe).
  // Então a gente descarta CEGO, logo na chegada, quem não está na allow-list:
  // sem log, sem processamento, sem chamar getChat().
  function shouldListen(msg) {
    if (isOwnListGroups(msg)) return true;
    const cid = chatId(msg);
    const isGroup = String(cid).endsWith('@g.us');
    if (isGroup) {
      // allow-list vazia = qualquer grupo (comportamento antigo, mantido)
      return config.groups.length === 0 || config.groups.includes(cid);
    }
    return config.allowDirect;
  }

  function runDailyCleanups() {
    // 🧹 remove o log de dias anteriores (só existe o de hoje)
    historiaFile
      .cleanup()
      .then((n) => {
        if (n) console.log(`🧹 ${n} arquivo(s) de dia(s) anterior(es) removido(s)`);
      })
      .catch(() => {});
    // 🧹 remove memes com mais de 24h (a pasta só acumula o dia)
    try {
      const memesLimpos = meme.cleanOldMemes();
      if (memesLimpos) console.log(`🧹 ${memesLimpos} meme(s) antigo(s) removido(s)`);
    } catch (err) {
      console.warn(`⚠️  Falha ao limpar memes antigos: ${err.message}`);
    }
  }

  let cleanupTimer = null;

  client.on('ready', () => {
    console.log('✅ Bot conectado e pronto!');
    runDailyCleanups();
    if (!cleanupTimer) {
      cleanupTimer = setInterval(runDailyCleanups, 12 * 60 * 60 * 1000);
      if (cleanupTimer.unref) cleanupTimer.unref();
    }
    if (config.groups.length === 0) {
      console.log('ℹ️  ALLOWED_GROUPS vazio: o bot responderá em QUALQUER grupo.');
    } else {
      console.log(`ℹ️  Grupos permitidos: ${config.groups.join(', ')}`);
    }
    if (!config.allowDirect) {
      console.log('ℹ️  ALLOW_DIRECT=false: conversas diretas serão ignoradas.');
    }
    if (config.groupCommands.size > 0) {
      const parts = [...config.groupCommands.entries()].map(
        ([id, cmds]) => `${id} → ${cmds.has('all') ? 'todos os comandos' : [...cmds].join(', ') || '(nenhum — só !Comandos)'}`
      );
      console.log(`ℹ️  Comandos por grupo (GROUP_COMMANDS):
   ${parts.join('\n   ')}
   (grupos não listados → todos os comandos)`);
    }
    if (!config.ollama.model) {
      console.log('⚠️  OLLAMA_MODEL ainda não definido no .env — defina antes de testar o !Pesquisa');
    }
  });

  // ===== Bem-vindo / Tchau automático (grupo) =====
  // Mensagens fixas (sem IA, sem cota): zoeia de boas-vindas quando alguém chega
  // e "choro falso" quando alguém sai. Respeita ALLOWED_GROUPS e WELCOME_GOODBYE.
  const WELCOME_MSGS = [
    '{nome} entrou. O QI médio do grupo acabou de cair.',
    'Olha quem chegou: {nome}. Mais um que não trabalha e veio atrapalhar.',
    '{nome} entrou no grupo. Ninguém pediu, mas também ninguém conseguiu impedir.',
    'Chegou {nome}. Já pode preparar a desculpa antes de tomar o primeiro !zoa.',
    '{nome} apareceu. Agora a falta de assunto tem mais um reforço.',
  ];
  const BYE_MSGS = [
    '{nome} saiu. Finalmente alguma notícia boa hoje.',
    'Adeus, {nome}. Nem a memória do grupo vai sentir falta.',
    '{nome} vazou. O silêncio nunca pareceu tão produtivo.',
    '{nome} pediu pra sair. Pelo menos uma decisão lúcida na vida.',
  ];
  const pickMsg = (arr) => arr[Math.floor(Math.random() * arr.length)];

  async function handleGroupNotice(notification, action) {
    try {
      if (!config.welcomeGoodbye) return;
      const gid = notification && notification.chatId;
      if (!String(gid).endsWith('@g.us')) return;
      if (config.groups.length && !config.groups.includes(gid)) return;

      const pJids = (notification.recipientIds || [])
        .map((p) => stripDevice(typeof p === 'string' ? p : p && p._serialized))
        .filter(Boolean);
      if (!pJids.length) return;

      // o bot entrando/saindo do grupo = nada a comemorar
      const botId = stripDevice(client.info && client.info.wid && client.info.wid._serialized);
      if (botId && pJids.includes(botId)) return;

      const nomes = [];
      for (const jid of pJids.slice(0, 3)) {
        let n = null;
        try {
          const c = await client.getContactById(jid);
          n = c && (c.name || c.pushname);
        } catch {}
        nomes.push(n || 'alguém');
      }
      const extra = pJids.length > 3 ? ` (+${pJids.length - 3})` : '';
      const text = (action === 'add' ? pickMsg(WELCOME_MSGS) : pickMsg(BYE_MSGS))
        .replace('{nome}', `${nomes.join(', ')}${extra}`);

      const chat = await notification.getChat();
      await chat.sendMessage(text, { mentions: pJids });
      console.log(`👋 [${action}] em ${gid}: ${pJids.length} participante(s)`);
    } catch (err) {
      console.error('⚠️ Falha no bem-vindo/tchau:', err.message);
    }
  }

  client.on('group_join', (notification) => handleGroupNotice(notification, 'add'));
  client.on('group_leave', (notification) => handleGroupNotice(notification, 'remove'));

  client.on('message_create', (msg) => {
    // Em mensagens do próprio número conectado (fromMe), só processa comandos
    // iniciados por "!" (evita loop com as respostas do bot e não dispara
    // jogos/dicas com mensagens normais suas).
    if (msg.fromMe && !(msg.body && msg.body.trim().startsWith('!'))) return;
    if (!shouldListen(msg)) return; // fora da allow-list: nem log, nem processamento

    // 📝 grava no arquivo do dia (base do !Top10 e !QuemDisse) — best-effort
    // Ignora fromMe para não poluir o histórico com as respostas do próprio bot.
    if (!msg.fromMe && String(chatId(msg)).endsWith('@g.us')) {
      historiaFile.logGroupMessage(msg).catch((err) => {
        console.error('⚠️ Falha ao logar mensagem no arquivo do dia:', err.message);
      });
    }
    if (config.verbose) {
      console.log(
        `📩 msg recebida${msg.fromMe ? ' (próprio número)' : ''}: chat=${chatId(msg)} body=${JSON.stringify(msg.body).slice(0, 120)}`
      );
    }
    handleMessage(msg).catch((err) => {
      console.error('Erro ao processar mensagem:', err.message);
    });
  });

  client.on('disconnected', (reason) => {
    console.error('❌ Bot desconectado:', reason);
    process.exit(1);
  });

  client.initialize();
  return client;
}

async function handleMessage(msg) {
  if (!msg.body) {
    if (config.verbose) console.log('📩 ignorada: mensagem sem texto');
    return;
  }
  const text = msg.body.trim();
  const lower = text.toLowerCase();

  const chat = await msg.getChat();
  const isGroup = !!chat.isGroup;

  // Onde responder (vale para todos os comandos, exceto !Grupos enviado pelo próprio dono)
  if (!isOwnListGroups(msg)) {
    if (isGroup) {
      if (config.groups.length > 0 && !config.groups.includes(chat.id._serialized)) {
        if (config.verbose) console.log('📩 ignorada: grupo não está na ALLOWED_GROUPS');
        return;
      }
    } else if (!config.allowDirect) {
      if (config.verbose) console.log('📩 ignorada: conversas diretas desabilitadas (ALLOW_DIRECT=false)');
      return;
    }
  }

  let userName = 'você';
  try {
    const contact = msg.fromMe
      ? await msg.client.getContactById(senderId(msg))
      : await msg.getContact();
    userName = contact.pushname || (msg.fromMe && msg.client?.info?.pushname) || 'você';
  } catch {
    userName = (msg.fromMe && msg.client?.info?.pushname) || 'você';
  }
  const chatName = chat.name || 'conversa direta';

  // ===== Entrada de jogo (!10seg / !Quiz / !Votação) — ANTES do roteamento de comandos =====
  // Dentro da janela, mensagens comuns do grupo valem como resposta; comandos (!...) seguem normais.
  // handleGameInput retorna: 'end' (consumiu e o jogo acabou) | 'keep' (consumiu, jogo continua)
  // | false (não era resposta do jogo → devolve o jogo e segue o roteamento normal).
  if (isGroup) {
    const game = jogos.takeGame(chat.id._serialized);
    if (game) {
      const result = await handleGameInput(game, { msg, text, userName, chat });
      if (result === 'end') return; // jogo consumiu a mensagem e terminou
      if (result === 'keep') {
        jogos.putGame(chat.id._serialized, game); // jogo continua (ex.: voto registrado, resposta errada)
        return;
      }
      // false: não era resposta do jogo (comando ou do próprio host) → devolve o jogo
      jogos.putGame(chat.id._serialized, game);
    }
  }

  // ===== Comando !Comandos — ajuda (livre, não consome cota) =====
  if (lower === config.helpCommand || lower.startsWith(config.helpCommand + ' ')) {
    console.log(`🤖 [${chatName}] ${userName}: ${config.helpCommand}`);
    await handleHelp(msg, userName);
    return;
  }

  // ===== Comando !Grupos — ADMIN ONLY: lista os grupos onde o bot está =====
  if (lower === config.listGroupsCommand || lower.startsWith(config.listGroupsCommand + ' ')) {
    console.log(`🤖 [${chatName}] ${userName}: ${config.listGroupsCommand}`);
    await handleListGroups(msg, userName);
    return;
  }

  // ===== Comando !Resumo — resumo engraçado do dia =====
  if (lower === config.resumoCommand || lower.startsWith(config.resumoCommand + ' ')) {
    if (!commandAllowed(msg, 'resumo')) {
      console.log(`🤖 [${chatName}] ${userName}: ${config.resumoCommand} (não liberado neste grupo)`);
      await replyWithMention(msg, blockedCommandMessage(msg, userName, config.resumoCommand));
      return;
    }
    console.log(`🤖 [${chatName}] ${userName}: ${config.resumoCommand}`);
    await handleSummary(msg, userName, chat);
    return;
  }

  // ===== Comando !Meta [jogo] — top 5 do COD (MetaRadar) =====
  if (lower === config.metaCommand || lower.startsWith(config.metaCommand + ' ')) {
    if (!commandAllowed(msg, 'meta')) {
      console.log(`🤖 [${chatName}] ${userName}: ${config.metaCommand} (não liberado neste grupo)`);
      await replyWithMention(msg, blockedCommandMessage(msg, userName, config.metaCommand));
      return;
    }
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
    return;
  }

  // ===== Comando !Arma <nome da arma> — build de uma arma (MetaRadar) =====
  // (!Armas, no plural, sem nome → top 5, igual ao !Meta — tolerância a digitação)
  if (
    lower === config.armaCommand ||
    lower === config.armaCommand + 's' ||
    lower.startsWith(config.armaCommand + ' ')
  ) {
    // !Arma / !Armas (sem nome) → armaQuery vazio → top 5
    const rawArmaQuery =
      lower === config.armaCommand || lower === config.armaCommand + 's'
        ? ''
        : text.slice(config.armaCommand.length).trim();
    if (!commandAllowed(msg, 'arma')) {
      console.log(`🤖 [${chatName}] ${userName}: ${config.armaCommand} ${rawArmaQuery || ''} (não liberado neste grupo)`);
      await replyWithMention(msg, blockedCommandMessage(msg, userName, config.armaCommand));
      return;
    }
    // Separa o jogo do final (opcional): "!Arma kg7 mw4"
    const { name: weaponQuery, game: armaGame } = warzone.splitGame(rawArmaQuery);
    const armaLabel = armaGame ? armaGame.label : warzone.gameInfo(config.warzone.game).label;
    console.log(
      `🤖 [${chatName}] ${userName}: ${config.armaCommand} ${weaponQuery || '(sem nome → top 5)'}${armaGame ? ' ' + armaGame.label : ''}`
    );
    await handleArma(msg, userName, weaponQuery, armaGame, armaLabel);
    return;
  }

  // ===== Comando !Diff [jogo] — buff/nerf do último patch (MetaRadar) =====
  if (lower === config.diffCommand || lower.startsWith(config.diffCommand + ' ')) {
    if (!commandAllowed(msg, 'diff')) {
      console.log(`🤖 [${chatName}] ${userName}: ${config.diffCommand} (não liberado neste grupo)`);
      await replyWithMention(msg, blockedCommandMessage(msg, userName, config.diffCommand));
      return;
    }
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
    return;
  }

  // ===== Comando !Top10 — ranking do dia (100% local, não consome cota) =====
  if (lower === config.top10Command) {
    if (!commandAllowed(msg, 'top10')) {
      console.log(`🤖 [${chatName}] ${userName}: ${config.top10Command} (não liberado neste grupo)`);
      await replyWithMention(msg, blockedCommandMessage(msg, userName, config.top10Command));
      return;
    }
    console.log(`🤖 [${chatName}] ${userName}: ${config.top10Command}`);
    await handleTop10(msg, userName, chat);
    return;
  }

  // ===== Comando !QuemDisse <texto> — busca no dia (100% local, não consome cota) =====
  if (lower === config.quemDisseCommand || lower.startsWith(config.quemDisseCommand + ' ')) {
    const query = text.slice(config.quemDisseCommand.length).trim();
    if (!query) {
      await replyWithMention(
        msg,
        `😅 ${userName}, manda assim: ${config.quemDisseCommand} <o que foi dito>\nEx.: ${config.quemDisseCommand} pizza`
      );
      return;
    }
    if (!commandAllowed(msg, 'quemdisse')) {
      console.log(`🤖 [${chatName}] ${userName}: ${config.quemDisseCommand} ${query} (não liberado neste grupo)`);
      await replyWithMention(msg, blockedCommandMessage(msg, userName, config.quemDisseCommand));
      return;
    }
    console.log(`🤖 [${chatName}] ${userName}: ${config.quemDisseCommand} "${query}"`);
    await handleQuemDisse(msg, userName, chat, query);
    return;
  }

  // ===== Comando !Clima <cidade> — tempo via Open-Meteo (grátis, não consome cota) =====
  if (lower === config.climaCommand || lower.startsWith(config.climaCommand + ' ')) {
    const cidade = text.slice(config.climaCommand.length).trim();
    if (!cidade) {
      await replyWithMention(
        msg,
        `😅 ${userName}, manda assim: ${config.climaCommand} <cidade>\nEx.: ${config.climaCommand} Curitiba`
      );
      return;
    }
    if (!commandAllowed(msg, 'clima')) {
      console.log(`🤖 [${chatName}] ${userName}: ${config.climaCommand} ${cidade} (não liberado neste grupo)`);
      await replyWithMention(msg, blockedCommandMessage(msg, userName, config.climaCommand));
      return;
    }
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
    return;
  }

  // ===== Comando !Mega — último resultado da Mega-Sena (grátis, não consome cota) =====
  if (lower === config.megaCommand) {
    if (!commandAllowed(msg, 'mega')) {
      console.log(`🤖 [${chatName}] ${userName}: ${config.megaCommand} (não liberado neste grupo)`);
      await replyWithMention(msg, blockedCommandMessage(msg, userName, config.megaCommand));
      return;
    }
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
    return;
  }

  // ===== Comando !Dolar / !Dólar — cotação USD/EUR/BTC (grátis, não consome cota) =====
  if (lower === config.dolarCommand || lower === '!dólar') {
    if (!commandAllowed(msg, 'dolar')) {
      console.log(`🤖 [${chatName}] ${userName}: ${config.dolarCommand} (não liberado neste grupo)`);
      await replyWithMention(msg, blockedCommandMessage(msg, userName, config.dolarCommand));
      return;
    }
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
    return;
  }

  // ===== Comando !Zoa @pessoa — zoeira individual do dia (IA local, consome cota) =====
  // Aceita menção (!Zoa @Fulano) ou nome simples (!Zoa fulano). !Zoar = alias.
  if (
    lower === config.zoaCommand ||
    lower.startsWith(config.zoaCommand + ' ') ||
    lower === config.zoaCommand + 'r' ||
    lower.startsWith(config.zoaCommand + 'r ')
  ) {
    const isAliasR = lower === config.zoaCommand + 'r' || lower.startsWith(config.zoaCommand + 'r ');
    const alvo = isAliasR ? text.slice(config.zoaCommand.length + 1).trim() : text.slice(config.zoaCommand.length).trim();
    if (!alvo) {
      await replyWithMention(
        msg,
        `😅 ${userName}, manda assim: ${config.zoaCommand} @pessoa\nEx.: ${config.zoaCommand} @Dudu (ou só o nome: ${config.zoaCommand} dudu)`
      );
      return;
    }
    if (!commandAllowed(msg, 'zoa')) {
      console.log(`🤖 [${chatName}] ${userName}: ${config.zoaCommand} ${alvo} (não liberado neste grupo)`);
      await replyWithMention(msg, blockedCommandMessage(msg, userName, config.zoaCommand));
      return;
    }
    console.log(`🤖 [${chatName}] ${userName}: ${config.zoaCommand} ${alvo}`);
    await handleZoa(msg, userName, chat, alvo);
    return;
  }

  // ===== Jogo !10seg — quem responder primeiro dentro da janela PAGA a rodada (sem IA/cota) =====
  if (lower === config.seg10Command) {
    if (!commandAllowed(msg, 'seg10')) {
      console.log(`🤖 [${chatName}] ${userName}: ${config.seg10Command} (não liberado neste grupo)`);
      await replyWithMention(msg, blockedCommandMessage(msg, userName, config.seg10Command));
      return;
    }
    console.log(`🤖 [${chatName}] ${userName}: ${config.seg10Command}`);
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
    return;
  }

  // ===== Jogo !Quiz — IA gera a pergunta, 1º a responder certo vence (cota só na geração) =====
  if (lower === config.quizCommand || lower.startsWith(config.quizCommand + ' ')) {
    if (!commandAllowed(msg, 'quiz')) {
      console.log(`🤖 [${chatName}] ${userName}: ${config.quizCommand} (não liberado neste grupo)`);
      await replyWithMention(msg, blockedCommandMessage(msg, userName, config.quizCommand));
      return;
    }
    const tema = lower.startsWith(config.quizCommand + ' ')
      ? text.slice(config.quizCommand.length).trim()
      : '';
    console.log(`🤖 [${chatName}] ${userName}: ${config.quizCommand}${tema ? ' ' + tema : ''}`);

    const sender = senderId(msg);
    if (!rateLimiter.check(sender)) {
      await replyWithMention(msg, quotaExceededMessage(userName));
      return;
    }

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
        rateLimiter.consume(sender);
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
    return;
  }

  // ===== Comando !Votação <tema> — votação do grupo com apuração automática (sem IA/cota) =====
  if (lower === config.votacaoCommand || lower.startsWith(config.votacaoCommand + ' ')) {
    if (!commandAllowed(msg, 'votacao')) {
      console.log(`🤖 [${chatName}] ${userName}: ${config.votacaoCommand} (não liberado neste grupo)`);
      await replyWithMention(msg, blockedCommandMessage(msg, userName, config.votacaoCommand));
      return;
    }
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
      setTimeout(async () => {
        votacaoTimers.delete(chatJid);
        const g = jogos.takeGame(chatJid);
        if (!g || g.type !== 'votacao' || g.voteId !== voteId) {
          if (g) jogos.putGame(chatJid, g); // outro jogo substituiu → devolve
          return;
        }
        await finalizeVotacao(chat, g);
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
    return;
  }

  // ===== !vote sem votação ativa — não deixa ninguém no escuro =====
  if (/^!(vote|voto)(\s|$)/.test(lower)) {
    if (!commandAllowed(msg, 'votacao')) {
      await replyWithMention(msg, blockedCommandMessage(msg, userName, config.votacaoCommand));
      return;
    }
    await replyWithMention(
      msg,
      `🗳️ ${userName}, não há votação aberta agora!\n` +
        `Quer votar em algo? Abra uma: ${config.votacaoCommand} <tema>`
    );
    return;
  }

  // ===== Comando !Duelo @a @b — IA julga quem venceu a discussão (IA local, consome cota) =====
  if (lower === config.dueloCommand || lower.startsWith(config.dueloCommand + ' ')) {
    if (!commandAllowed(msg, 'duelo')) {
      console.log(`🤖 [${chatName}] ${userName}: ${config.dueloCommand} (não liberado neste grupo)`);
      await replyWithMention(msg, blockedCommandMessage(msg, userName, config.dueloCommand));
      return;
    }
    const mentions = getMentionedIds(msg);
    if (mentions.length < 2) {
      await replyWithMention(
        msg,
        `🥊 ${userName}, duelo precisa de DOIS lutadores!\n` +
          `Assim: ${config.dueloCommand} @lutador1 @lutador2 (mencione os dois)\n` +
          `Ex.: ${config.dueloCommand} @Dudu @Jhon`
      );
      return;
    }
    if (mentions[0] === mentions[1]) {
      await replyWithMention(
        msg,
        `🥊 ${userName}, duelo contra si mesmo? Corajoso, mas o tribunal não aceita. Mencione duas pessoas diferentes 😏`
      );
      return;
    }
    console.log(`🤖 [${chatName}] ${userName}: ${config.dueloCommand} ${mentions[0]} vs ${mentions[1]}`);
    await handleDuelo(msg, userName, chat, text, mentions[0], mentions[1]);
    return;
  }

  // ===== !Meme <tema> — IA escreve a piada + prompt; ComfyUI (Windows) desenha a imagem (IA local, consome cota) =====
  if (lower === config.memeCommand || lower.startsWith(config.memeCommand + ' ')) {
    if (!commandAllowed(msg, 'meme')) {
      console.log(`🤖 [${chatName}] ${userName}: ${config.memeCommand} (não liberado neste grupo)`);
      await replyWithMention(msg, blockedCommandMessage(msg, userName, config.memeCommand));
      return;
    }
    const tema = text.slice(config.memeCommand.length).trim();

    // 📸 Foto anexada (ou respondida/quoted) no comando → vira a BASE do meme (img2img)
    let photoPath = null;
    let mediaMsg = null;
    if (msg.hasMedia && (msg.type === 'image' || msg.type === 'sticker')) {
      mediaMsg = msg;
    } else if (msg.hasQuotedMsg) {
      try {
        const quoted = await msg.getQuotedMessage();
        if (quoted && quoted.hasMedia && (quoted.type === 'image' || quoted.type === 'sticker')) {
          mediaMsg = quoted;
        }
      } catch {}
    }
    if (mediaMsg) {
      try {
        const media = await mediaMsg.downloadMedia();
        if (media && media.data) {
          const rawSub = String(media.mimetype || 'image/jpeg').split('/')[1] || 'jpg';
          const ext = rawSub.split(';')[0].replace(/[^a-z0-9]/gi, '').toLowerCase() || 'jpg';
          photoPath = path.join(
            config.comfyui.outputDir,
            `src-${Date.now()}-${Math.floor(Math.random() * 1e6)}.${ext}`
          );
          fs.mkdirSync(config.comfyui.outputDir, { recursive: true });
          fs.writeFileSync(photoPath, Buffer.from(media.data, 'base64'));
        }
      } catch (e) {
        console.log(`⚠️  !Meme: falha ao baixar a foto anexada (${e.message}) — sigo sem ela`);
        photoPath = null;
      }
    }

    if (!tema && !photoPath) {
      await replyWithMention(
        msg,
        `🎨 ${userName}, manda assim: ${config.memeCommand} <tema> (ou anexa uma FOTO que eu transformo!)\nEx.: ${config.memeCommand} dia de segunda-feira`
      );
      return;
    }
    const temaEfetivo = tema || 'a foto que mandaram';
    console.log(`🤖 [${chatName}] ${userName}: ${config.memeCommand} ${temaEfetivo}${photoPath ? ' (com foto)' : ''}`);
    await handleMeme(msg, userName, chat, temaEfetivo, senderId(msg), photoPath);
    return;
  }

  // ===== Comandos "IA fofa": !Traduza, !Melhora, !Decisão, !Piada, !Horóscopo, !Receita, !Drink =====
  const fun = matchFunCommand(lower, text);
  if (fun) {
    const { key, matched, arg } = fun;
    if ((key === 'traduza' || key === 'melhora') && !arg) {
      const exemplo = key === 'traduza' ? '"see you later alligator"' : '"cara preciso falar com o chefe hoje"';
      await replyWithMention(msg, `😅 ${userName}, manda assim: ${matched} <texto>\nEx.: ${matched} ${exemplo}`);
      return;
    }
    if (!commandAllowed(msg, key)) {
      console.log(`🤖 [${chatName}] ${userName}: ${matched}${arg ? ' ' + arg : ''} (não liberado neste grupo)`);
      await replyWithMention(msg, blockedCommandMessage(msg, userName, matched));
      return;
    }
    console.log(`🤖 [${chatName}] ${userName}: ${matched}${arg ? ' ' + arg : ''}`);
    const { question, systemPrompt } = funQuestion(key, arg);
    await handleFunAI(msg, userName, chat, FUN_LABELS[key], question, systemPrompt);
    return;
  }

  // ===== Comando principal (!Pesquisa) =====
  if (!lower.startsWith(config.command)) {
    // ===== Comando desconhecido — não deixa ninguém no escuro =====
    // Chegou aqui = não casou com NENHUM comando conhecido (nem !pesquisa).
    // Se começa com "!" + palavra (3+ letras), alguém provavelmente tentou
    // usar o bot: a gente explica em vez de calar.
    // (palavras curtas tipo "!ar" não disparam — evita false positive)
    const unknownCmd = /^!([a-z0-9_]{3,})(\s|$)/.exec(lower);
    if (unknownCmd) {
      const cmd = unknownCmd[0].trim();
      console.log(`🤖 [${chatName}] ${userName}: comando desconhecido "${cmd}"`);
      const hereLabels = GROUP_COMMAND_DEFS.filter(([k]) => groupAllowedKeys(chatId(msg)).has(k)).map(([, l]) => l);
      const lines = [
        `Hmmm, ${cmd}... isso eu não conheço 🤔`,
        `Meus comandos aqui: ${hereLabels.join(', ')}`,
        `Manda ${config.helpCommand} que eu te explico tudinho 😉`,
      ];
      await replyWithMention(msg, lines.join('\n'));
      return;
    }
    if (config.verbose) console.log(`📩 ignorada: não começa com "${config.command}"`);
    return;
  }

  if (!commandAllowed(msg, 'pesquisa')) {
    console.log(`🤖 [${chatName}] ${userName}: ${config.command} (não liberado neste grupo)`);
    await replyWithMention(msg, blockedCommandMessage(msg, userName, config.command));
    return;
  }

  const question = text.slice(config.command.length).trim();
  console.log(`🤖 [${chatName}] ${userName}: ${question || '(sem pergunta)'}`);

  // Comando sem pergunta -> dica de uso
  if (!question) {
    const hint =
      `Olá, ${userName}! 📚\n` +
      `Como usar: ${config.command} <sua pergunta>\n` +
      `Ex.: ${config.command} o que é computação quântica?\n` +
      `Quer ver tudo o que eu faço? Manda ${config.helpCommand} 😉\n\n` +
      `Sua cota de hoje: ${rateLimiter.remaining(senderId(msg))}/${config.rateLimit.maxPerDay}`;
    await msg.reply(hint);
    return;
  }

  // Limite de 3 usos/dia por PESSOA (chave = msg.author, não o grupo)
  const sender = senderId(msg);
  if (!rateLimiter.check(sender)) {
    await replyWithMention(msg, quotaExceededMessage(userName));
    return;
  }

  // Feedback imediato
  await msg.reply(`🔎 ${userName}, pesquisando...`);
  await chat.sendStateTyping().catch(() => {});

  // Processa em fila (uma por vez)
  const result = await enqueue(async () => {
    try {
      const answer = await askAI(question);
      rateLimiter.consume(sender);
      console.log(`✅ Resposta gerada para ${userName} (${rateLimiter.remaining(sender)} restantes hoje)`);
      return answer;
    } catch (err) {
      console.error(`❌ Falha na IA para ${userName}: ${err.message}`);
      return null;
    }
  });

  // Falha na IA: avisa no grupo (a cota da pessoa NÃO foi consumida)
  if (!result) {
    await replyWithMention(
      msg,
      `😔 ${userName}, a IA local não conseguiu gerar a resposta agora (ela pode estar ocupada com outro uso do Ollama). Tente novamente em alguns segundos — sua cota de hoje NÃO foi consumida.`
    );
    return;
  }

  // Resposta final, mencionando quem perguntou
  await replyWithMention(msg, `@${shortId(sender)} ${result}`);
}

async function handleSummary(msg, userName, chat) {
  // Limite de usos/dia por PESSOA (chave = msg.author, não o grupo)
  const sender = senderId(msg);
  if (!rateLimiter.check(sender)) {
    await replyWithMention(msg, quotaExceededMessage(userName));
    return;
  }

  // Feedback imediato (com aviso de zoeira)
  await msg.reply(`📋 ${userName}, lendo as pérolas de hoje...`);
  await chat.sendStateTyping().catch(() => {});

  const result = await enqueue(async () => {
    try {
      let conversa;
      try {
        conversa = await buildTodayTranscript(chat);
      } catch (err) {
        console.error('Erro ao ler histórico do grupo:', err.message);
        throw new Error('Não consegui ler o histórico do grupo agora.');
      }

      if (!conversa.transcript) {
        return { noContent: true, mediaCount: conversa.mediaCount };
      }

      const answer = await askAI(
        'Resuma a conversa de HOJE no grupo, conforme o seu estilo.\n\n' +
          `CONVERSA (hora — autor: texto):\n${conversa.transcript}` +
          (conversa.mediaCount > 0
            ? `\n\n(Obs.: rolaram também ${conversa.mediaCount} mensagem(ns) de mídia/sticker sem texto — use isso na zoeira.)`
            : ''),
        { systemPrompt: config.summaryPrompt }
      );

      rateLimiter.consume(sender);
      console.log(`✅ Resumo gerado para ${userName} (${rateLimiter.remaining(sender)} restantes hoje)`);
      return { answer };
    } catch (err) {
      console.error(`❌ Falha no resumo para ${userName}: ${err.message}`);
      return null;
    }
  });

  if (!result) {
    await replyWithMention(
      msg,
      '😔 Não consegui resumir agora — a IA local deve estar ocupada. Tente de novo em instantes (sua cota de hoje NÃO foi consumida).'
    );
    return;
  }

  // Dia silencioso: zoar o silêncio
  if (result.noContent) {
    const extra =
      result.mediaCount > 0
        ? ` (mas rolaram ${result.mediaCount} mídia/sticker no meio 🤨)`
        : '';
    await replyWithMention(
      msg,
      `🤷 ${userName}, o grupo está em silêncio absoluto hoje...${extra}\n` +
        `Ou ninguém se aguenta mais aqui, ou resolveram trabalhar pelo menos um dia.`
    );
    return;
  }

  await replyWithMention(msg, `@${shortId(sender)}\n${result.answer}`);
}

/**
 * Monta a transcrição das mensagens de HOJE no grupo (fuso local),
 * ignorando as respostas do próprio bot. Também conta mídias/stickers.
 */
async function buildTodayTranscript(chat) {
  const all = await chat.fetchMessages({ limit: config.resumoMaxMessages });

  const inicioDoDia = new Date();
  inicioDoDia.setHours(0, 0, 0, 0);

  const nomes = new Map();
  const linhas = [];
  let midiaCount = 0;

  for (const m of all) {
    if (m.timestamp * 1000 < inicioDoDia.getTime()) continue; // só hoje
    if (m.fromMe) continue; // ignora as respostas do bot

    // ⚠️ Em grupo, m.from é o grupo; o remetente real é m.author
    const autor = m.author || m.from;
    let nome;
    if (nomes.has(autor)) {
      nome = nomes.get(autor);
    } else {
      try {
        nome = (await m.getContact()).pushname || 'Alguém';
      } catch {
        nome = 'Alguém';
      }
      nomes.set(autor, nome);
    }

    const texto = (m.body || '').trim().replace(/\s+/g, ' ');
    if (texto) {
      const hora = new Date(m.timestamp * 1000).toTimeString().slice(0, 5);
      linhas.push(`${hora} — ${nome}: ${texto.slice(0, 300)}`);
    } else {
      midiaCount++;
    }
  }

  // Limita o tamanho para não estourar o contexto da IA (mantém as mais recentes)
  let transcript = linhas.join('\n');
  const MAX_CHARS = 6000;
  if (transcript.length > MAX_CHARS) {
    transcript = '[...trecho anterior cortado...]\n' + transcript.slice(transcript.length - MAX_CHARS);
  }

  return { transcript: transcript || null, mediaCount: midiaCount };
}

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
  if (!rateLimiter.check(sender)) {
    await replyWithMention(msg, quotaExceededMessage(userName));
    return;
  }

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

  rateLimiter.consume(sender);
  console.log(`✅ Meta do ${gameLabel} enviada para ${userName} (${rateLimiter.remaining(sender)} restantes hoje)`);
  await sendMetaCards(msg, sender, meta);
}

/**
 * !Diff [jogo] — quem subiu (buff) / desceu (nerf) no último patch.
 * Mesma fonte e cache do !Meta. Consome cota; se a API falhar, a cota NÃO é consumida.
 */
async function handleDiff(msg, userName, game, gameLabel) {
  const sender = senderId(msg);
  if (!rateLimiter.check(sender)) {
    await replyWithMention(msg, quotaExceededMessage(userName));
    return;
  }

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

  rateLimiter.consume(sender);
  console.log(`✅ Diff do ${gameLabel} enviado para ${userName} (${rateLimiter.remaining(sender)} restantes hoje)`);
  await replyWithMention(msg, `@${shortId(sender)}\n${warzone.diffList(meta)}`);
}

/**
 * Handler genérico dos comandos "IA fofa" (!Traduza, !Melhora, !Decisão, !Piada, !Horóscopo, !Receita, !Drink).
 * Mesmo fluxo do !Pesquisa/!Resumo: cota → fila → askAI (systemPrompt próprio) → consome cota SOMENTE no sucesso.
 */
async function handleFunAI(msg, userName, chat, label, question, systemPrompt) {
  const sender = senderId(msg);
  if (!rateLimiter.check(sender)) {
    await replyWithMention(msg, quotaExceededMessage(userName));
    return;
  }

  await msg.reply(`🤖 ${userName}, ${label}...`);
  await chat.sendStateTyping().catch(() => {});

  const result = await enqueue(async () => {
    try {
      const answer = await askAI(question, { systemPrompt });
      if (!answer || !answer.trim()) throw new Error('A IA retornou uma resposta vazia.');
      rateLimiter.consume(sender);
      console.log(`✅ ${label} para ${userName} (${rateLimiter.remaining(sender)} restantes hoje)`);
      return { answer };
    } catch (err) {
      console.error(`❌ Falha (${label}) para ${userName}: ${err.message}`);
      return null;
    }
  });

  if (!result) {
    await replyWithMention(
      msg,
      `😔 Não consegui ${label} agora — a IA local deve estar ocupada. Tente de novo em instantes (sua cota de hoje NÃO foi consumida).`
    );
    return;
  }

  await replyWithMention(msg, `@${shortId(sender)}\n${result.answer.trim()}`);
}

/** Mensagens de hoje apenas deste chat (JSONL filtrado + cache do WhatsApp). */
async function readGroupToday(chat, msg) {
  const cid = chatId(msg);
  const [fileEntries, cache] = await Promise.all([
    historiaFile.readToday(cid).catch(() => []),
    historia.todayMessages(chat, config.historiaMaxMessages).catch(() => ({ msgs: [], mediaMsgs: [], mediaCount: 0 })),
  ]);
  return historia.mergeToday(fileEntries, cache);
}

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

/**
 * !Arma <nome da arma> [jogo] — build recomendada de uma arma (Warzone, MW4 ou BO7 — via MetaRadar).
 * !Arma sem nome → top 5 (mesmo que !Meta).
 * Consome cota só quando responde; arma não encontrada ou API fora → não consome.
 */
async function handleArma(msg, userName, weaponQuery, game, gameLabel) {
  const sender = senderId(msg);
  if (!rateLimiter.check(sender)) {
    await replyWithMention(msg, quotaExceededMessage(userName));
    return;
  }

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
    rateLimiter.consume(sender);
    console.log(`✅ !Arma sem nome → top 5 para ${userName} (${rateLimiter.remaining(sender)} restantes hoje)`);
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

  rateLimiter.consume(sender);
  console.log(`✅ Build de ${weapon.name} enviada para ${userName} (${rateLimiter.remaining(sender)} restantes hoje)`);
  await replyWithMention(msg, `@${shortId(sender)}\n${warzone.formatWeapon(weapon, meta)}`);
}

/**
 * 🎨 !Meme <tema> — meme local em 2 atos:
 * 1. IA local (Ollama) escreve a legenda (PT-BR) + prompt de imagem (EN) em JSON;
 * 2. ComfyUI (Windows) desenha o PNG (~20-60s) e o bot manda imagem + legenda no grupo.
 * Consome cota (IA + compute local). Falhou = cota NÃO consumida.
 */
const MEME_SYSTEM_PROMPT =
  'Você é o artista de memes oficial de um grupo de WhatsApp, ativado pelo comando !Meme. ' +
  'Dado um tema, produza as DUAS partes do meme. Responda SOMENTE com JSON válido (sem markdown, sem cercas de código, sem texto fora do JSON) no formato exato: ' +
  '{"caption":"...","prompt":"..."}\n' +
  '- "caption": UMA frase curta, ácida e venenosa em português do Brasil (máx ~110 caracteres) sobre o tema. Humor seco, sarcástico e adulto de meme real — sem ser boba, sem explicar a piada, sem emojis, sem markdown.\n' +
  '- "prompt": descrição detalhada em INGLÊS (2 a 4 frases) da imagem que representa o tema com cara de meme: sujeito principal claro e expressivo, cenário, luz e estilo artístico (ex.: "vibrant cartoon illustration", "dramatic cinematic photo"). ' +
  'NÃO descreva pessoas reais ou famosas (sem celebridades); se o tema envolver pessoas, use personagens fictícios e genéricos. ' +
  'TERMINE SEMPRE o campo "prompt" com a frase exata: ", no text, no letters, no words, no watermark in the image" (o modelo às vezes desenha texto sozinho).';

/** Variante com FOTO anexada: a legenda da foto é o PEDIDO do meme.
 * Regra de ouro: o modelo pode mudar TUDO (roupa, cenário, props, estilo) —
 * mas o ROSTO da pessoa da foto deve continuar reconhecível (img2img). */
const MEME_SYSTEM_PROMPT_PHOTO =
  'Você é o artista de memes oficial de um grupo de WhatsApp, ativado pelo comando !Meme. ' +
  'O usuário mandou uma FOTO de uma pessoa com o PEDIDO do meme escrito na legenda. ' +
  'O modelo de imagem vai TRANSFORMAR essa foto: pode mudar TUDO (roupa, cenário, objetos, estilo, exageros) EXCETO o ROSTO da pessoa, que deve continuar reconhecível. ' +
  'Responda SOMENTE com JSON válido (sem markdown, sem cercas de código, sem texto fora do JSON) no formato exato: ' +
  '{"caption":"...","prompt":"..."}\n' +
  '- "caption": UMA frase curta, ácida e venenosa em português do Brasil (máx ~110 caracteres) sobre o pedido. Humor seco, sarcástico e adulto de meme real — sem ser boba, sem explicar a piada, sem emojis, sem markdown.\n' +
  '- "prompt": 1 a 3 frases em INGLÊS descrevendo a CENA do pedido (o que a pessoa está fazendo, vestindo, cenário, objetos, estilo de arte — ex.: "vibrant cartoon, exaggerated expression, dramatic lighting"). ' +
  'NÃO descreva os traços do rosto (pele, olhos, cabelo, barba) nem a identidade da pessoa: o rosto e a identidade vêm da FOTO DE REFERÊNCIA, não do texto. Mantenha a pessoa no centro da imagem.\n' +
  'TERMINE SEMPRE o campo "prompt" com a frase exata: ", no text, no letters, no words, no watermark in the image" (o modelo às vezes desenha texto sozinho).';

/** Extrai {caption, prompt} da resposta da IA — tolera cercas de código e texto extra. */
function parseMemeAI(raw, fallbackTema) {
  let text = String(raw || '').trim();
  // remove apenas os marcadores de cerca de código (``` / ```json), mantendo o conteúdo
  text = text.replace(/```[a-zA-Z]*/g, '').trim();
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first !== -1 && last > first) {
    try {
      const obj = JSON.parse(text.slice(first, last + 1));
      const caption = String(obj.caption || obj.legenda || '').trim();
      const prompt = String(obj.prompt || obj.image_prompt || obj.imagem || '').trim();
      if (caption && prompt) return { caption, prompt };
    } catch {
      /* JSON malformado → tenta extração lenient abaixo */
    }
  }
  // Extração lenient (lida o 1º valor de cada campo, mesmo com aspas mal escapadas)
  const capMatch = /"caption"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(text);
  const prMatch = /"prompt"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(text);
  if (capMatch && prMatch) {
    const unescape = (s) => s.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    const caption = unescape(capMatch[1]).trim();
    const prompt = unescape(prMatch[1]).trim();
    if (caption && prompt) return { caption, prompt };
  }
  // Fallback: evita jogar JSON quebrado ou texto gigante na imagem
  const firstLine = text
    .split('\n')
    .map((s) => s.trim())
    .find((s) => s && !s.startsWith('{') && !s.startsWith('"'));
  const caption =
    firstLine && firstLine.length <= 120
      ? firstLine
      : 'Mais um dia normal nessa bagunça';
  const prompt = `funny cartoon meme illustration about ${fallbackTema}, exaggerated comedic expression, vibrant colors, single clear subject, no text, no letters, no words, no watermark in the image`;
  return { caption, prompt };
}

async function handleMeme(msg, userName, chat, tema, sender, photoPath = null) {
  // Limite de usos/dia por PESSOA (mesma cota do resto do bot)
  if (!rateLimiter.check(sender)) {
    await replyWithMention(msg, quotaExceededMessage(userName));
    return;
  }

  await msg.reply(
    photoPath
      ? `🎨 ${userName}, recebi a foto e o pedido... o pintor tá transformando (dã... uns 2-3 min, a mágica tem um preço)`
      : `🎨 ${userName}, a IA tá rascunhando a piada e o pintor tá esquentando a tela... (dã... uns 2-3 min, a mágica tem um preço)`
  );
  await chat.sendStateTyping().catch(() => {});

  // Em fila: a IA local atende 1 por vez; a geração de imagem também é pesada
  const result = await enqueue(async () => {
    try {
      const sysPrompt = photoPath ? MEME_SYSTEM_PROMPT_PHOTO : MEME_SYSTEM_PROMPT;
      const raw = await askAI(`Tema solicitado no grupo: "${tema}"`, { systemPrompt: sysPrompt });
      const { caption, prompt } = parseMemeAI(raw, tema);
      const imagePath = path.join(
        config.comfyui.outputDir,
        `meme-${Date.now()}-${Math.floor(Math.random() * 1e6)}.png`
      );
      await meme.generateMemeImage({ prompt, outputPath: imagePath, imagePath: photoPath });
      // queima a legenda NA imagem (estilo meme). Se falhar, segue sem texto
      try {
        await memeCaption.burnCaption(imagePath, caption);
      } catch (e) {
        console.log(`⚠️  !Meme: falha ao queimar a legenda na imagem (${e.message}) — envio sem texto`);
      }
      rateLimiter.consume(sender);
      console.log(`✅ Meme do "${tema}"${photoPath ? ' (baseado na foto)' : ''} pronto para ${userName} (${rateLimiter.remaining(sender)} restantes hoje)`);
      return { caption, imagePath };
    } catch (err) {
      console.error(`❌ Falha no !Meme para ${userName}: ${err.message}`);
      return null;
    }
  });

  if (!result) {
    await replyWithMention(
      msg,
      `🖼️ ${userName}, o pintor local derrubou as tintas... não consegui gerar o meme agora (a IA pode estar ocupada ou o ComfyUI deu ruim). Tente de novo em instantes — sua cota NÃO foi consumida.`
    );
    return;
  }

  // Envia SOMENTE a imagem (a legenda já está queimada nela)
  try {
    // v1.34.8: não existe chat.sendImage — mídia vai via sendMessage + MessageMedia
    const media = MessageMedia.fromFilePath(result.imagePath);
    await chat.sendMessage(media);
  } catch (err) {
    console.error(`❌ Falha ao enviar a imagem do meme: ${err.message}`);
    await replyWithMention(
      msg,
      `😅 ${userName}, o meme saiu do forno mas o WhatsApp recusou a entrega... tenta de novo em instantes!`
    );
  }
}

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
        ['meme', `• *${config.memeCommand}* <tema> — Cria meme (aceita foto)`],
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
    const members = Array.isArray(g.participants) ? g.participants.length : '?';
    lines.push(`${i + 1}. ${g.name} — ${g.id._serialized} (${members} membros)`);
  }

  console.log(`📋 Lista de grupos enviada a ${userName} (${groups.length} grupos)`);
  await msg.reply(
    `Olá, ${userName}! 📋\n` +
      `Grupos em que o bot está (${groups.length}):\n\n` +
      lines.join('\n') +
      `\n\n🔒 Para restringir o bot a grupos específicos, edite o .env:\n` +
      `ALLOWED_GROUPS=id1,id2\n` +
      `(Deixe vazio para responder em todos os grupos)`
  );
}

/** Normaliza nome para comparação (minúsculas, sem acento). */
function normName(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

/**
 * !Zoa @pessoa — zoeira individual do dia (IA local, consome cota).
 * - Alvo: menção do WhatsApp (msg.mentionedIds) ou nome digitado (sem acento ok)
 * - Fonte: log diário em arquivo (data/historia/AAAA-MM-DD.jsonl)
 * - Pessoa que NÃO falou hoje → zoeira de silêncio (sem IA/cota)
 */
async function handleZoa(msg, userName, chat, alvo) {
  const mentionJid = getMentionedIds(msg)[0] || null;

  const { msgs: entries } = await readGroupToday(chat, msg);
  const alvoNorm = normName(alvo);
  const dele = entries.filter((e) => {
    if (!e.texto) return false;
    if (mentionJid) return stripDevice(e.autor) === mentionJid;
    const nomeNorm = normName(e.nome);
    return alvoNorm.length >= 3 ? nomeNorm.includes(alvoNorm) : false;
  });

  const sender = senderId(msg);

  // Silêncio total = zoeira pronta, sem gastar IA
  if (!dele.length) {
    await replyWithMention(
      msg,
      `Nem aqui essa criatura entrega alguma coisa. Ou tá fingindo que trabalha, ou tá com medo de abrir a boca e piorar a própria reputação.`
    );
    return;
  }

  // Transcrição enxuta (máx. 60 mensagens, 200 chars cada, teto de ~6000 chars)
  const linhas = [];
  let total = 0;
  for (const e of dele.slice(-60)) {
    const l = `${e.texto}`.slice(0, 200);
    if (total + l.length > 6000) break;
    linhas.push(`- ${l}`);
    total += l.length;
  }
  const nomeAlvo = dele[dele.length - 1].nome || alvo;
  const question =
    `Pessoa: ${nomeAlvo}\nTotal de mensagens hoje: ${dele.length}\n\nMensagens dela:\n${linhas.join('\n')}`;
  const systemPrompt =
    'Você é um comediante de ROAST ácido e sem filtro de um grupo de WhatsApp adulto. ' +
    'Com base APENAS nas mensagens da pessoa acima, faça um esculacho cirúrgico do dia dela (4 a 6 linhas): ' +
    'cite literalmente uma ou duas pérolas entre aspas, exponha contradições, carência, preguiça, falta de noção ou drama bobo, ' +
    'e feche com um veredito seco e venenoso. ' +
    'PROIBIDO: ser fofinho, suavizar a piada, "zoação com carinho", elogiar, usar emojis demais ou rir ("kkk"). ' +
    'Limite: nada de discriminação nem ataques sobre saúde, deficiência, aparência física sensível, família, raça, religião ou orientação sexual. ' +
    'Português do Brasil. Retorne APENAS o roast.';

  if (!rateLimiter.check(sender)) {
    await replyWithMention(msg, quotaExceededMessage(userName));
    return;
  }

  await msg.reply(`🔥 ${userName}, investigando o dia de ${nomeAlvo}...`);
  await chat.sendStateTyping().catch(() => {});

  const result = await enqueue(async () => {
    try {
      const answer = await askAI(question, { systemPrompt });
      if (!answer || !answer.trim()) throw new Error('A IA retornou uma resposta vazia.');
      rateLimiter.consume(sender);
      console.log(`✅ Zoeira de ${nomeAlvo} para ${userName} (${rateLimiter.remaining(sender)} restantes hoje)`);
      return answer.trim();
    } catch (err) {
      console.error(`❌ Falha na zoeira para ${userName}: ${err.message}`);
      return null;
    }
  });

  if (!result) {
    await replyWithMention(
      msg,
      `😔 A IA local não conseguiu zoar agora (deve estar ocupada). Tente de novo em instantes — sua cota NÃO foi consumida.`
    );
    return;
  }

  await replyWithMention(msg, `@${shortId(sender)}\n\n🔥 ${result}`);
}

/**
 * !Duelo @a @b — IA julga quem venceu a discussão (IA local, consome cota).
 * - Lutadores: duas menções do WhatsApp (msg.mentionedIds)
 * - Fonte: log diário em arquivo (data/historia/AAAA-MM-DD.jsonl)
 * - Os dois em silêncio → veredito pronto (sem IA/cota)
 */
async function handleDuelo(msg, userName, chat, text, jid1, jid2) {
  const sender = senderId(msg);

  const { msgs: entries } = await readGroupToday(chat, msg);
  const l1 = entries.filter((e) => e.texto && stripDevice(e.autor) === jid1);
  const l2 = entries.filter((e) => e.texto && stripDevice(e.autor) === jid2);

  // Nomes: do log de hoje → do texto do comando (!duelo @A @B) → "Lutador N"
  const tokens = (text || '')
    .split(/\s+/)
    .slice(1)
    .map((t) => t.replace(/^@/, '').trim())
    .filter(Boolean);
  const nomePara = (lista, fallback, padrao) => {
    if (lista.length && lista[lista.length - 1].nome) return lista[lista.length - 1].nome;
    const t = (fallback || '').trim();
    return t.length >= 2 ? t : padrao;
  };
  const nome1 = nomePara(l1, tokens[0], 'Lutador 1');
  const nome2 = nomePara(l2, tokens[1], 'Lutador 2');

  // Silêncio dos dois lados = veredito pronto, sem gastar IA
  if (!l1.length && !l2.length) {
    await replyWithMention(
      msg,
      `⚖️ *DUELO:* ${nome1} vs ${nome2}\n\n` +
        `Nenhum dos dois falou uma única palavra hoje. Perderam até pra própria irrelevância.\n` +
        `Veredito: empate técnico por covardia.`
    );
    return;
  }

  // Transcrições enxutas (máx. 60 msgs cada, 200 chars por msg, ~3000 chars por lutador)
  const transcricao = (lista, nome) => {
    if (!lista.length) return `@${nome} não falou NADA hoje (covardia total)`;
    const linhas = [];
    let total = 0;
    for (const e of lista.slice(-60)) {
      const l = `${e.texto}`.slice(0, 200);
      if (total + l.length > 3000) break;
      linhas.push(`- ${l}`);
      total += l.length;
    }
    return `@${nome} (${lista.length} mensagens hoje):\n${linhas.join('\n')}`;
  };
  const question =
    `Duelo do dia no grupo.\n\n${transcricao(l1, nome1)}\n\n${transcricao(l2, nome2)}`;
  const systemPrompt =
    'Você é o juiz cínico e venenoso dos duelos de um grupo de WhatsApp adulto. ' +
    'Com base APENAS nas mensagens dos dois acima, decida quem VENCEU (e se ambos falaram besteira, diga claramente que o nível foi lamentável — mas ainda escolha um). ' +
    'Se um não falou nada, use isso sem dó. ' +
    'Veredito em português do Brasil: 4 a 8 linhas, estilo tribunal ácido — cite "provas" literais entre aspas e esculache especialmente o perdedor com ironia seca e humor afiado. ' +
    'PROIBIDO: "com carinho", aliviar pro perdedor, moral da história, emojis fofos. ' +
    'Limite: nada de discriminação nem ataques sobre saúde, deficiência, aparência física sensível, família, raça, religião ou orientação sexual. ' +
    'Comece com "⚖️ *VEREDITO*" e termine com "VENCEDOR: <nome>". Retorne APENAS o texto do veredito.';

  if (!rateLimiter.check(sender)) {
    await replyWithMention(msg, quotaExceededMessage(userName));
    return;
  }

  await msg.reply(`⚖️ ${userName}, o tribunal está se reunindo para julgar ${nome1} vs ${nome2}...`);
  await chat.sendStateTyping().catch(() => {});

  const result = await enqueue(async () => {
    try {
      const answer = await askAI(question, { systemPrompt });
      if (!answer || !answer.trim()) throw new Error('A IA retornou uma resposta vazia.');
      rateLimiter.consume(sender);
      console.log(`⚖️ Duelo ${nome1} x ${nome2} julgado para ${userName} (${rateLimiter.remaining(sender)} restantes hoje)`);
      return answer.trim();
    } catch (err) {
      console.error(`❌ Falha no duelo para ${userName}: ${err.message}`);
      return null;
    }
  });

  if (!result) {
    await replyWithMention(
      msg,
      `😔 O tribunal saiu pro lanche e não voltou (IA ocupada). Tente de novo em instantes — sua cota NÃO foi consumida.`
    );
    return;
  }

  await chat.sendMessage(`${result}`, { mentions: [jid1, jid2] });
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
  await chat.sendMessage(corpo);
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
  // ===== Votação: !vote sim / !vote não (contada MESMO com "!", antes da checagem genérica) =====
  if (game.type === 'votacao') {
    const m = /^!(vote|voto)(\s+(\S+))?/i.exec(text.trim());
    if (m) {
      if (Date.now() > game.expiresAt) {
        await finalizeVotacao(chat, game);
        return 'end';
      }
      const raw = normName(m[3] || '');
      const value = raw === 'sim' ? 'sim' : raw === 'nao' ? 'nao' : null;
      if (!value) {
        await chat.sendMessage(`🗳️ ${userName}, ou é !vote sim ou !vote não. Não é tão difícil.`);
        return 'keep';
      }
      game.votos[senderId(msg)] = value;
      const { sim, nao } = tallyVotes(game.votos);
      await chat.sendMessage(
        `✅ ${userName} votou: ${value === 'sim' ? 'SIM 👍' : 'NÃO 👎'}\nPlacar até agora: SIM ${sim} x NÃO ${nao}`
      );
      return 'keep';
    }
    if (Date.now() > game.expiresAt) {
      // rede de segurança caso o timer de apuração não tenha disparado
      await finalizeVotacao(chat, game);
      return 'end';
    }
    return false; // qualquer outra mensagem → roteamento normal (jogo continua no fundo)
  }

  if (text.startsWith('!')) return false; // comandos continuam funcionando durante o jogo
  if (senderId(msg) === game.host) return false;

  if (game.type === 'seg10') {
    if (Date.now() > game.expiresAt) {
      await chat.sendMessage(
        `⏰ Tempo esgotado. Um bando de covarde olhando a tela em silêncio.`
      );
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
      await chat.sendMessage(
        `👑 ${userName} acertou: *${game.resposta}*.\nPelo menos um neurônio ainda funciona aqui.`
      );
      return 'end';
    }
    if (Date.now() > game.expiresAt) {
      await chat.sendMessage(
        `⏰ Tempo esgotado. A resposta era *${game.resposta}*.\nO nível desse grupo continua decepcionando.`
      );
      return 'end';
    }
    return 'keep'; // errada → silêncio, jogo continua (agora continua de verdade)
  }

  return 'end';
}

/** Mensagem quando a cota diária acaba (seca e debochada). */
function quotaExceededMessage(userName) {
  const base =
    `🚫 ${userName}, torrou suas ${config.rateLimit.maxPerDay} consultas do dia.\n` +
    `Vai fazer alguma coisa útil até meia-noite.`;
  if (config.pixKey) {
    return `${base}\n\nQuer mais? Faz o PIX: ${config.pixKey}`;
  }
  return base;
}

async function replyWithMention(msg, body) {
  try {
    await msg.reply(body, undefined, { mentions: [senderId(msg)] });
  } catch {
    await msg.reply(body.replace(/^@\S+\s*/, ''));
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

/** true se o próprio dono (fromMe) chamou !Grupos — liberado mesmo fora de ALLOWED_GROUPS / DMs. */
function isOwnListGroups(msg) {
  if (!msg.fromMe || !msg.body) return false;
  const lower = msg.body.trim().toLowerCase();
  return lower === config.listGroupsCommand || lower.startsWith(config.listGroupsCommand + ' ');
}

/**
 * true se o remetente é admin (dono do bot).
 * Admin = o PRÓPRIO NÚMERO do bot (fromMe ou client.info.wid)
 *        + qualquer JID listado em ADMIN_IDS no .env.
 */
function isAdmin(msg) {
  if (msg.fromMe) return true;
  const sender = senderId(msg);
  if (!sender) return false;
  if (config.adminIds.includes(sender)) return true;
  const ownId = msg.client?.info?.wid?._serialized;
  return !!ownId && ownId === sender;
}

module.exports = { createBot };
