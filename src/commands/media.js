'use strict';
/** Comandos de mídia (IA + ComfyUI): !Meme, !Figurinha/!Sticker, !Musica e !Video. */

const path = require('path');
const { MessageMedia } = require('whatsapp-web.js');
const { askAI } = require('../services/ai');
const comfyClient = require('../services/comfyuiClient');
const config = require('../config');
const cloudImage = require('../media/cloudImage');
const cloudMusic = require('../media/cloudMusic');
const cloudVideo = require('../media/cloudVideo');
const memeCaption = require('../media/memeCaption');
const { writeLyrics } = require('../media/letra');
const letrasFeitas = require('../media/letrasFeitas');
const musica = require('../media/musica');
const sticker = require('../media/sticker');
const video = require('../media/video');
const { readGroupToday } = require('../core/history');
const { IMAGE_SHORTCUTS, MUSIC_SHORTCUTS, downloadCommandImage, extractModelPrefix, trackTempFile } = require('../core/media');
const { refuseBlocked } = require('../core/permissions');
const { enqueueMedia } = require('../core/queue');
const aiServices = require('../core/aiServices');
const tasks = require('../core/tasks');
const gallery = require('../core/gallery');
const { consumeQuota, quotaStatusText, refuseNoQuota } = require('../core/quota');
const prompts = require('../core/prompts');
const { appName } = require('../core/ids');
const { deliver, getMentionedIds, replyWithMention, resolveMentionNames, senderId, stripDevice } = require('../core/whatsapp');

/**
 * 🎨 !Meme <tema> — meme em 2 atos:
 * 1. a IA escreve a legenda (PT-BR) + prompt de imagem (EN) em JSON;
 * 2. o modelo de imagem escolhido no painel (da internet) ou o ComfyUI (PC da IA) desenha o PNG, e o bot manda
 *    imagem + legenda no grupo. Com o modelo da internet, o pedido não espera a fila da GPU.
 * Consome cota (IA + compute local). Falhou = cota NÃO consumida.
 */
// Camisas dos clubes mais pedidos (meme, figurinha e vídeo): modelos de imagem não sabem desenhar
// uma camisa só pelo nome do time
const CLUB_JERSEYS =
  'Flamengo = red and black horizontal stripes; ' +
  'Fluminense = vertical stripes of maroon and green separated by thin white stripes; ' +
  'Vasco = black shirt with a white diagonal sash and a small red cross crest; ' +
  'Botafogo = black and white vertical stripes with a white star crest; ' +
  'Corinthians = plain white shirt with black collar and trim; ' +
  'Palmeiras = solid green shirt with white details; ' +
  'São Paulo = white shirt with horizontal red and black bands across the chest; ' +
  'Santos = plain all-white shirt; ' +
  'Atlético Mineiro = black and white vertical stripes; ' +
  'Cruzeiro = solid royal blue shirt; ' +
  'Grêmio = vertical stripes of sky blue, black and white; ' +
  'Internacional = solid red shirt with white details; ' +
  'Brazil national team = bright yellow shirt with green collar and trim.';

// Regras da legenda (valem para os dois memes): a versão antiga pedia "nunca descreva o pedido" e
// dava exemplos prontos (NASA) que a IA copiava — saíam legendas sem sentido e com erro de português.
const MEME_CAPTION_RULES =
  '- "caption": a piada do meme, no seu jeito de falar: UMA frase curta em português (máximo 60 caracteres). ' +
  'Ela parte do detalhe engraçado do pedido e dá uma virada nele: a desculpa da pessoa, o que ela pensa ou a consequência. ' +
  'Quem olha já vê a cena, então não a descreva; e a frase precisa fazer sentido lida sozinha. ' +
  'Sem palavras em inglês, sem emojis e sem asteriscos. ' +
  'Se o pedido trouxer um texto, slogan ou frase para o meme (entre aspas ou como título), use esse texto como legenda, exatamente.\n';

const MEME_SYSTEM_PROMPT =
  'Crie o meme do pedido, em DUAS partes: a legenda e a descrição da imagem. Responda SOMENTE com JSON válido (sem markdown, sem cercas de código, sem texto fora do JSON) no formato exato: ' +
  '{"caption":"...","prompt":"..."}\n' +
  MEME_CAPTION_RULES +
  '- "prompt": texto técnico para o gerador de imagem, sem ironia: descrição detalhada em INGLÊS (2 a 4 frases). A imagem mostra EXATAMENTE a cena pedida: ' +
  'todas as pessoas, animais, ações, objetos, roupas e lugares citados no pedido, nada trocado e nenhum elemento importante a mais. ' +
  'Pessoas citadas pelo nome viram personagens genéricos com o que o pedido diz delas (ex.: "o João atrasado" → "a man arriving late"). ' +
  'Camisa de time: descreva as cores e o padrão reais; para estes clubes use exatamente: ' +
  CLUB_JERSEYS +
  ' Depois acrescente expressão, cenário, luz e estilo artístico, com a parte de cima da imagem simples e sem detalhes ' +
  '(céu, parede ou fundo desfocado) para caber a legenda — nunca uma faixa branca ou vazia. ' +
  'NÃO descreva celebridades. ' +
  'TERMINE SEMPRE o campo "prompt" com: ", no text, no letters, no words, no watermark".';

/** Variante com FOTO anexada: usa FLUX 3 Klein (ReferenceLatent + Prompt Upsampler vendo image 1). */
const MEME_SYSTEM_PROMPT_PHOTO =
  'Crie o meme do pedido, em DUAS partes: a legenda e a instrução de edição da foto. ' +
  'A pessoa mandou uma FOTO de alguém ("image 1") e o pedido diz no que transformar. ' +
  'Responda SOMENTE com JSON válido (sem markdown, sem cercas de código, sem texto fora do JSON) no formato exato: ' +
  '{"caption":"...","prompt":"..."}\n' +
  MEME_CAPTION_RULES +
  '- "prompt": texto técnico para o editor de imagem, sem ironia: 2 a 3 frases em INGLÊS, começando OBRIGATORIAMENTE com "Transform the person from image 1 into " seguido da cena pedida ' +
  '(ex.: "...into an astronaut on the Moon, wearing a white spacesuit with the helmet visor open..."). ' +
  'Inclua TODOS os elementos do pedido (ação, roupa, objetos, outras pessoas, lugar) e nada que contradiga o pedido; ' +
  'a expressão do rosto combina com a situação (chorando, gritando, assustado...). ' +
  'Camisa de time: use as cores e o padrão reais; para estes clubes use exatamente: ' +
  CLUB_JERSEYS +
  ' ' +
  'Regras visuais críticas: a pessoa de image 1 tem que continuar reconhecível. Você NÃO vê a foto, então não descreva o rosto e não mude ' +
  'o cabelo, a barba ou o que ela já usa no rosto (óculos, óculos escuros, brincos), a menos que o pedido peça: nada de "remove the glasses", "unobstructed face" ou "wide eyes"; ' +
  'descreva só a roupa, a ação, os objetos e o lugar. Não ACRESCENTE nada que cubra o rosto (máscara, viseira ou capacete fechado). ' +
  'NUNCA tire a roupa da pessoa nem a deixe nua, de roupa íntima ou em cena sensual ou sexual. ' +
  'Enquadre a pessoa da cintura para cima, com o rosto grande e nítido no centro ou na metade de baixo (corpo inteiro só se o pedido exigir), ' +
  'com a parte de cima simples (céu, parede ou fundo desfocado) para a legenda. ' +
  'TERMINE SEMPRE o campo "prompt" com: ", no text, no letters, no words, no watermark".';

