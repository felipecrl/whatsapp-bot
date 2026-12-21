require('dotenv').config();
const path = require('path');
// Grupos, comandos por grupo, admins, cota, conversas diretas, boas-vindas, os modelos, o nome dos
// comandos, o tempo dos jogos, os avisos e a galeria: o painel muda com o bot rodando (o valor do
// painel, em data/painel.json, vale por cima do .env)
const settings = require('./core/settings');
// Prompts da IA: o painel também edita (data/painel-prompts.json, por cima do padrão)
const prompts = require('./core/prompts');

prompts.define('pesquisa', {
  label: '!Pesquisa',
  group: 'Pesquisa e resumo',
  help: 'Responde a pergunta de quem chamou. Um modelo da internet busca antes de responder. Com serviços ligados na aba Conectores (busca na internet, tempo, voos...), a IA recebe os resultados junto da pergunta. Sem nada disso, consulta a memória três vezes e só afirma os fatos em que as três concordam.',
  env: 'SYSTEM_PROMPT',
  sample: 'Por que o céu é azul?',
  persona: true,
  text: [
    'Responda à pergunta que a pessoa mandou.',
    '- Primeiro a resposta, CORRETA, direta e útil. O deboche é tempero: nunca toma o lugar da informação.',
    '- Depois, UMA alfinetada seca sobre a pergunta ou sobre quem perguntou. Ela é só zoeira: nenhum fato, data ou notícia nela.',
    '- Confira nomes, datas e números antes de escrever. O que não for certo fica de fora: melhor uma resposta curta do que uma com erro.',
    '- Se a pergunta parte de algo falso, corrija. Se você não conhece o nome, a obra ou o fato, diga isso numa frase e pare: não suponha o que seria, não sugira nome parecido e não prometa procurar.',
    '- No máximo 150 palavras.',
  ].join('\n'),
});

prompts.define('resumo', {
  label: '!Resumo',
  group: 'Pesquisa e resumo',
  help: 'Recebe a conversa de hoje do grupo, uma linha por mensagem (hora — autor: texto).',
  env: 'SYSTEM_PROMPT_RESUMO',
  sample:
    'Resuma a conversa de HOJE no grupo, conforme o seu estilo.\n\n' +
    'CONVERSA (hora — autor: texto):\n' +
    '09:12 — Ana: bom dia, alguém vai no churrasco sábado?\n' +
    '09:15 — Bruno: vou, mas só se tiver picanha\n' +
    '09:16 — Carla: Bruno, você disse isso semana passada e trouxe só gelo\n' +
    '09:20 — Bruno: o gelo era importante\n' +
    '10:02 — Ana: e a vaquinha? só eu paguei até agora\n' +
    '10:30 — Dani: tô sem pix hoje, amanhã eu mando\n' +
    '11:45 — Carla: amanhã é sábado, Dani',
  persona: true,
  text: [
    'Resuma a conversa de hoje do grupo. Cada linha vem como "hora — autor: texto".',
    '- Conte só o que foi dito, e confira quem disse o quê antes de escrever.',
    '- Esculache as contradições, os dramas bobos e as mensagens vergonhosas de quem apareceu, sem passar pano.',
    '- Junte as mensagens do mesmo assunto num tópico só e deixe de fora o que não rende.',
    'FORMATO (no máximo 200 palavras):',
    '📋 *RESUMO DO DIA*',
    '',
    '*O que rolou:*',
    '(3 a 6 tópicos de uma frase, cada um começando com "• ")',
    '',
    '*Veredito da vergonha:* (UMA pessoa, a que passou mais vergonha hoje, e por quê, em até 2 frases)',
    '',
    '(uma frase final seca e venenosa sobre o grupo)',
  ].join('\n'),
});

function bool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return String(value).trim().toLowerCase() === 'true';
}

