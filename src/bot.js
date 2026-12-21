const path = require('path');
const fs = require('fs');
const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const config = require('./config');
const jogos = require('./games/jogos');
const historiaFile = require('./core/historiaFile');
const meme = require('./media/meme');
const musica = require('./media/musica');
const video = require('./media/video');
const ai = require('./services/ai');
const comfy = require('./services/comfyuiClient');
const aiServices = require('./core/aiServices');
const { createWaGuard } = require('./core/waGuard');
const { handleGameInput } = require('./commands/games');
const { historyBackfilled } = require('./core/history');
const { pruneWebVersionCache } = require('./core/housekeeping');
const { removeTempFiles } = require('./core/media');
const { releaseQuota } = require('./core/quota');
const { isGroupId } = require('./core/ids');
const { chatId, isOwnListGroups, neutralizeOutgoingCommands, resolveAdminIds, senderId, setWa, stripDevice } = require('./core/whatsapp');
const { dispatch } = require('./commands');
const { assertConfig } = require('./core/configCheck');
const botStatus = require('./core/botStatus');
const health = require('./core/health');
const gallery = require('./core/gallery');
const prompts = require('./core/prompts');
const settings = require('./core/settings');
const { startPainel } = require('./painel/server');
const telegram = require('./telegram');

function createBot() {
  assertConfig(); // avisa no terminal o que está errado no .env (e encerra se não dá para rodar)
  const fromPanel = settings.overriddenKeys();
  if (fromPanel.length) {
    console.log(`ℹ️  Valendo o que foi salvo no painel (data/painel.json), por cima do .env: ${fromPanel.join(', ')}`);
  }
  const promptsFromPanel = prompts.overriddenKeys().map((key) => prompts.info(key).label);
  if (promptsFromPanel.length) {
    console.log(`ℹ️  Prompts alterados no painel (data/painel-prompts.json): ${promptsFromPanel.join(', ')}`);
  }
  const puppeteerOpts = {
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      // a aba roda "em segundo plano": não deixa o Chrome desacelerar timers/renderização
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      // cache HTTP do Chrome limitado a 64 MB (crescia sem limite dentro de .wwebjs_auth)
      '--disk-cache-size=67108864',
    ],
  };
  // Padrão: Chrome for Testing do Puppeteer (versão casada com a biblioteca).
  // O Chrome do sistema se atualiza sozinho e fica à frente do que o Puppeteer suporta.
  if (config.chromePath) {
    if (!fs.existsSync(config.chromePath)) {
      console.error(`❌ CHROME_PATH não encontrado: ${config.chromePath}`);
      process.exit(1);
    }
    puppeteerOpts.executablePath = config.chromePath;
    console.log(`ℹ️  Usando o Chrome de CHROME_PATH: ${config.chromePath}`);
  }

  // A sessão do WhatsApp (.wwebjs_auth) vale como login: só o seu usuário do Mac lê. Idem o .env.
  const authDir = path.join(__dirname, '..', '.wwebjs_auth');
  try {
    fs.mkdirSync(authDir, { recursive: true, mode: 0o700 });
    fs.chmodSync(authDir, 0o700);
    const envFile = path.join(__dirname, '..', '.env');
    if (fs.existsSync(envFile)) fs.chmodSync(envFile, 0o600);
  } catch (e) {
    console.warn(`⚠️  Não consegui restringir as permissões da sessão/.env (${e.message})`);
  }

  const client = new Client({
    authStrategy: new LocalAuth({ dataPath: authDir }),
    puppeteer: puppeteerOpts,
  });
  const wa = setWa(createWaGuard(client, { keepRunning: telegram.enabled }));
  neutralizeOutgoingCommands(client);
  startPainel(client, wa); // http://localhost:3210 (PAINEL_PORT): status, fila, histórico, logs e configuração
  // 🔔 avisa (WhatsApp, Telegram, Mac e painel) quando a IA, o ComfyUI ou um dos apps caem e quando voltam
  health.start({
    send: (jid, text) => wa.run('mandar o aviso', () => client.sendMessage(jid, text)),
    own: () => (client.info && client.info.wid ? client.info.wid._serialized : null),
    sendTelegram: telegram.enabled() ? (id, text) => telegram.client.sendMessage(id, text) : null,
  });

  client.on('qr', (qr) => {
    // escreve direto no terminal: o horário que o index.js põe nos logs desalinharia o QR
    botStatus.setWhatsapp('aguardando QR', 'escaneie o QR code no terminal do bot ou no painel');
    botStatus.setQr(qr);
    qrcode.generate(qr, { small: true }, (code) => process.stdout.write(`${code}\n`));
    console.log('\n📱 Escaneie o QR code acima com o WhatsApp do seu número\n   (WhatsApp > Aparelhos conectados > Conectar aparelho)\n');
  });

  // ===== Ouvindo =====
  // O Client (whatsapp-web.js) entrega TODAS as mensagens num evento global —
  // nessa versão do pacote, Chat não é EventEmitter (chat.on não existe).
  // Então a gente descarta CEGO, logo na chegada, quem não está na allow-list:
  // sem log, sem processamento, sem chamar getChat(). O Telegram passa pelo mesmo filtro.
  function shouldListen(msg) {
    if (isOwnListGroups(msg)) return true;
    const cid = chatId(msg);
    if (isGroupId(cid)) {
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
    // 🧹 cópias do WhatsApp Web: uma por versão nova (~1,5 MB, várias por semana); fica com as 3 últimas
    // 🖼️ galeria do painel: tira o que passou de GALERIA_DIAS
    const galeriaLimpa = gallery.prune();
    if (galeriaLimpa) console.log(`🧹 ${galeriaLimpa} item(ns) antigo(s) removido(s) da galeria`);
    const versoesLimpas = pruneWebVersionCache(3);
    if (versoesLimpas) console.log(`🧹 ${versoesLimpas} versão(ões) antiga(s) do WhatsApp Web removida(s) do cache`);

    // 🧹 rede de segurança: cada pedido já apaga os arquivos dele ao terminar; aqui some
    // o que sobrou de um pedido interrompido (bot caiu no meio) — mais de 2h
    const SOBRA_MS = 2 * 60 * 60 * 1000;
    try {
      const memesLimpos = meme.cleanOldMemes(SOBRA_MS);
      if (memesLimpos) console.log(`🧹 ${memesLimpos} meme(s) antigo(s) removido(s)`);
    } catch (err) {
      console.warn(`⚠️  Falha ao limpar memes antigos: ${err.message}`);
    }
    try {
      const musicasLimpas = musica.cleanOldMusicas(SOBRA_MS);
      if (musicasLimpas) console.log(`🧹 ${musicasLimpas} música(s) antiga(s) removida(s)`);
    } catch (err) {
      console.warn(`⚠️  Falha ao limpar músicas antigas: ${err.message}`);
    }
    try {
      const videosLimpos = video.cleanOldVideos(SOBRA_MS);
      if (videosLimpos) console.log(`🧹 ${videosLimpos} vídeo(s) antigo(s) removido(s)`);
    } catch (err) {
      console.warn(`⚠️  Falha ao limpar vídeos antigos: ${err.message}`);
    }
  }

  let cleanupTimer = null;
  /** Limpa agora e de hora em hora. */
  function startDailyCleanups() {
    runDailyCleanups();
    if (cleanupTimer) return;
    cleanupTimer = setInterval(runDailyCleanups, 60 * 60 * 1000);
    if (cleanupTimer.unref) cleanupTimer.unref();
  }

  let serversReported = false;

  /** Mostra no terminal se o servidor de IA (llama-swap e ComfyUI) está no ar. Só na 1ª conexão. */
  async function reportAiServers() {
    if (serversReported) return;
    serversReported = true;
    const cloud = aiServices.status(config.ai.cloudModel);
    if (cloud) console.log(cloud.ready ? `☁️  IA de texto na internet: ${cloud.model} (${cloud.name}), ${cloud.search.ready ? 'com busca na internet' : `sem busca na internet: ${cloud.search.why}`}. A IA local é a reserva.` : `⚠️  IA de texto na internet (${cloud.model}): ${cloud.why}. A IA local responde.`);
    for (const [kind, { label }] of Object.entries(aiServices.MEDIA_KINDS)) {
      const media = aiServices.mediaStatus(kind);
      const target = aiServices.parse(aiServices.mediaRef(kind));
      if (target) aiServices.mediaModels(kind, target.service); // já fica sabendo se o modelo edita foto
      if (media) console.log(media.ready ? `☁️  ${label} na internet: ${media.model} (${media.name}). O ComfyUI é a reserva.` : `⚠️  ${label} na internet (${media.model}): ${media.why}. O ComfyUI faz no lugar.`);
    }
    const text = await ai.checkServer();
    if (!text.ok) console.warn(`⚠️  IA de texto (${config.ai.baseUrl}): ${text.error}`);
    else if (!text.models.includes(config.ai.model)) {
      console.warn(`⚠️  IA de texto: o modelo "${config.ai.model}" (AI_MODEL) não existe no servidor. Há: ${text.models.join(', ')}`);
    } else console.log(`🔌 IA de texto no ar: ${config.ai.baseUrl} (modelo "${config.ai.model}")`);
    if (await comfy.isAvailable()) console.log(`🖥️  ComfyUI no ar: ${comfy.baseUrl()}`);
    else console.warn('⚠️  ComfyUI fora do ar por enquanto: !Meme, !Figurinha, !Video e !Musica avisam o grupo até ele voltar.');
  }

  // (os ganchos da aba — frame desconectado, aba travada, Chrome caiu — ficam no waGuard)
  client.on('ready', () => {
    console.log('✅ WhatsApp conectado e pronto!');
    botStatus.setWhatsapp('conectado');
    botStatus.setQr(null);
    botStatus.setAccount(client.info);
    resolveAdminIds(client).catch(() => {});
    historyBackfilled.clear(); // reconectou: o arquivo do dia pode ter perdido mensagens do intervalo
    startDailyCleanups();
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
    if (!config.ai.model) {
      console.log('⚠️  AI_MODEL ainda não definido no .env — defina antes de testar o !Pesquisa');
    }
    reportAiServers().catch(() => {});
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

  /** source: o client do app em que o aviso chegou (o do WhatsApp ou o do Telegram). */
  async function handleGroupNotice(source, notification, action) {
    try {
      if (!config.welcomeGoodbye) return;
      const gid = notification && notification.chatId;
      if (!isGroupId(gid)) return;
      if (config.groups.length && !config.groups.includes(gid)) return;

      const pJids = (notification.recipientIds || [])
        .map((p) => stripDevice(typeof p === 'string' ? p : p && p._serialized))
        .filter(Boolean);
      if (!pJids.length) return;

      // o bot entrando/saindo do grupo = nada a comemorar
      const botId = stripDevice(source.info && source.info.wid && source.info.wid._serialized);
      if (botId && pJids.includes(botId)) return;

      const nomes = [];
      for (const jid of pJids.slice(0, 3)) {
        let n = null;
        try {
          const c = await source.getContactById(jid);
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

  client.on('group_join', (notification) => handleGroupNotice(client, notification, 'add'));
  client.on('group_leave', (notification) => handleGroupNotice(client, notification, 'remove'));

  /** Toda mensagem que chega, do WhatsApp ou do Telegram. */
  function receiveMessage(msg) {
    // Em mensagens do próprio número conectado (fromMe), só processa comandos
    // iniciados por "!" (evita loop com as respostas do bot e não dispara
    // jogos/dicas com mensagens normais suas).
    if (msg.fromMe && !(msg.body && msg.body.trim().startsWith('!'))) return;
    if (!shouldListen(msg)) return; // fora da allow-list: nem log, nem processamento

    // 📝 grava no arquivo do dia (base do !Top10 e !QuemDisse) — best-effort
    // Ignora fromMe para não poluir o histórico com as respostas do próprio bot.
    // Mensagem atrasada (Telegram, com o bot desligado) só entra se ainda for de hoje.
    const today = !msg.stale || historiaFile.localDateKey(new Date(msg.timestamp * 1000)) === historiaFile.localDateKey();
    if (!msg.fromMe && today && isGroupId(chatId(msg))) {
      historiaFile.logGroupMessage(msg).catch((err) => {
        console.error('⚠️ Falha ao logar mensagem no arquivo do dia:', err.message);
      });
    }
    if (msg.stale) return; // pedido de quando o bot estava desligado: não responde fora de hora
    if (config.verbose) {
      console.log(
        `📩 msg recebida${msg.fromMe ? ' (próprio número)' : ''}: chat=${chatId(msg)} body=${JSON.stringify(msg.body).slice(0, 120)}`
      );
    }
    handleMessage(msg)
      .catch((err) => {
        console.error('Erro ao processar mensagem:', (err && err.stack) || err);
      })
      .finally(() => {
        releaseQuota(msg);
        removeTempFiles(msg); // foto recebida e mídia gerada não ficam guardadas no Mac
      });
  }

  client.on('message_create', receiveMessage);

  // 📨 Telegram, se houver TELEGRAM_BOT_TOKEN: as mensagens passam pelo mesmo caminho das do WhatsApp
  telegram.startTelegram({ accepts: shouldListen, onMessage: receiveMessage, onGroupNotice: handleGroupNotice }, () => {
    startDailyCleanups();
    reportAiServers().catch(() => {});
  });

  client.on('disconnected', (reason) => {
    console.error('❌ Bot desconectado:', reason);
    botStatus.setWhatsapp('desconectado', String(reason));
    if (reason === 'LOGOUT') {
      // sessão morta: apaga e encerra — no próximo npm start aparece o QR (senão: LOGOUT em ciclo)
      wa.wipeSessionAndExit();
      return;
    }
    // CONFLICT, UNPAIRED, queda de conexão...: reabre o Chrome com a sessão salva em vez de
    // encerrar (o waGuard tenta 3 vezes; se a sessão morreu de vez, aparece o QR no terminal)
    wa.restart(`desconectado (${reason})`).catch((err) =>
      console.error('❌ Falha ao reconectar depois da desconexão:', err.message)
    );
  });

  client.initialize().catch((err) => {
    console.error('❌ Falha ao abrir o WhatsApp Web:', err.message);
    wa.restart('falha ao iniciar').catch(() => {});
  });
  return client;
}

// Primeiro caractere de todos os comandos configurados (por padrão só "!")
const COMMAND_FIRST_CHARS = new Set(
  ['!', ...Object.entries(config)
    .filter(([k, v]) => /Command$/.test(k) && typeof v === 'string' && v)
    .map(([, v]) => v[0])]
);

async function handleMessage(msg) {
  if (!msg.body) {
    if (config.verbose) console.log('📩 ignorada: mensagem sem texto');
    return;
  }
  const text = msg.body.trim();
  const lower = text.toLowerCase();

  // Conversa comum (não é comando nem resposta de jogo): sai já, sem consultar o WhatsApp.
  // O getChat() de grupo busca os metadados no servidor — antes rodava em TODA mensagem dos grupos.
  if (!COMMAND_FIRST_CHARS.has(text[0]) && !jogos.getGame(chatId(msg))) return;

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

  // Nome de exibição: vem junto com a mensagem (notifyName); só consulta o contato se faltar
  let userName =
    (msg.fromMe ? msg.client?.info?.pushname : msg._data?.notifyName || historiaFile.cachedName(senderId(msg))) || '';
  if (!userName) {
    try {
      const contact = msg.fromMe
        ? await msg.client.getContactById(senderId(msg))
        : await msg.getContact();
      userName = contact.pushname || (msg.fromMe && msg.client?.info?.pushname) || 'você';
    } catch {
      userName = (msg.fromMe && msg.client?.info?.pushname) || 'você';
    }
  }
  const chatName = chat.name || 'conversa direta';

  // ===== Entrada de jogo (!10seg / !Quiz / !Votação / !Impostor) — ANTES do roteamento de comandos =====
  // Dentro da janela, mensagens comuns do chat valem como resposta; comandos (!...) seguem normais.
  // Vale também na conversa direta (com ALLOW_DIRECT): antes o jogo começava e ninguém conseguia responder.
  // handleGameInput retorna: 'end' (consumiu e o jogo acabou) | 'keep' (consumiu, jogo continua)
  // | false (não era resposta do jogo → devolve o jogo e segue o roteamento normal).
  const game = jogos.getGame(chat.id._serialized);
  if (game) {
    const result = await handleGameInput(game, { msg, text, userName, chat });
    if (result === 'end' || result === 'keep') return; // a mensagem era do jogo
    // false: não era resposta do jogo (comando ou do próprio host) → segue o roteamento
  }

  return dispatch({ msg, text, lower, chat, isGroup, userName, chatName });
}

module.exports = { createBot };