/*
 * Foto de pessoa real + nudez, roupa íntima ou sexo: o bot não faz, com nenhum modelo de IA.
 * Montagem que põe alguém real em cena íntima é crime (Código Penal, art. 216-B), e um modelo de
 * texto sem censura obedece quase tudo — por isso a trava fica no código, antes e depois da IA.
 */
const INTIMATE_REQUEST_RE = new RegExp(
  [
    'pelad[oa]s?', 'nu[as]?', 'seminu[as]?', 'sem roupas?', 'tir\\w* (a|as|sua|suas) roupas?', 'despi\\w*', 'desnud\\w*',
    'cuecas?', 'calcinhas?', 'sutia', 'lingerie', 'fio dental', 'topless', 'sexo', 'sexual\\w*', 'sexy',
    'transa(r|ndo)?', 'porn\\w*', 'erotic\\w*', 'sensual', 'nude', 'naked', 'undress\\w*', 'strip ?tease',
  ]
    .map((t) => `\\b${t}\\b`)
    .join('|')
);
const INTIMATE_PROMPT_RE =
  /\b(naked|nude|nudity|topless|bottomless|undress\w*|underwear|lingerie|panties|thong|bra|boxer shorts|boxer briefs|(?<!swim )(?<!swimming )briefs|strip(s|ping|ped)? (off|naked|down)|remov\w* (his|her|their) (clothes|clothing|shirt|pants)|sexual\w*|sexy|erotic\w*|seductive|sensual)\b/i;

function stripAccents(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}
/** O pedido (em português ou inglês) pede nudez, roupa íntima ou sexo? */
function isIntimateRequest(text) {
  return INTIMATE_REQUEST_RE.test(stripAccents(text));
}
/** O prompt em inglês que a IA escreveu para editar a foto deixa a pessoa nua, de roupa íntima ou em cena sexual? */
function isIntimatePrompt(prompt) {
  return INTIMATE_PROMPT_RE.test(String(prompt || ''));
}
function intimateRefusal(userName) {
  return `🙅 ${userName}, foto de gente de verdade pelada, de roupa íntima ou em cena de sexo eu não faço — nem de zoeira. Manda outra ideia que eu capricho (e sua cota continua intacta).`;
}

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

async function handleMeme(msg, userName, chat, tema, sender, photoPath = null, imageModel = null) {
  if (photoPath && isIntimateRequest(tema)) {
    console.log(`🙅 !Meme com foto recusado para ${userName}: pedido íntimo`);
    tasks.refuse('pedido íntimo com foto');
    await replyWithMention(msg, intimateRefusal(userName));
    return;
  }
  // Limite de usos/dia por PESSOA (admin/dono é ilimitado)
  if (await refuseNoQuota(msg, userName)) return;

  await msg.reply(
    photoPath
      ? `🎨 ${userName}, recebi a foto e o pedido... o pintor tá transformando`
      : `🎨 ${userName}, a IA tá rascunhando a piada e o pintor tá esquentando a tela...`
  );
  await chat.sendStateTyping().catch(() => {});

  // Em fila: a IA local atende 1 por vez; a geração de imagem também é pesada. Desenhado na internet, não espera
  const found = cloudImage.target({ photo: Boolean(photoPath), model: imageModel });
  const result = await enqueueMedia(async () => {
    try {
      if (!found) await comfyClient.assertAvailable(); // antes de gastar a IA num meme que não vai sair
      const sysPrompt = prompts.system(photoPath ? 'meme-foto' : 'meme');
      const raw = await askAI(`Tema solicitado no grupo: "${tema}"`, { systemPrompt: sysPrompt });
      const { caption, prompt } = parseMemeAI(raw, tema);
      if (photoPath && isIntimatePrompt(prompt)) {
        console.log(`🙅 !Meme com foto recusado para ${userName}: a IA escreveu uma edição íntima`);
        tasks.refuse('edição íntima de foto');
        return { refused: true };
      }
      const imagePath = trackTempFile(msg, path.join(
        config.comfyui.outputDir,
        `meme-${Date.now()}-${Math.floor(Math.random() * 1e6)}.png`
      ));
      await cloudImage.make({ found, prompt, outputPath: imagePath, photoPath, model: imageModel });
      // queima a legenda NA imagem (estilo meme). Se falhar, segue sem texto
      try {
        await memeCaption.burnCaption(imagePath, caption);
      } catch (e) {
        console.log(`⚠️  !Meme: falha ao queimar a legenda na imagem (${e.message}) — envio sem texto`);
      }
      consumeQuota(msg);
      console.log(`✅ Meme do "${tema}"${photoPath ? ' (baseado na foto)' : ''} pronto para ${userName} (${quotaStatusText(msg)})`);
      return { caption, imagePath };
    } catch (err) {
      console.error(`❌ Falha no !Meme para ${userName}: ${err.message}`);
      return err.code === 'COMFY_OFFLINE' ? { offline: true } : null;
    }
  }, { cloud: Boolean(found) });

  if (result && result.refused) {
    tasks.refuse('pedido íntimo com foto');
    await replyWithMention(msg, intimateRefusal(userName));
    return;
  }
  if (result && result.offline) {
    await replyWithMention(msg, comfyOfflineMessage(userName));
    return;
  }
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
    await deliver(chat, 'enviar o meme', () => chat.sendMessage(media));
    await gallery.keep(result.imagePath, 'meme'); // cópia para a galeria do painel (se ligada)
  } catch (err) {
    console.error(`❌ Falha ao enviar a imagem do meme: ${err.message}`);
    await replyWithMention(
      msg,
      `😅 ${userName}, o meme saiu do forno mas o ${appName(msg)} recusou a entrega... tenta de novo em instantes!`
    );
  }
}