module.exports = {
  // Comando de ativação (comparado sem diferenciar maiúsculas/minúsculas)
  command: settings.build('COMMAND'),

  // Comando que lista os grupos do bot (para descobrir IDs p/ ALLOWED_GROUPS)
  listGroupsCommand: settings.build('LIST_GROUPS_COMMAND'),

  // Comando que resume o dia do grupo (estilo: engraçado, com zoeira)
  resumoCommand: settings.build('RESUMO_COMMAND'),

  // Comando de ajuda (livre, não consome cota)
  helpCommand: settings.build('HELP_COMMAND'),

  // Comandos do Warzone (meta via API pública do MetaRadar — grátis, sem chave)
  metaCommand: settings.build('META_COMMAND'),
  armaCommand: settings.build('ARMA_COMMAND'),

  // Buff/nerf do último patch — !Diff [jogo]
  diffCommand: settings.build('DIFF_COMMAND'),

  // Busca no histórico do dia (100% local, sem IA/cota)
  quemDisseCommand: settings.build('QUEMDISSE_COMMAND'),
  top10Command: settings.build('TOP10_COMMAND'),

  // APIs públicas grátis (sem IA, não consome cota)
  // Tempo agora + hoje via Open-Meteo (grátis, sem chave)
  climaCommand: settings.build('CLIMA_COMMAND'),
  // Último resultado da Mega-Sena (API pública grátis)
  megaCommand: settings.build('MEGA_COMMAND'),
  // Cotação do dólar (+ euro e bitcoin) via AwesomeAPI (grátis, sem chave)
  dolarCommand: settings.build('DOLAR_COMMAND'),

  // Zoação individual do dia (IA local, consome cota) — !Zoa @pessoa
  zoaCommand: settings.build('ZOA_COMMAND'),

  // Jogos de grupo (src/games/jogos.js)
  // !10seg: quem responder primeiro dentro da janela PAGA a rodada (sem IA/cota)
  seg10Command: settings.build('SEG10_COMMAND'),
  seg10WindowSec: settings.build('SEG10_WINDOW_SEC'),
  // !Quiz: IA gera a pergunta (consome cota só na geração); 1º a acertar ganha
  quizCommand: settings.build('QUIZ_COMMAND'),
  quizWindowSec: settings.build('QUIZ_WINDOW_SEC'),

  // !Votação: abre votação no grupo; !vote sim / !vote não; apuração automática (sem IA/cota)
  votacaoCommand: settings.build('VOTACAO_COMMAND'),
  votacaoWindowSec: settings.build('VOTACAO_WINDOW_SEC'),

  // !Impostor: sorteia frase de hoje do grupo; 1º a acertar quem disse ganha ponto (sem IA/cota)
  impostorCommand: settings.build('IMPOSTOR_COMMAND'),
  impostorWindowSec: settings.build('IMPOSTOR_WINDOW_SEC'),

  // !Duelo @a @b: IA julga quem venceu a discussão (IA local, consome cota)
  dueloCommand: settings.build('DUELO_COMMAND'),

  // 🎨 !Meme — a IA escreve a legenda e um prompt, e o ComfyUI desenha
  // IA local (consome cota) + geração de imagem via ComfyUI no PC da IA (~20-60s)
  memeCommand: settings.build('MEME_COMMAND'),
  // 🏷️ !Figurinha — foto/sticker (+ legenda opcional) vira sticker; só texto gera via IA + ComfyUI
  figurinhaCommand: settings.build('FIGURINHA_COMMAND'),
  // 🎵 !Musica — IA escreve a letra + ACE-Step 1.5 no ComfyUI gera o MP3 cantado
  musicaCommand: settings.build('MUSICA_COMMAND'),
  // 🎬 !Video — IA descreve a cena em inglês + Wan 2.2 14B no ComfyUI gera MP4
  videoCommand: settings.build('VIDEO_COMMAND'),

  // 🎵 Geração de música — ACE-Step 1.5 XL Turbo (padrão) | MiniMax Music 3 (qualidade) | ACE-Step 1.5 AIO (antigo)
  musica: {
    model: settings.build('MUSIC_MODEL'),
    ckptName: (process.env.MUSICA_CKPT_NAME || 'ace_step_1.5_turbo_aio.safetensors').trim(),
    durationSec: settings.build('MUSICA_DURATION_SEC'), // null = automática
    steps: Math.max(4, parseInt(process.env.MUSICA_STEPS || '8', 10)),
    minimaxMaxDurationSec: process.env.MINIMAX_MAX_DURATION_SEC
      ? Math.min(180, Math.max(15, parseInt(process.env.MINIMAX_MAX_DURATION_SEC, 10)))
      : null,
    minimaxTimeoutMs: Math.max(60000, parseInt(process.env.MINIMAX_TIMEOUT_MS || '360000', 10)),
    outputDir: path.join(__dirname, '..', 'data', 'musicas'),
  },

  // 🎬 Geração de vídeo — Wan 2.2 14B no ComfyUI (rápido 4 passos ~1m | qualidade 20 passos ~7m)
  video: {
    fastMode: settings.build('VIDEO_FAST_MODE'),
    durationSec: settings.build('VIDEO_DURATION_SEC'),
    format: settings.build('VIDEO_FORMAT'), // width/height só valem com format "personalizado"
    fps: Math.min(24, Math.max(8, parseInt(process.env.VIDEO_FPS || '16', 10))),
    width: Math.max(256, parseInt(process.env.VIDEO_WIDTH || '640', 10)),
    height: Math.max(256, parseInt(process.env.VIDEO_HEIGHT || '640', 10)),
    timeoutMs: Math.max(900000, parseInt(process.env.VIDEO_TIMEOUT_MS || '900000', 10)),
    outputDir: path.join(__dirname, '..', 'data', 'videos'),
    // 📸 !Video com foto: auto = Wan 2.2 I2V 14B se instalado no ComfyUI, senão TI2V 5B
    photoModel: settings.build('VIDEO_PHOTO_MODEL'),
  },

  // 🖥️ Geração de imagem — Qwen Image 2.1 (padrão) | FLUX 3 Klein (rápido) | Flux 1 Dev / Z-Image Turbo (antigos)
  comfyui: {
    // ComfyUI no servidor Ubuntu (ex.: http://meu-servidor:8188)
    baseUrl: (process.env.COMFYUI_BASE_URL || 'http://127.0.0.1:8188').replace(/\/+$/, ''),
    imageModel: settings.build('IMAGE_MODEL'),
    qwenLlmRefine: bool(process.env.QWEN_LLM_REFINE, false),
    flux3LlmRefine: bool(process.env.FLUX3_LLM_REFINE, true),
    aspectRatio: settings.build('IMAGE_ASPECT_RATIO'),
    megapixels: Math.min(2, Math.max(0.25, parseFloat(process.env.IMAGE_MEGAPIXELS || '1') || 1)),
    zImageUnetName: (process.env.ZIMAGE_UNET_NAME || 'z_image_turbo_bf16.safetensors').trim(),
    zImageClipName: (process.env.ZIMAGE_CLIP_NAME || 'qwen_3_4b.safetensors').trim(),
    unetName: (process.env.COMFYUI_UNET_NAME || 'flux1-dev-fp8.safetensors').trim(),
    t5Name: (process.env.COMFYUI_T5_NAME || 't5xxl_fp8_e4m3fn.safetensors').trim(),
    clipLName: (process.env.COMFYUI_CLIP_L_NAME || 'clip_l.safetensors').trim(),
    vaeName: (process.env.COMFYUI_VAE_NAME || 'ae.safetensors').trim(),
    // dtype dos pesos (o UNETLoader do ComfyUI 0.49 exige; fp8_e4m3fn casa com o checkpoint fp8)
    weightDtype: (process.env.COMFYUI_WEIGHT_DTYPE || 'fp8_e4m3fn').trim(),
    // Flux dev: 20 steps com euler/beta é o padrão de qualidade
    steps: Math.max(1, parseInt(process.env.COMFYUI_STEPS || '20', 10)),
    width: Math.max(256, parseInt(process.env.COMFYUI_WIDTH || '1024', 10)),
    height: Math.max(256, parseInt(process.env.COMFYUI_HEIGHT || '1024', 10)),
    // img2img legado (flux1): 0.68 transforma cena/roupa mantendo estrutura
    imageStrength: Math.min(1, Math.max(0, parseFloat(process.env.COMFYUI_IMAGE_STRENGTH || '0.68') || 0.68)),
    timeoutMs: Math.max(30000, parseInt(process.env.COMFYUI_TIMEOUT_MS || '240000', 10)),
    // onde os PNGs ficam (limpos automaticamente após 24h)
    outputDir: path.join(__dirname, '..', 'data', 'memes'),
  },

  // "IA fofa" — comandos de IA com personalidade (consome cota)
  traduzaCommand: settings.build('TRADUZA_COMMAND'),
  melhoraCommand: settings.build('MELHORA_COMMAND'),
  decisaoCommand: settings.build('DECISAO_COMMAND'),
  piadaCommand: settings.build('PIADA_COMMAND'),
  horoscopoCommand: settings.build('HOROSCOPO_COMMAND'),
  receitaCommand: settings.build('RECEITA_COMMAND'),
  drinkCommand: settings.build('DRINK_COMMAND'),

  // IDs (JIDs) de ADMIN — podem usar comandos restritos como !Grupos.
  // Vazio = apenas o PRÓPRIO NÚMERO do bot (client.info.wid) é admin.
  adminIds: settings.build('ADMIN_IDS'),

  // Quantas mensagens recentes o bot analisa para achar as de hoje
  resumoMaxMessages: settings.build('RESUMO_MAX_MESSAGES'),

  // Janela do histórico local (!Top10 e !QuemDisse): mensagens RECENTES buscadas
  // do cache do WhatsApp para filtrar as de hoje (só na 1ª leitura do grupo no dia ou após
  // reconectar; busca aos poucos e para ao chegar em ontem). 5000 = máx. por chamada.
  // Diferente do RESUMO_MAX_MESSAGES (limitado pelo contexto da IA local).
  historiaMaxMessages: settings.build('HISTORIA_MAX_MESSAGES'),

  // Responder também em conversas diretas (1:1) — útil para testar
  // padrão false: com true, qualquer pessoa que tenha o número do bot usa a IA e a GPU no privado
  allowDirect: settings.build('ALLOW_DIRECT'),

  // Saudação automática no grupo: bem-vindo (chegada) e tchau (saída).
  // Mensagens fixas (sem IA, sem cota). Desligue com WELCOME_GOODBYE=false.
  welcomeGoodbye: settings.build('WELCOME_GOODBYE'),

  // Log detalhado de TODAS as mensagens recebidas (útil para depurar)
  verbose: settings.build('VERBOSE'),

  // Navegador do WhatsApp Web. Vazio = Chrome for Testing que vem com o Puppeteer
  // (versão testada com a biblioteca; toca o MP4 do !Video). Só preencha para forçar
  // outro Chrome — ex.: /Applications/Google Chrome.app/Contents/MacOS/Google Chrome
  chromePath: (process.env.CHROME_PATH || '').trim(),

  // 📨 Telegram (src/telegram). Vazio = desligado. O token vem do @BotFather
  telegram: {
    token: (process.env.TELEGRAM_BOT_TOKEN || '').trim(),
    // só para quem roda o próprio servidor da Bot API
    apiBase: (process.env.TELEGRAM_API_BASE || 'https://api.telegram.org').trim().replace(/\/+$/, ''),
  },

  // Lista de IDs de grupos permitidos (vazio = qualquer grupo)
  groups: settings.build('ALLOWED_GROUPS'),

  // Comandos liberados por grupo (opcional; vazio = todos os grupos, todos os comandos).
  // Formato: 5531...@g.us:pesquisa,resumo;5515...@g.us:pesquisa,resumo,meta,arma
  // "all" = todos os comandos daquele grupo. !Comandos é SEMPRE liberado.
  groupCommands: settings.build('GROUP_COMMANDS'),

  // Limite de uso por pessoa/dia
  rateLimit: {
    maxPerDay: settings.build('MAX_PER_DAY'),
    // Pedidos de IA na fila ao mesmo tempo por pessoa (admin sem limite): evita que alguém
    // enfileire vários vídeos/músicas e trave a GPU para o grupo todo
    maxPendingPerPerson: settings.build('MAX_PENDING_PER_PERSON'),
  },

  // IA de texto: llama-swap no servidor Ubuntu (formato da OpenAI, exige a chave)
  // (modelo, teto de tokens, temperatura e recarga depois de mídia também mudam pelo painel)
  ai: {
    baseUrl: (process.env.AI_BASE_URL || 'http://localhost:8080/v1').trim().replace(/\/+$/, ''),
    apiKey: (process.env.AI_API_KEY || '').trim(),
    model: settings.build('AI_MODEL'),
    maxTokens: settings.build('AI_MAX_TOKENS'),
    temperature: settings.build('AI_TEMPERATURE'),
    reasoning: settings.build('AI_REASONING'),
    timeoutMs: settings.build('AI_TIMEOUT_MS'),
    // Depois de imagem/vídeo/música, recarrega a IA de texto com a fila vazia,
    // para o próximo pedido não esperar o modelo subir do zero
    warmAfterMedia: settings.build('AI_WARMUP_AFTER_MEDIA'),
    // Modelo de um serviço da internet ("anthropic/claude-opus-5-5"), conectado no painel. Com ele, a
    // IA local vira a reserva: responde quando o serviço falha, recusa ou chega no limite do mês
    cloudModel: settings.build('AI_CLOUD_MODEL'),
    cloudLimitUsd: settings.build('AI_CLOUD_LIMIT_USD'),
    cloudGroupMessages: settings.build('AI_CLOUD_GROUP_MESSAGES'),
    cloudSearch: settings.build('AI_CLOUD_SEARCH'),
    cloudImageModel: settings.build('IMAGE_CLOUD_MODEL'),
    cloudMusicModel: settings.build('MUSIC_CLOUD_MODEL'),
    cloudVideoModel: settings.build('VIDEO_CLOUD_MODEL'),
    cloudVideoPhotoModel: settings.build('VIDEO_PHOTO_CLOUD_MODEL'),
    cloudPhotos: settings.build('AI_CLOUD_PHOTOS'),
  },

  // 🖥️ Painel no navegador (src/painel): o que o bot está fazendo, fila, histórico, logs e a
  // configuração de grupos, cotas e admins. Por padrão só abre no próprio Mac (127.0.0.1).
  painel: {
    port: (() => {
      const n = parseInt(process.env.PAINEL_PORT || '3210', 10);
      return Number.isInteger(n) && n >= 0 && n <= 65535 ? n : 3210; // 0 = painel desligado
    })(),
    host: (process.env.PAINEL_HOST || '127.0.0.1').trim(),
    // obrigatória quando PAINEL_HOST não é o próprio Mac (ex.: 0.0.0.0 para abrir pelo Tailscale)
    password: process.env.PAINEL_SENHA || '',
  },
  // 💽 SSH do servidor de IA (usuario@servidor, com chave) para o painel ler o SSD e o uso da GPU. Vazio = desligado
  servidorSsh: (process.env.SERVIDOR_SSH || '').trim(),

  // Chave PIX opcional, exibida quando a cota diária acaba (vazio = só a piada)
  pixKey: settings.build('PIX_KEY'),

  // 🔔 Avisos quando a IA, o ComfyUI ou o WhatsApp caem (core/health.js; também pelo painel)
  // whatsapp: off | bot (conversa do próprio número) | admins · mac: notificação no Mac
  alerts: {
    whatsapp: settings.build('ALERT_WHATSAPP'),
    telegram: settings.build('ALERT_TELEGRAM'),
    mac: settings.build('ALERT_MAC'),
  },

  // 🖼️ Galeria do painel: cópia da mídia gerada (memes, figurinhas, músicas e vídeos) por
  // `days` dias; 0 = não guarda nada (o arquivo some assim que o pedido termina)
  galeria: {
    days: settings.build('GALERIA_DIAS'),
    dir: path.join(__dirname, '..', 'data', 'galeria'),
  },

  // API pública do MetaRadar (docs e termos: https://metaradar.gg/developers)
  // Termos: mostrar o crédito (a API devolve em `attribution`), cachear (máx. 1 fetch/hora),
  // uso apenas para exibição. O cache em memória (src/services/warzone.js) cuida do limite.
  warzone: {
    apiBase: (process.env.WARZONE_API_BASE || 'https://metaradar.gg/api/v1').replace(/\/+$/, ''),
    game: (process.env.WARZONE_GAME || 'warzone').trim().toLowerCase(),
    // TTL do cache em ms (padrão: 1 hora — regra do MetaRadar)
    cacheTtlMs: Math.max(60000, parseInt(process.env.WARZONE_CACHE_TTL_MS || String(60 * 60 * 1000), 10)),
  },

  // Persona do bot + a tarefa do !Resumo e do !Pesquisa (SYSTEM_PROMPT_RESUMO / SYSTEM_PROMPT no .env, ou pelo painel)
  // (lidos na hora do uso, então a edição no painel vale já no próximo pedido)
  get summaryPrompt() {
    return prompts.system('resumo');
  },

  get systemPrompt() {
    return prompts.system('pesquisa');
  },
};
