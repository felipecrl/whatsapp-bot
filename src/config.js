require('dotenv').config();
const path = require('path');

function bool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return String(value).trim().toLowerCase() === 'true';
}

/**
 * Permissões de comandos por grupo (GROUP_COMMANDS no .env).
 * Formato:  grupo1:cmd1,cmd2;grupo2:all
 *   - comandos sem "!", minúsculos: pesquisa, resumo, meta, arma
 *   - "all" = libera tudo naquele grupo
 *   - grupo fora da lista = todos os comandos liberados (padrão)
 * Retorna Map<string, Set<string>> (id do grupo → conjunto de comandos).
 */
function parseGroupCommands(raw) {
  const map = new Map();
  for (const entry of String(raw).split(';')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const idx = trimmed.indexOf(':');
    if (idx <= 0) {
      console.warn(`⚠️  GROUP_COMMANDS: entrada ignorada (falta ":") — "${trimmed}"`);
      continue;
    }
    const id = trimmed.slice(0, idx).trim().toLowerCase();
    const cmds = trimmed
      .slice(idx + 1)
      .split(',')
      .map((s) => s.trim().toLowerCase().replace(/^!/, ''))
      .filter(Boolean);
    if (!id) continue;
    map.set(id, new Set(cmds));
  }
  return map;
}

function clampKeepAlive(raw) {
  const s = String(raw ?? '5m').trim();
  if (!s) return '5m';
  if (s === '0' || s === '0s' || s === '0m') return 0;
  const m = /^(\d+)\s*(s|m|h)?$/i.exec(s);
  if (!m) return '5m';
  const n = parseInt(m[1], 10);
  const unit = (m[2] || 's').toLowerCase();
  const secs = unit === 'h' ? n * 3600 : unit === 'm' ? n * 60 : n;
  if (secs <= 0) return 0;
  if (secs > 300) return '5m';
  return `${secs}s`;
}