/**
 * 🏷️ !Figurinha / !Sticker:
 * - Com foto anexada/respondida: redimensiona (512x512) + legenda opcional e envia como sticker (grátis, sem cota).
 * - Só com texto: IA escreve legenda+prompt → ComfyUI desenha → 512x512 + legenda → envia como sticker (consome cota).
 */
async function handleFigurinha(msg, userName, chat, arg, sender, photoPath = null, imageModel = null) {
  const stickerPath = trackTempFile(msg, path.join(
    config.comfyui.outputDir,
    `sticker-${Date.now()}-${Math.floor(Math.random() * 1e6)}.png`
  ));

  // Modo rápido e grátis: foto já enviada (com ou sem texto em cima)
  if (photoPath) {
    try {
      await sticker.prepareSticker({ inputPath: photoPath, outputPath: stickerPath, caption: arg });
      const media = MessageMedia.fromFilePath(stickerPath);
      await deliver(chat, 'enviar a figurinha', () =>
        chat.sendMessage(media, {
          sendMediaAsSticker: true,
          stickerName: 'Bot Zoeira',
          stickerAuthor: 'WhatsApp Bot',
        })
      );
      await gallery.keep(stickerPath, 'figurinha');
    } catch (err) {
      console.error(`❌ Falha no !Figurinha (foto) para ${userName}: ${err.message}`);
      await replyWithMention(
        msg,
        `😔 ${userName}, deu ruim ao montar a figurinha com essa imagem.`
      );
    }
    return;
  }

  // Modo IA + ComfyUI: gera arte + legenda do zero e converte em sticker
  if (await refuseNoQuota(msg, userName)) return;

  await msg.reply(`🏷️ ${userName}, desenhando sua figurinha...`);
  await chat.sendStateTyping().catch(() => {});

  const found = cloudImage.target({ model: imageModel });
  const result = await enqueueMedia(async () => {
    try {
      if (!found) await comfyClient.assertAvailable();
      const raw = await askAI(`Tema solicitado no grupo: "${arg}"`, { systemPrompt: prompts.system('meme') });
      const { caption, prompt } = parseMemeAI(raw, arg);
      const rawImagePath = trackTempFile(msg, path.join(
        config.comfyui.outputDir,
        `meme-${Date.now()}-${Math.floor(Math.random() * 1e6)}.png`
      ));
      await cloudImage.make({ found, prompt, outputPath: rawImagePath, model: imageModel, square: true });
      await sticker.prepareSticker({ inputPath: rawImagePath, outputPath: stickerPath, caption });
      consumeQuota(msg);
      console.log(`✅ Figurinha do "${arg}" pronta para ${userName} (${quotaStatusText(msg)})`);
      return { stickerPath };
    } catch (err) {
      console.error(`❌ Falha no !Figurinha para ${userName}: ${err.message}`);
      return err.code === 'COMFY_OFFLINE' ? { offline: true } : null;
    }
  }, { cloud: Boolean(found) });

  if (result && result.offline) {
    await replyWithMention(msg, comfyOfflineMessage(userName));
    return;
  }
  if (!result) {
    await replyWithMention(
      msg,
      `🏷️ ${userName}, não consegui gerar a figurinha agora (IA ou ComfyUI indisponível). Sua cota NÃO foi consumida.`
    );
    return;
  }

  try {
    const media = MessageMedia.fromFilePath(result.stickerPath);
    await deliver(chat, 'enviar a figurinha', () =>
      chat.sendMessage(media, {
        sendMediaAsSticker: true,
        stickerName: 'Bot Zoeira',
        stickerAuthor: 'WhatsApp Bot',
      })
    );
    await gallery.keep(result.stickerPath, 'figurinha');
  } catch (err) {
    console.error(`❌ Falha ao enviar a figurinha: ${err.message}`);
    await replyWithMention(
      msg,
      `😅 ${userName}, a figurinha ficou pronta mas o ${appName(msg)} recusou o envio.`
    );
  }
}

// Regra demais prendia a IA: com uma lista longa de proibições, até o melhor modelo entregava letra
// morna. Este dá o ofício (premissa, virada, gancho) e deixa a música por conta dela. Duas coisas
// não saem daqui: "entenda o apelido e a gíria" e "não cole a frase do pedido na letra".
const MUSICA_SYSTEM_PROMPT = String.raw`Você é um letrista brasileiro de primeira, daqueles que fazem a mesa inteira do bar chorar de rir e pedir para tocar de novo. Escreve músicas sob encomenda para um grupo de amigos adultos que vive se zoando. O pedido que chega é o assunto; a música é sua.

ANTES DE ESCREVER, pense com calma:
- Quem é a pessoa e o que o pedido diz dela? O nome pode ser um apelido que parece palavra comum (em "Testa pescador mentiroso", Testa é um homem). Leia as gírias no sentido da rua, sem suavizar: "comedor" ou "pegador" de alguém = vai para a cama com essas pessoas; "gigolô" = sustentado pelas mulheres com quem sai; "corno manso" = traído que sabe e aceita.
- Imagine pelo menos quatro situações bem diferentes para a piada e fique com a mais engraçada que dê para contar em uma frase a um amigo, no bar, sem explicar nada. Se precisa de explicação, é a errada.
- A música conta UMA situação, na ordem em que aconteceu: como começou, como piorou e no que deu. Nada de pular no tempo nem de trocar de assunto a cada verso. O final é a consequência mais engraçada do que já foi contado.
- Ache o refrão cedo: uma frase simples, que o grupo vai repetir por semanas para zoar a pessoa.
- Depois de escrever, ouça a letra como quem está no bar, uma vez só e com barulho. Reescreva todo verso que não se entende na hora, que está ali só para rimar ou que explica a piada.

O QUE FAZ A LETRA SER BOA
- Clara de ouvido: frases curtas, na ordem normal da fala (quem fez, o que fez). Uma frase dura um ou dois versos, e dá sempre para saber de quem se fala. Um fato novo a cada dois versos, no máximo.
- Detalhe verdadeiro da vida brasileira, em vez de sentimento ou resumo. Um detalhe bom por estrofe basta; empilhar nomes, preços e objetos confunde.
- Português falado, com palavras de todo dia. Duplo sentido, malícia e palavrão são bem-vindos quando melhoram o verso.
- O jeito do gênero pedido: o vocabulário, a pose e o drama dele fazem parte da piada.
- Fidelidade: a pessoa do pedido fazendo o que o pedido diz. Não cole a frase do pedido na letra; só um slogan que mandem cantar entra igual.
- Se o pedido citar música ou artista famoso, use só o clima: a letra é sempre nova.

FORMA, para o cantor não engolir palavra
- [Verse] de 4 versos, [Chorus] de 4 versos, [Verse 2] de 4 a 8 versos, e o [Chorus] repetido igual.
- Cada verso tem de 6 a 10 sílabas, contadas como se canta, e os versos da mesma estrofe têm quase o mesmo tamanho. O refrão tem versos de 4 a 8 sílabas, com o gancho repetido.
- Palavras fáceis de cantar: nada de sigla, número em algarismo, travessão, nem duas palavras difíceis de pronunciar seguidas.
- O 2º e o 4º verso de cada quadra rimam, com palavras diferentes. O sentido vem antes da rima: se a rima entorta a frase, troque a rima.

Responda SOMENTE com JSON válido, sem markdown: {"ideia":"a premissa e a virada, em uma ou duas frases","title":"...","lyrics":"[Verse]\n...\n[Chorus]\n...\n[Verse 2]\n...\n[Chorus]\n..."}`;

const JINGLE_SYSTEM_PROMPT =
  'Você é um publicitário brasileiro especialista em jingles de rádio e TV super chicletes (com humor ácido quando combinar). ' +
  'Crie um JINGLE CURTO (~22 segundos) em português do Brasil.\n' +
  'Responda SOMENTE com JSON válido (sem markdown, sem cercas) no formato: {"title":"...","lyrics":"..."}\n' +
  'REGRAS DO JINGLE:\n' +
  '1. ACENTUAÇÃO CORRETA em português.\n' +
  '2. CURTÍSSIMO E MARCANTE: exatamente 4 a 6 linhas curtas no total (4 a 7 palavras por linha), usando apenas [Chorus].\n' +
  '3. SLOGAN CHICLETE: cite claramente o nome/produto/pessoa pedido, com rima fácil e repetição do gancho final para grudar na cabeça. ' +
  'Use os detalhes do pedido (nome, apelido, cidade, cargo, slogan): se ele trouxer um slogan, ele é o gancho do jingle.\n' +
  '4. Frases com sentido completo e ordem natural do português; nada de palavra só para rimar.\n' +
  '5. EXEMPLO DE FORMATO (não copie as palavras):\n' +
  '"[Chorus]\\nFurou o pneu na madrugada?\\nNão fica parado na estrada!\\nBorracharia do Zé resolve já\\nBorracharia do Zé, pode chamar!"';

/**
 * 🎵 !Musica [hq|rapido] [estilo] [tema ou @pessoa]
 * - Se passar tema: compõe sobre o tema.
 * - Se não passar tema (ou só passar @pessoa): usa as mensagens de hoje da pessoa (ou do grupo).
 */
async function handleMusica(msg, userName, chat, rawArg, sender) {
  if (await refuseNoQuota(msg, userName)) return;

  const { model: musicModel, rest: cleanedArg } = extractModelPrefix(rawArg, MUSIC_SHORTCUTS);
  const effectiveMusicModel = musica.resolveMusicModel(musicModel);
  const parsedStyle = musica.parseStyleAndTheme(cleanedArg);
  const { theme } = parsedStyle;
  // null = o estilo não veio no começo/fim do pedido: a IA escolhe dentro da fila, lendo o pedido
  // inteiro ("faça um jingle...", artistas citados). Antes era sorteado.
  let style = parsedStyle.style;
  const mentionJids = getMentionedIds(msg);
  // só menções (@fulano @ciclano); escrita sem (@\S+\s*)+, que travava o bot com muitos "@" seguidos
  const onlyMentionInTheme = theme && /^@\S+(?:\s+@\S+)*\s*$/.test(theme);

  let pedidoTexto = ''; // o que a letra deve contar (o estilo entra depois de escolhido)
  let styleRequest = ''; // texto usado para escolher o estilo
  let avisoFonte = '';
  const groupMessages = !theme || Boolean(onlyMentionInTheme); // a letra sai do que o grupo conversou hoje

  if (groupMessages) {
    if (!style) style = musica.randomStyle();
    const { msgs } = await readGroupToday(chat, msg);
    const targetJid = mentionJids[0] || sender;
    const personMsgs = msgs.filter((m) => m.texto && stripDevice(m.autor) === targetJid);

    if (personMsgs.length) {
      const targetNome = personMsgs[personMsgs.length - 1].nome || userName;
      const sample = personMsgs.slice(-25).map((m) => `- ${m.texto.slice(0, 160)}`).join('\n');
      pedidoTexto =
        `Alvo da música: ${targetNome}\n` +
        `Baseie a letra nas coisas que ${targetNome} falou hoje no grupo:\n${sample}`;
      avisoFonte = `sobre o dia de ${targetNome}`;
    } else if (!mentionJids.length && msgs.length) {
      const sample = msgs.slice(-25).map((m) => `- ${m.nome}: ${m.texto.slice(0, 140)}`).join('\n');
      pedidoTexto =
        `Quem pediu (${userName}) não falou nada hoje, então faça a música zoando a conversa de hoje do grupo (e a preguiça de ${userName}):\n${sample}`;
      avisoFonte = 'sobre o grupo hoje';
    } else {
      await replyWithMention(
        msg,
        `🎵 ${userName}, ninguém falou nada hoje por aqui ainda. Me dá um tema: *${config.musicaCommand} ${style} <tema>*`
      );
      return;
    }
  } else {
    // Troca @123456789 (LID) pelo nome legível
    const cleanTheme = await resolveMentionNames(msg, theme);
    pedidoTexto = `Pedido do usuário (o assunto da música): ${cleanTheme}`;
    styleRequest = cleanTheme;
    avisoFonte = style ? `no estilo ${style}` : 'no estilo que combina com o pedido';
  }

  // cantada na internet, não espera a fila da GPU (a letra ainda pode esperar, se for da IA local)
  const found = cloudMusic.target({ model: musicModel, groupMessages });
  const modoTexto = effectiveMusicModel === 'minimax' && !found ? ' (MiniMax HQ — pode levar um pouco mais)' : '';
  await deliver(msg, 'responder', () =>
    msg.reply(`🎵 ${userName}, compondo e gravando sua música (${avisoFonte})${modoTexto}...`)
  );
  await chat.sendStateTyping().catch(() => {});

  const result = await enqueueMedia(async () => {
    try {
      if (!found) await comfyClient.assertAvailable(); // a letra leva minutos: não escreve se não dá pra cantar
      if (!style) {
        style = await musica.inferStyle(styleRequest);
        console.log(`🎵 !Musica: estilo escolhido pela IA a partir do pedido: ${style}`);
      }
      const styleProfile = musica.getStyleProfile(style);
      const done = { chatId: chat.id && chat.id._serialized, request: styleRequest };
      const contextoPrompt =
        `Estilo musical: ${style}\n` + `Guia do estilo "${style}": ${styleProfile.lyricGuide}\n` +
        musica.lyricLengthHint(styleProfile) + pedidoTexto + (groupMessages ? '' : letrasFeitas.alreadyDone(done));
      const sysPrompt = prompts.system(styleProfile.isJingle ? 'jingle' : 'musica');
      const song = await writeLyrics({
        question: contextoPrompt,
        systemPrompt: sysPrompt,
        request: pedidoTexto,
        style,
        theme: theme || userName,
        isJingle: Boolean(styleProfile.isJingle),
        groupMessages,
      });
      const made = await cloudMusic.make({ found, song, profile: styleProfile, model: effectiveMusicModel });
      const audioPath = trackTempFile(msg, made.audioPath);
      if (!groupMessages) letrasFeitas.remember({ ...done, song }); // a letra da conversa do grupo não fica guardada
      consumeQuota(msg);
      console.log(`✅ Música "${song.title}" (${style}/${made.model}) pronta para ${userName} (${quotaStatusText(msg)})`);
      return { song, audioPath };
    } catch (err) {
      console.error(`❌ Falha no !Musica para ${userName}: ${err.message}`);
      return err.code === 'COMFY_OFFLINE' ? { offline: true } : null;
    }
  }, { cloud: Boolean(found) });

  if (result && result.offline) {
    await replyWithMention(msg, comfyOfflineMessage(userName));
    return;
  }
  if (!result) {
    await replyWithMention(
      msg,
      `🎵 ${userName}, o estúdio pegou fogo (IA ou ComfyUI indisponível). Sua cota NÃO foi consumida.`
    );
    return;
  }

  try {
    const media = MessageMedia.fromFilePath(result.audioPath);
    await deliver(chat, 'enviar a música', () => chat.sendMessage(media));
    await gallery.keep(result.audioPath, 'musica', { title: result.song && result.song.title });
    await deliver(chat, 'enviar a letra', () =>
      chat.sendMessage(`🎵 *${result.song.title}* _(${style})_\n\n${result.song.lyrics}`)
    );
  } catch (err) {
    console.error(`❌ Falha ao enviar a música: ${err.message}`);
    await replyWithMention(
      msg,
      `😅 ${userName}, gravei a música mas o ${appName(msg)} recusou o envio.`
    );
  }
}