module.exports = {
  // Comando de ativação (comparado sem diferenciar maiúsculas/minúsculas)
  command: (process.env.COMMAND || '!Pesquisa').toLowerCase(),

  // Comando que lista os grupos do bot (para descobrir IDs p/ ALLOWED_GROUPS)
  listGroupsCommand: (process.env.LIST_GROUPS_COMMAND || '!Grupos').toLowerCase(),

  // Comando que resume o dia do grupo (estilo: engraçado, com zoeira)
  resumoCommand: (process.env.RESUMO_COMMAND || '!Resumo').toLowerCase(),

  // Comando de ajuda (livre, não consome cota)
  helpCommand: (process.env.HELP_COMMAND || '!Comandos').toLowerCase(),

  // Comandos do Warzone (meta via API pública do MetaRadar — grátis, sem chave)
  metaCommand: (process.env.META_COMMAND || '!Meta').toLowerCase(),
  armaCommand: (process.env.ARMA_COMMAND || '!Arma').toLowerCase(),

  // Buff/nerf do último patch — !Diff [jogo]
  diffCommand: (process.env.DIFF_COMMAND || '!Diff').toLowerCase(),

  // Busca no histórico do dia (100% local, sem IA/cota)
  quemDisseCommand: (process.env.QUEMDISSE_COMMAND || '!QuemDisse').toLowerCase(),
  top10Command: (process.env.TOP10_COMMAND || '!Top10').toLowerCase(),

  // APIs públicas grátis (sem IA, não consome cota)
  // Tempo agora + hoje via Open-Meteo (grátis, sem chave)
  climaCommand: (process.env.CLIMA_COMMAND || '!Clima').toLowerCase(),
  // Último resultado da Mega-Sena (API pública grátis)
  megaCommand: (process.env.MEGA_COMMAND || '!Mega').toLowerCase(),
  // Cotação do dólar (+ euro e bitcoin) via AwesomeAPI (grátis, sem chave)
  dolarCommand: (process.env.DOLAR_COMMAND || '!Dolar').toLowerCase(),

  // Zoação individual do dia (IA local, consome cota) — !Zoa @pessoa
  zoaCommand: (process.env.ZOA_COMMAND || '!Zoa').toLowerCase(),

  // Jogos de grupo (src/jogos.js)
  // !10seg: quem responder primeiro dentro da janela PAGA a rodada (sem IA/cota)
  seg10Command: (process.env.SEG10_COMMAND || '!10seg').toLowerCase(),
  seg10WindowSec: Math.max(3, parseInt(process.env.SEG10_WINDOW_SEC || '10', 10)),
  // !Quiz: IA gera a pergunta (consome cota só na geração); 1º a acertar ganha
  quizCommand: (process.env.QUIZ_COMMAND || '!Quiz').toLowerCase(),
  quizWindowSec: Math.max(5, parseInt(process.env.QUIZ_WINDOW_SEC || '60', 10)),

  // !Votação: abre votação no grupo; !vote sim / !vote não; apuração automática (sem IA/cota)
  votacaoCommand: (process.env.VOTACAO_COMMAND || '!Votação').toLowerCase(),
  votacaoWindowSec: Math.max(10, parseInt(process.env.VOTACAO_WINDOW_SEC || '300', 10)),

  // !Impostor: sorteia frase de hoje do grupo; 1º a acertar quem disse ganha ponto (sem IA/cota)
  impostorCommand: (process.env.IMPOSTOR_COMMAND || '!Impostor').toLowerCase(),
  impostorWindowSec: Math.max(10, parseInt(process.env.IMPOSTOR_WINDOW_SEC || '45', 10)),

  // !Duelo @a @b: IA julga quem venceu a discussão (IA local, consome cota)
  dueloCommand: (process.env.DUELO_COMMAND || '!Duelo').toLowerCase(),

  // 🎨 !Meme — a IA escreve a legenda e um prompt, e o ComfyUI (Windows) desenha
  // IA local (consome cota) + geração de imagem via ComfyUI no Windows (~20-60s)
  memeCommand: (process.env.MEME_COMMAND || '!Meme').toLowerCase(),
  // 🏷️ !Figurinha — foto/sticker (+ legenda opcional) vira sticker; só texto gera via IA + ComfyUI
  figurinhaCommand: (process.env.FIGURINHA_COMMAND || '!Figurinha').toLowerCase(),
  // 🎵 !Musica — IA escreve a letra + ACE-Step 1.5 no ComfyUI gera o MP3 cantado
  musicaCommand: (process.env.MUSICA_COMMAND || '!Musica').toLowerCase(),
  // 🎬 !Video — IA descreve a cena em inglês + Wan 2.2 14B no ComfyUI gera MP4
  videoCommand: (process.env.VIDEO_COMMAND || '!Video').toLowerCase(),

  // 🎵 Geração de música — ACE-Step 1.5 XL Turbo (padrão) | MiniMax Music 3 (qualidade) | ACE-Step 1.5 AIO (antigo)
  musica: {
    model: (process.env.MUSIC_MODEL || 'acestep-xl').trim().toLowerCase(),
    ckptName: (process.env.MUSICA_CKPT_NAME || 'ace_step_1.5_turbo_aio.safetensors').trim(),
    durationSec: process.env.MUSICA_DURATION_SEC
      ? Math.min(180, Math.max(15, parseInt(process.env.MUSICA_DURATION_SEC, 10)))
      : null,
    steps: Math.max(4, parseInt(process.env.MUSICA_STEPS || '8', 10)),
    minimaxMaxDurationSec: process.env.MINIMAX_MAX_DURATION_SEC
      ? Math.min(180, Math.max(15, parseInt(process.env.MINIMAX_MAX_DURATION_SEC, 10)))
      : null,
    minimaxTimeoutMs: Math.max(60000, parseInt(process.env.MINIMAX_TIMEOUT_MS || '360000', 10)),
    outputDir: path.join(__dirname, '..', 'data', 'musicas'),
  },

  // 🎬 Geração de vídeo — Wan 2.2 14B no ComfyUI (rápido 4 passos ~1m | qualidade 20 passos ~7m)
  video: {
    fastMode: bool(process.env.VIDEO_FAST_MODE, true),
    durationSec: Math.min(8, Math.max(1, parseInt(process.env.VIDEO_DURATION_SEC || '5', 10))),
    fps: Math.min(24, Math.max(8, parseInt(process.env.VIDEO_FPS || '16', 10))),
    width: Math.max(256, parseInt(process.env.VIDEO_WIDTH || '640', 10)),
    height: Math.max(256, parseInt(process.env.VIDEO_HEIGHT || '640', 10)),
    timeoutMs: Math.max(900000, parseInt(process.env.VIDEO_TIMEOUT_MS || '900000', 10)),
    outputDir: path.join(__dirname, '..', 'data', 'videos'),
    // 📸 !Video com foto: auto = Wan 2.2 I2V 14B se instalado no ComfyUI, senão TI2V 5B
    photoModel: (process.env.VIDEO_PHOTO_MODEL || 'auto').trim().toLowerCase(),
  },

  // 🖥️ Geração de imagem — Qwen Image 2.1 (padrão) | FLUX 3 Klein (rápido) | Flux 1 Dev / Z-Image Turbo (antigos)
  comfyui: {
    baseUrl: (process.env.COMFYUI_BASE_URL || 'http://127.0.0.1:8188').replace(/\/+$/, ''),
    imageModel: (process.env.IMAGE_MODEL || 'qwen21').trim().toLowerCase(),
    qwenLlmRefine: bool(process.env.QWEN_LLM_REFINE, false),
    flux3LlmRefine: bool(process.env.FLUX3_LLM_REFINE, true),
    aspectRatio: (process.env.IMAGE_ASPECT_RATIO || '1:1 (Square)').trim(),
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
  traduzaCommand: (process.env.TRADUZA_COMMAND || '!Traduza').toLowerCase(),
  melhoraCommand: (process.env.MELHORA_COMMAND || '!Melhora').toLowerCase(),
  decisaoCommand: (process.env.DECISAO_COMMAND || '!Decisão').toLowerCase(),
  piadaCommand: (process.env.PIADA_COMMAND || '!Piada').toLowerCase(),
  horoscopoCommand: (process.env.HOROSCOPO_COMMAND || '!Horóscopo').toLowerCase(),
  receitaCommand: (process.env.RECEITA_COMMAND || '!Receita').toLowerCase(),
  drinkCommand: (process.env.DRINK_COMMAND || '!Drink').toLowerCase(),

  // IDs (JIDs) de ADMIN — podem usar comandos restritos como !Grupos.
  // Vazio = apenas o PRÓPRIO NÚMERO do bot (client.info.wid) é admin.
  adminIds: (process.env.ADMIN_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),

  // Quantas mensagens recentes o bot analisa para achar as de hoje
  resumoMaxMessages: Math.max(20, parseInt(process.env.RESUMO_MAX_MESSAGES || '150', 10)),

  // Janela do histórico local (!Top10 e !QuemDisse): mensagens RECENTES buscadas
  // do cache do WhatsApp para filtrar as de hoje (só na 1ª leitura do grupo no dia ou após
  // reconectar; busca aos poucos e para ao chegar em ontem). 5000 = máx. por chamada.
  // Diferente do RESUMO_MAX_MESSAGES (limitado pelo contexto da IA local).
  historiaMaxMessages: Math.max(100, parseInt(process.env.HISTORIA_MAX_MESSAGES || '5000', 10)),

  // Responder também em conversas diretas (1:1) — útil para testar
  // padrão false: com true, qualquer pessoa que tenha o número do bot usa a IA e a GPU no privado
  allowDirect: bool(process.env.ALLOW_DIRECT, false),

  // Saudação automática no grupo: bem-vindo (chegada) e tchau (saída).
  // Mensagens fixas (sem IA, sem cota). Desligue com WELCOME_GOODBYE=false.
  welcomeGoodbye: bool(process.env.WELCOME_GOODBYE, true),

  // Log detalhado de TODAS as mensagens recebidas (útil para depurar)
  verbose: bool(process.env.VERBOSE, false),

  // Navegador do WhatsApp Web. Vazio = Chrome for Testing que vem com o Puppeteer
  // (versão testada com a biblioteca; toca o MP4 do !Video). Só preencha para forçar
  // outro Chrome — ex.: /Applications/Google Chrome.app/Contents/MacOS/Google Chrome
  chromePath: (process.env.CHROME_PATH || '').trim(),

  // Lista de IDs de grupos permitidos (vazio = qualquer grupo)
  groups: (process.env.ALLOWED_GROUPS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),

  // Comandos liberados por grupo (opcional; vazio = todos os grupos, todos os comandos).
  // Formato: 5531...@g.us:pesquisa,resumo;5515...@g.us:pesquisa,resumo,meta,arma
  // "all" = todos os comandos daquele grupo. !Comandos é SEMPRE liberado.
  groupCommands: parseGroupCommands(process.env.GROUP_COMMANDS || ''),

  // Limite de uso por pessoa/dia
  rateLimit: {
    maxPerDay: Math.max(1, parseInt(process.env.MAX_PER_DAY || '10', 10) || 10),
    // Pedidos de IA na fila ao mesmo tempo por pessoa (admin sem limite): evita que alguém
    // enfileire vários vídeos/músicas e trave a GPU para o grupo todo
    maxPendingPerPerson: Math.max(1, parseInt(process.env.MAX_PENDING_PER_PERSON || '1', 10) || 1),
  },

  // IA local (Ollama — API compatível com OpenAI, porta 11434)
  ollama: {
    baseUrl: (process.env.OLLAMA_BASE_URL || 'http://localhost:11434/v1').replace(/\/+$/, ''),
    model: (process.env.OLLAMA_MODEL || '').trim(),
    apiKey: process.env.OLLAMA_API_KEY || 'ollama',
    maxTokens: Math.max(64, parseInt(process.env.OLLAMA_MAX_TOKENS || '512', 10)),
    temperature: Math.min(2, Math.max(0, parseFloat(process.env.OLLAMA_TEMPERATURE || '0.7'))),
    timeoutMs: Math.max(5000, parseInt(process.env.OLLAMA_TIMEOUT_MS || '180000', 10)),
    // Máximo 5m para dividir a 4090 com segurança com o ComfyUI
    keepAlive: clampKeepAlive(process.env.OLLAMA_KEEP_ALIVE || '5m'),
    // Depois de imagem/vídeo/música, recarrega a IA de texto com a fila vazia,
    // para o próximo pedido não esperar o modelo subir do zero
    warmAfterMedia: !/^(false|0|nao|não|no)$/i.test(String(process.env.OLLAMA_WARMUP_AFTER_MEDIA || 'true').trim()),
  },

  // Chave PIX opcional, exibida quando a cota diária acaba (vazio = só a piada)
  pixKey: (process.env.PIX_KEY || '').trim(),

  // API pública do MetaRadar (docs e termos: https://metaradar.gg/developers)
  // Termos: mostrar o crédito (a API devolve em `attribution`), cachear (máx. 1 fetch/hora),
  // uso apenas para exibição. O cache em memória (src/warzone.js) cuida do limite.
  warzone: {
    apiBase: (process.env.WARZONE_API_BASE || 'https://metaradar.gg/api/v1').replace(/\/+$/, ''),
    game: (process.env.WARZONE_GAME || 'warzone').trim().toLowerCase(),
    // TTL do cache em ms (padrão: 1 hora — regra do MetaRadar)
    cacheTtlMs: Math.max(60000, parseInt(process.env.WARZONE_CACHE_TTL_MS || String(60 * 60 * 1000), 10)),
  },

  // Personalização do tom do !Resumo (opcional)
  summaryPrompt: (
    process.env.SYSTEM_PROMPT_RESUMO ||
    'Você é o cronista cínico e sem paciência de um grupo de WhatsApp adulto, ativado pelo comando !Resumo. ' +
    'Resuma a conversa de hoje em português do Brasil com humor ÁCIDO, seco, irônico e veneno de roast de amigos: ' +
    'esculache as contradições, dramas bobos, faniquitos e mensagens vergonhosas de quem apareceu, sem passar pano e sem tom fofinho. ' +
    'PROIBIDO: humor infantil, "com carinho", moral da história, elogios gratuitos, emojis em excesso ou risadinha forçada ("kkk"). ' +
    'NÃO invente o que não foi dito. Limite: não ataque saúde, deficiência, aparência física sensível, família, raça, religião ou orientação sexual. ' +
    'Formato: comece com "📋 *RESUMO DO DIA*", depois 3 a 6 tópicos curtos em "O que rolou:", ' +
    '"Veredito da vergonha:" (quem passou mais vergonha ou falou mais besteira hoje, e por quê) e feche com UMA frase seca e venenosa. ' +
    'Máximo ~200 palavras.'
  ).trim(),

  systemPrompt: (
    process.env.SYSTEM_PROMPT ||
    'Você é o bot de um grupo de WhatsApp adulto, ativado pelo comando !Pesquisa. ' +
      'Você responde a pergunta de forma CORRETA e direta, mas com a persona de um amigo cínico, sarcástico e sem paciência pra pergunta preguiçosa. ' +
      'Responda SEMPRE em português do Brasil, em no máximo ~150 palavras, evitando markdown pesado. ' +
      'Abra ou feche com UMA alfinetada seca e irônica sobre a pergunta ou quem perguntou — sem ser fofinho, sem excesso de emoji, sem parecer piada de tia. ' +
      'Se não tiver certeza sobre algo, admita com ironia em vez de inventar. ' +
      'Limite: nada de discriminação nem ataques sobre saúde, deficiência, aparência física sensível, família, raça, religião ou orientação sexual.'
  ).trim(),
};