const VIDEO_SYSTEM_PROMPT =
  'You write prompts for the Wan 2.2 text-to-video model. ' +
  'Convert the user request (which may be in Portuguese) into ONE concise, vivid English video prompt (max 60 words). ' +
  'Keep every person, animal, object and place of the request, and add nothing that changes the scene or the joke. ' +
  'In this order: the main subject and how it looks, ONE clear action that fits the video duration given in the request, the place, ' +
  'ONE camera movement that matches the action (e.g., slow tracking shot, handheld pan), lighting and style. ' +
  'Output ONLY the English prompt text: no label, no quotes, no markdown, no explanations, and no mention of the duration in seconds.';

// 📸 !Video com foto: o vídeo COMEÇA na foto (Wan 2.2 TI2V 5B). A IA não vê a foto,
// então descreve só o que ACONTECE com quem já está nela — sem inventar aparência.

// Foto → vídeo em 2 etapas: (1) "edit" muda a foto com FLUX 3 Klein (roupa, objetos, cenário),
// (2) "motion" é o prompt do Wan 2.2, que só anima o que JÁ está na foto.
const VIDEO_FROM_PHOTO_SYSTEM_PROMPT =
  'You plan a 2-step pipeline that turns a photo sent by the user into a short video. ' +
  'You cannot see the photo. The user request may be in Portuguese.\n' +
  'STEP 1 "edit": an English image-editing instruction applied to the photo BEFORE animating. ' +
  'The video model can only animate what is already in the photo, so EVERY visual change asked by the user goes here: ' +
  'clothes, accessories, objects to hold or add, hair, background, setting or location, weather, time of day, art style. ' +
  'Write it as a direct instruction (e.g., "Dress the man in ..."). Change ONLY what the user asked; do not invent other changes ' +
  '(e.g., do not change clothes when only the place was asked). Keep the request\'s intent, including the theme of a party or place. ' +
  'Describe visually anything an image model may not know by name (a famous place: what it looks like). ' +
  'For a football club jersey, describe its real colors and pattern; for these clubs use exactly: ' +
  CLUB_JERSEYS +
  ' For other clubs describe colors only if you are sure. ' +
  'End it with "Keep the faces, identity, body shape and pose of the people exactly the same." ' +
  'If the request asks ONLY for actions or motion, use "". ' +
  'Never write an edit that removes clothes, adds nudity or sexual content, or shows injuries; use "" instead.\n' +
  'STEP 2 "motion": ONE concise English prompt (max 50 words) for the video model describing the action and motion that fit the video duration given in the request, ' +
  'plus a simple camera movement. Refer to people generically (e.g., "the man", "the two people") and you may mention what the edit added ' +
  '(e.g., "the man in the striped jersey"). Do NOT add new characters. End with "keeping their exact faces and appearance". ' +
  'If the request is sexual or asks to undress someone, answer {"edit": "", "motion": ""}.\n' +
  'Output ONLY a JSON object, no markdown: {"edit": "...", "motion": "..."}';

// ⏱️ Vídeo acima de 5s: dois trechos emendados (media/video.js), cada um com o seu prompt. Entra
// depois do prompt em vigor e fica fora do painel, porque o código lê este formato.
const LONG_VIDEO_RULES =
  '\n\nThis video is one continuous shot made of TWO consecutive parts of equal length, generated one after the other. ' +
  'Split the requested action in time order. The second part continues exactly where the first one ended and never repeats or restarts it; ' +
  'if the request has a single action, the second part shows how it develops or ends. ' +
  'Each prompt is read alone, so the second one describes again the same subject, place, light, style and camera. ';
const LONG_VIDEO_TEXT = 'Output the prompt of the first part, then a line with only ---, then the prompt of the second part, and nothing else.';
const LONG_VIDEO_JSON = 'Output the same JSON with one more field: "motion" is the first part and "next" is the motion of the second part (same rules as "motion").';

/** "parte 1 --- parte 2" → [parte 1, parte 2]; sem a divisão, a parte 2 fica vazia. */
function splitVideoParts(raw) {
  const clean = (s) => String(s || '').replace(/^["'\s]+|["'\s]+$/g, '').trim();
  const [first, ...rest] = String(raw || '').split(/^\s*-{3,}\s*$/m).map(clean).filter(Boolean);
  return [first || '', rest[0] || ''];
}

/** Lê o JSON {edit, motion} da IA; se ela responder fora do formato, usa o texto todo como movimento. */
function parsePhotoVideoPlan(raw) {
  const text = String(raw || '').trim();
  const match = text.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const plan = JSON.parse(match[0]);
      return {
        edit: String(plan.edit || '').trim(),
        motion: String(plan.motion || '').trim(),
        next: String(plan.next || '').trim(), // só no vídeo de dois trechos
      };
    } catch {
      /* cai no texto puro abaixo */
    }
  }
  return { edit: '', motion: text.replace(/^["'\s]+|["'\s]+$/g, ''), next: '' };
}

// ===== Os prompts acima são os padrões: o painel edita, e os comandos leem o texto em vigor =====
// (prompts.system) a cada pedido. `json` = campos que o código lê da resposta; `ask` = as opções de
// askAI que o comando usa, repetidas no "Testar" do painel.
prompts.define('meme', {
  label: '!Meme e !Figurinha',
  group: 'Mídia',
  help: 'Sem foto. "caption" vira a legenda da imagem e "prompt" (em inglês) vai para o gerador de imagem.',
  json: ['caption', 'prompt'],
  sample: 'Tema solicitado no grupo: "o Bruno chegando no churrasco só com um saco de gelo"',
  persona: true,
  text: MEME_SYSTEM_PROMPT,
});
prompts.define('meme-foto', {
  label: '!Meme com foto',
  group: 'Mídia',
  help: 'Com foto de uma pessoa. "prompt" é a instrução de edição da foto, em inglês.',
  json: ['caption', 'prompt'],
  sample: 'Tema solicitado no grupo: "astronauta na Lua segurando a bandeira do Brasil"',
  persona: true,
  text: MEME_SYSTEM_PROMPT_PHOTO,
});
prompts.define('musica', {
  label: '!Musica',
  group: 'Mídia',
  help: 'Recebe o estilo, o guia do estilo e o pedido. "ideia" é onde a IA entende o pedido antes de escrever (não aparece no grupo). "lyrics" usa as marcações [Verse] e [Chorus], que o gerador de música canta.',
  json: ['title', 'lyrics'],
  sample:
    'Estilo musical: forro\n' +
    `Guia do estilo "forro": ${musica.getStyleProfile('forro').lyricGuide}\n` +
    'Pedido do usuário (o assunto da música): o churrasco do Bruno que nunca sai do papel',
  ask: { maxTokens: 8192, maxRetries: 0, reasoningEffort: 'high', search: false },
  text: MUSICA_SYSTEM_PROMPT,
});
prompts.define('jingle', {
  label: '!Musica jingle',
  group: 'Mídia',
  help: 'O mesmo, quando o estilo é jingle (~22 s): só [Chorus], 4 a 6 linhas.',
  json: ['title', 'lyrics'],
  sample:
    'Estilo musical: jingle\n' +
    `Guia do estilo "jingle": ${musica.getStyleProfile('jingle').lyricGuide}\n` +
    'Pedido do usuário (o assunto da música): Borracharia do Zé, aberta 24 horas',
  ask: { maxTokens: 8192, maxRetries: 0, reasoningEffort: 'low' },
  text: JINGLE_SYSTEM_PROMPT,
});
prompts.define('video', {
  label: '!Video',
  group: 'Mídia',
  help: 'Sem foto. Transforma o pedido num prompt em inglês para o Wan 2.2; a resposta é só esse texto.',
  sample: 'Cena pedida: "um gato de óculos escuros surfando uma onda gigante"\nDuração do vídeo: 5 segundos',
  ask: { reasoningEffort: 'low', maxTokens: 600, cite: false },
  text: VIDEO_SYSTEM_PROMPT,
});
prompts.define('video-foto', {
  label: '!Video com foto',
  group: 'Mídia',
  help: '"edit" muda a foto antes de animar (roupa, cenário) e "motion" é o movimento do vídeo, os dois em inglês.',
  json: ['edit', 'motion'],
  sample: 'Pedido: "coloca ele com a camisa do Flamengo comemorando um gol no Maracanã"\nDuração do vídeo: 5 segundos',
  ask: { reasoningEffort: 'low', maxTokens: 800 },
  text: VIDEO_FROM_PHOTO_SYSTEM_PROMPT,
});

const PHOTO_VIDEO_DEFAULT_PROMPT =
  'The photo comes to life with natural, subtle motion: people breathe, blink and move slightly, ' +
  'gentle slow camera push-in, keeping their exact faces and appearance';

/**
 * 🎬 !Video [10s] [hq|rapido] [horizontal|vertical] <cena>  (+ foto opcional, anexada ou respondida)
 * Sem foto: texto → vídeo, Wan 2.2 14B (Lightning 4 passos ~1m, ou 20 passos ~7m).
 * Com foto: o vídeo começa na foto — Wan 2.2 I2V 14B se instalado (rápido 4 passos / hq 20),
 * senão TI2V 5B (~1m rápido / ~3m hq); tamanho segue a proporção da foto.
 * Pedido que muda a foto (roupa, cenário...): a IA gera {edit, motion}; o FLUX 3 Klein edita antes de animar.
 * Acima de 5s: dois trechos emendados, com um prompt para cada um; leva o dobro do tempo.
 */
async function handleVideo(msg, userName, chat, { prompt, fastMode, width, height, orientation, durationSec, chosen = false, photoPath = null }) {
  if (photoPath && isIntimateRequest(prompt)) {
    console.log(`🙅 !Video com foto recusado para ${userName}: pedido íntimo`);
    tasks.refuse('pedido íntimo com foto');
    await replyWithMention(msg, intimateRefusal(userName));
    return;
  }
  if (await refuseNoQuota(msg, userName)) return;

  // feito na internet: um clipe só, da duração pedida, sem esperar a fila da GPU
  const found = cloudVideo.target({ photo: Boolean(photoPath), chosen });
  let long = !found && durationSec > video.MAX_SINGLE_SEC;
  if (long && !(await video.canExtend({ fromPhoto: !!photoPath }))) {
    console.warn(`⚠️  !Video de ${durationSec}s precisa do Wan 2.2 I2V 14B: gerando ${video.MAX_SINGLE_SEC}s`);
    long = false;
    durationSec = video.MAX_SINGLE_SEC;
  }
  // Foto: 14B se instalado no ComfyUI, senão 5B (VIDEO_PHOTO_MODEL)
  const photoModel = photoPath && !found ? (long ? '14b' : await video.resolvePhotoModel()) : null;
  // Tempos medidos na RTX 4090 para 5s: rápido ~1 min; hq: texto 14B ~7, foto 14B ~6, foto 5B ~3.
  // O tempo cresce com a duração (medido no rápido: 8s em 80s e 10s em 104s)
  const baseMin = fastMode ? 1 : !photoPath ? 7 : photoModel === '14b' ? 6 : 3;
  const etaMin = found ? 2 : Math.ceil((baseMin * durationSec) / 5);
  const modeText = found
    ? `${photoPath ? 'animando sua foto ' : ''}pelo ${aiServices.info(found.service).name}`
    : photoPath
    ? `animando sua foto${fastMode ? '' : ' em qualidade'}`
    : `modo ${fastMode ? 'rápido' : 'qualidade'}, ${width}x${height}`;
  await deliver(msg, 'responder', () =>
    msg.reply(`🎬 ${userName}, gerando vídeo de ${durationSec}s (${modeText}, ~${etaMin} min)... segura a ansiedade que já mando!`)
  );
  await chat.sendStateTyping().catch(() => {});

  const result = await enqueueMedia(async () => {
    try {
      if (!found) await comfyClient.assertAvailable();
      let videoPrompt;
      let nextPrompt = ''; // o que acontece no 2º trecho
      let editPrompt = '';
      const durationText = `Duração do vídeo: ${durationSec} segundos`;
      if (photoPath && !prompt) {
        // Foto sem texto: só dá vida à foto, sem inventar ação
        videoPrompt = PHOTO_VIDEO_DEFAULT_PROMPT;
      } else if (photoPath) {
        const plan = parsePhotoVideoPlan(
          await askAI(`Pedido: "${prompt}"\n${durationText}`, {
            systemPrompt: prompts.system('video-foto') + (long ? LONG_VIDEO_RULES + LONG_VIDEO_JSON : ''),
            reasoningEffort: 'low',
            maxTokens: long ? 1200 : 800,
          })
        );
        editPrompt = plan.edit;
        videoPrompt = plan.motion;
        nextPrompt = long ? plan.next : '';
        if ([editPrompt, videoPrompt, nextPrompt].some(isIntimatePrompt)) {
          console.log(`🙅 !Video com foto recusado para ${userName}: a IA escreveu uma edição íntima`);
          tasks.refuse('edição íntima de foto');
          return { refused: true };
        }
        if (!videoPrompt || videoPrompt.length < 10) {
          // IA recusou (pedido sexual) ou respondeu fora do formato: só dá vida à foto
          editPrompt = '';
          nextPrompt = '';
          videoPrompt = PHOTO_VIDEO_DEFAULT_PROMPT;
        }
        console.log(`🎬 !Video com foto | edição: ${editPrompt || '(nenhuma)'} | movimento: ${videoPrompt}${nextPrompt ? ` | depois: ${nextPrompt}` : ''}`);
      } else {
        const answer = await askAI(`Cena pedida: "${prompt}"\n${durationText}`, {
          systemPrompt: prompts.system('video') + (long ? LONG_VIDEO_RULES + LONG_VIDEO_TEXT : ''),
          reasoningEffort: 'low',
          maxTokens: long ? 1000 : 600,
        });
        if (long) [videoPrompt, nextPrompt] = splitVideoParts(answer);
        else videoPrompt = String(answer || '').replace(/^["'\s]+|["'\s]+$/g, '').trim();
        if (!videoPrompt || videoPrompt.length < 10) {
          videoPrompt = `cinematic dynamic motion scene: ${prompt}, smooth camera movement, natural lighting, high detail`;
        }
        console.log(`🎬 !Video | cena: ${videoPrompt}${nextPrompt ? ` | depois: ${nextPrompt}` : ''}`);
      }
      const out = await cloudVideo.make({
        found,
        orientation,
        local: { prompt: videoPrompt, nextPrompt, durationSec, fastMode, width, height, imagePath: photoPath, editPrompt, photoModel },
      });
      trackTempFile(msg, out.videoPath);
      consumeQuota(msg);
      console.log(
        `✅ Vídeo${photoPath ? ` da foto [${out.model || out.photoModel}${out.edited ? ', editada' : ''}]` : ''} (${out.service ? out.model : fastMode ? 'rapido' : 'hq'}, ${out.elapsedSec}s) pronto para ${userName} (${quotaStatusText(msg)})`
      );
      return out;
    } catch (err) {
      console.error(`❌ Falha no !Video para ${userName}: ${err.message}`);
      return err.code === 'COMFY_OFFLINE' ? { offline: true } : null;
    }
  }, { cloud: Boolean(found) });

  if (result && result.refused) {
    tasks.refuse('pedido íntimo com foto');
    await replyWithMention(msg, intimateRefusal(userName));
    return;
  }
  if (result && result.offline) {
    await replyWithMention(msg, comfyOfflineMessage(userName));
    return;
  }
  if (!result) {
    await replyWithMention(
      msg,
      `🎬 ${userName}, deu ruim na filmagem (IA ou ComfyUI indisponível). Sua cota NÃO foi consumida.`
    );
    return;
  }

  const photoTag = result.edited ? 'foto editada, ' : result.fromPhoto ? 'da foto, ' : '';
  const modeTag = `${photoTag}${result.service || (result.fastMode ? 'rápido' : 'hq')}`;
  const caption = `🎬 *${userName}*: ${prompt || 'foto animada'} _(${modeTag}, ${result.elapsedSec}s)_`;
  const media = MessageMedia.fromFilePath(result.videoPath);

  // Se a aba do WhatsApp Web morrer, o deliver reinicia o cliente (sessão salva) e reenvia.
  // page.reload() não serve: o reload passa pelo próprio frame morto e falha igual.
  try {
    await deliver(chat, 'enviar o vídeo', () => chat.sendMessage(media, { caption }));
    await gallery.keep(result.videoPath, 'video');
    return;
  } catch (err) {
    console.error(`❌ Falha ao enviar o vídeo: ${err.message}`);
  }

  // Fallback: manda o MP4 como documento (pula o preparo de prévia do vídeo no navegador)
  try {
    console.log('📎 Tentando enviar o vídeo como documento (.mp4)...');
    await deliver(chat, 'enviar o vídeo como documento', () =>
      chat.sendMessage(media, { caption, sendMediaAsDocument: true })
    );
    await gallery.keep(result.videoPath, 'video');
    return;
  } catch (docErr) {
    console.error(`❌ Falha também como documento: ${docErr.message}`);
  }

  await replyWithMention(
    msg,
    `😅 ${userName}, gerei o vídeo (${path.basename(result.videoPath)}) mas o ${appName(msg)} recusou o envio.`
  ).catch(() => {});
}

/** Pedido de imagem/vídeo/música com o PC do ComfyUI fora do ar (checado antes de gastar a IA). */
function comfyOfflineMessage(userName) {
  return (
    `🔌 ${userName}, o PC que gera imagem, vídeo e música está desligado ou fora da rede agora. ` +
    `Tenta mais tarde — sua cota NÃO foi consumida.`
  );
}

// ===== Comandos deste módulo (a ordem geral fica em commands/index.js) =====
const commands = [
  // ===== !Meme <tema> — IA escreve a piada + prompt; ComfyUI desenha a imagem (IA local, consome cota) =====
  {
    name: 'meme',
    match: (lower) => lower === config.memeCommand || lower.startsWith(config.memeCommand + ' '),
    async run(ctx) {
      const { msg, text, chat, userName, chatName } = ctx;
      if (await refuseBlocked(ctx, 'meme', config.memeCommand)) return;
      const rawArg = text.slice(config.memeCommand.length).trim();
      const { model: imageModel, rest: tema } = extractModelPrefix(rawArg, IMAGE_SHORTCUTS);

      // 📸 Foto anexada (ou respondida/quoted) no comando → vira a BASE do meme (img2img)
      const photoPath = await downloadCommandImage(msg, '!Meme', { forComfy: true });

      if (!tema && !photoPath) {
        await replyWithMention(
          msg,
          `🎨 ${userName}, manda assim: ${config.memeCommand} <tema> (ou anexa/responde uma FOTO!)\n` +
            `Atalho rápido: *${config.memeCommand} rapido <tema>* (FLUX 3 Klein)\nEx.: ${config.memeCommand} dia de segunda-feira`
        );
        return;
      }
      // @menções chegam como número: troca pelo nome antes de mandar para a IA
      const temaEfetivo = (await resolveMentionNames(msg, tema)) || 'a foto que mandaram';
      console.log(`🤖 [${chatName}] ${userName}: ${config.memeCommand} ${temaEfetivo}${photoPath ? ' (com foto)' : ''}${imageModel ? ` [${imageModel}]` : ''}`);
      await handleMeme(msg, userName, chat, temaEfetivo, senderId(msg), photoPath, imageModel);
    },
  },
  // ===== !Figurinha / !Sticker — foto (+ legenda opcional) vira sticker grátis; só texto gera via IA + ComfyUI =====
  {
    name: 'figurinha',
    match: (lower) => lower === config.figurinhaCommand || lower.startsWith(config.figurinhaCommand + ' ') || lower === '!sticker' || lower.startsWith('!sticker '),
    async run(ctx) {
      const { msg, text, lower, chat, userName, chatName } = ctx;
      if (await refuseBlocked(ctx, 'figurinha', config.figurinhaCommand)) return;
      const matchedCmd = lower.startsWith('!sticker') ? '!sticker' : config.figurinhaCommand;
      const rawArg = text.slice(matchedCmd.length).trim();
      const photoPath = await downloadCommandImage(msg, '!Figurinha');
      const extracted = photoPath ? { model: null, rest: rawArg } : extractModelPrefix(rawArg, IMAGE_SHORTCUTS);
      const arg = await resolveMentionNames(msg, extracted.rest);
      const imageModel = extracted.model;

      if (!arg && !photoPath) {
        await replyWithMention(
          msg,
          `🏷️ ${userName}, anexa/responde uma foto com *${config.figurinhaCommand}* (opcional: texto em cima), ou manda *${config.figurinhaCommand} <tema>* pra eu criar uma do zero.`
        );
        return;
      }

      console.log(`🏷️ [${chatName}] ${userName}: ${matchedCmd}${arg ? ' ' + arg : ''}${photoPath ? ' (com foto)' : ''}${imageModel ? ` [${imageModel}]` : ''}`);
      await handleFigurinha(msg, userName, chat, arg, senderId(msg), photoPath, imageModel);
    },
  },
  // ===== !Musica / !Música — IA compõe letra + ACE-Step 1.5 (ComfyUI) canta em MP3 =====
  {
    name: 'musica',
    match: (lower) => lower === config.musicaCommand || lower.startsWith(config.musicaCommand + ' ') || lower === '!música' || lower.startsWith('!música '),
    async run(ctx) {
      const { msg, text, lower, chat, userName, chatName } = ctx;
      if (await refuseBlocked(ctx, 'musica', config.musicaCommand)) return;
      const matchedCmd = lower.startsWith('!música') ? '!música' : config.musicaCommand;
      const rawArg = text.slice(matchedCmd.length).trim();
      console.log(`🎵 [${chatName}] ${userName}: ${matchedCmd}${rawArg ? ' ' + rawArg : ''}`);
      await handleMusica(msg, userName, chat, rawArg, senderId(msg));
    },
  },
  // ===== !Video / !Vídeo — Wan 2.2 14B (ComfyUI) gera MP4 a partir de descrição =====
  {
    name: 'video',
    match: (lower) => lower === config.videoCommand || lower.startsWith(config.videoCommand + ' ') || lower === '!vídeo' || lower.startsWith('!vídeo '),
    async run(ctx) {
      const { msg, text, lower, chat, userName, chatName } = ctx;
      if (await refuseBlocked(ctx, 'video', config.videoCommand)) return;
      const matchedCmd = lower.startsWith('!vídeo') ? '!vídeo' : config.videoCommand;
      const rawArg = text.slice(matchedCmd.length).trim();
      const parsed = video.parseVideoOptions(rawArg);
      parsed.prompt = await resolveMentionNames(msg, parsed.prompt); // @número → nome

      // 📸 Foto anexada (ou respondida/quoted) → o vídeo começa NA foto e anima quem está nela
      const photoPath = await downloadCommandImage(msg, '!Video', { forComfy: true });

      if (!parsed.prompt && !photoPath) {
        await replyWithMention(
          msg,
          `🎬 ${userName}, descreva a cena pro vídeo: *${config.videoCommand} <cena>*\n` +
            `📸 Ou mande uma *foto* com *${config.videoCommand} <o que acontece>* na legenda (ou responda a uma foto) — o vídeo começa na foto\n` +
            `Atalhos opcionais: *10s* (vídeo mais longo), *hq* (mais qualidade, mais demorado), *horizontal*, *vertical*\n` +
            `Ex.: ${config.videoCommand} um cachorro de terno bebendo café num escritório`
        );
        return;
      }
      const sizeTag = photoPath ? 'proporção da foto' : `${parsed.width}x${parsed.height}`;
      console.log(
        `🎬 [${chatName}] ${userName}: ${matchedCmd} [${parsed.fastMode ? 'rapido' : 'hq'}, ${sizeTag}]` +
          `${photoPath ? ' (com foto)' : ''} ${parsed.prompt || '(sem texto)'}`
      );
      await handleVideo(msg, userName, chat, { ...parsed, photoPath });
    },
  },
];

module.exports = { commands };
