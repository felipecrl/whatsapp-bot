'use strict';
/** Imagem pela internet: o !Meme e a !Figurinha desenhados por um serviço pago, com o ComfyUI de reserva. */
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const { listen, withBot } = require('./helpers/bot');
const { KEYS, cloudEnv, createCloud } = require('./helpers/fake-cloud');
const { sleep, suite, waitFor } = require('./helpers/suite');

async function withCloud(script) {
  const cloud = createCloud();
  const port = await listen(cloud.server);
  try {
    await withBot({ env: cloudEnv(port) }, (bot) => script(bot, cloud, port));
  } finally {
    cloud.server.closeAllConnections();
    cloud.server.close();
  }
}

const refused = async (promise) => promise.then((data) => data.error || '', (err) => err.message);
const save = (bot, changes) => bot.api('/api/config', { changes, view: 'modelos' });
const useImage = (bot, model) => save(bot, { IMAGE_CLOUD_MODEL: model });
const PHOTO = { photo: [{ file_id: 'p' }, { file_id: 'g' }] };
const isJpeg = (data) => Boolean(data) && data[0] === 0xff && data[1] === 0xd8;
const near = (a, b) => Math.abs(a - b) < 1e-9;

suite('imagem pela internet: escolher, desenhar e cair no ComfyUI', ({ check }) => withCloud(async (bot, cloud, port) => {
  bot.ai.reply = ({ messages: [system] }) => (/meme/i.test(system.content) ? '{"caption":"piada","prompt":"a cat"}' : 'Resposta forte');
  /** Pede e espera a imagem (ou figurinha). local: o ComfyUI desenhou. calls: os pedidos de imagem aos serviços. */
  const draw = async (text, extra) => {
    const mark = bot.mark();
    const before = cloud.images.length;
    bot.whatsapp.length = 0;
    bot.say(text, extra);
    const sent = await waitFor(() => bot.since(mark).find((c) => c.method === 'sendPhoto' || c.method === 'sendSticker'));
    await sleep(50);
    return { sent, local: bot.whatsapp.some((m) => m.gen === 'meme'), calls: cloud.images.slice(before), all: bot.since(mark) };
  };
  const show = (r) => ({ ...r, calls: r.calls.map((c) => ({ ...c, body: { ...c.body, photo: c.body.photo && c.body.photo.length, input: Array.isArray(c.body.input) ? '[foto, texto]' : c.body.input } })) });
  const last = async () => (await bot.api('/api/historico')).records[0];
  const models = () => bot.api('/api/modelos');

  // só a Anthropic: ela não desenha
  await bot.api('/api/ia/conectar', { id: 'anthropic', key: KEYS.anthropic });
  let m = await models();
  check('só a Anthropic: nenhum modelo de imagem, a Imagem segue no ComfyUI', m.cloud.services.length === 1 && m.cloud.services[0].media.image.models.length === 0 && m.values.IMAGE_CLOUD_MODEL === '', m.cloud);
  let r = await draw('!meme segunda-feira');
  check('sem modelo de imagem escolhido, o ComfyUI desenha', r.local && r.calls.length === 0 && r.sent.photo?.type === 'image/png', show(r));
  check('um modelo de texto não serve para desenhar', /não está na lista/.test(await refused(useImage(bot, 'anthropic/claude-opus-5-5'))));

  // quem desenha
  for (const id of ['openai', 'gemini']) await bot.api('/api/ia/conectar', { id, key: KEYS[id] });
  await bot.api('/api/ia/adicionar', { name: 'Roteador', url: `http://127.0.0.1:${port}/outro/v1`, key: KEYS.outro });
  m = await models();
  const images = Object.fromEntries(m.cloud.services.map((s) => [s.id, s.media.image.models]));
  const ids = (id) => images[id].map((i) => i.id).sort().join();
  check('OpenAI: só o gpt-image', ids('openai') === 'gpt-image-3', images);
  check('Gemini: os documentados e os da conta, sem o de vídeo', ids('gemini') === 'gemini-2.5-flash-image,gemini-3-pro-image,gemini-3.1-flash-image,gemini-3.1-flash-lite-image,gemini-nano-banana-2.1,gemini-nano-banana-3', images);
  check('o recomendado vem primeiro', images.gemini[0].id === 'gemini-nano-banana-3', images.gemini.map((i) => i.id));
  check('outro serviço: a lista de imagem dele', ids('roteador') === 'empresa/desenho,empresa/so-texto', images);
  check('quem não edita foto vem marcado', images.roteador.find((i) => i.id === 'empresa/so-texto').photo === false && images.roteador.find((i) => i.id === 'empresa/desenho').photo === true);
  check('preço por imagem da tabela, ou "pelo uso"', images.gemini.find((i) => i.id === 'gemini-nano-banana-3').price === 0.0336 && images.openai[0].price === null, images);
  check('os de imagem e vídeo não entram na lista de texto', !m.cloud.services.some((s) => s.models.some((x) => /image|banana|omni|desenho/.test(x.id))), m.cloud.services.map((s) => s.models.map((x) => x.id)));
  const connectors = (await bot.api('/api/ia')).services;
  check('a aba Conectores conta os de imagem', connectors.find((s) => s.id === 'gemini').media.image === 6 && connectors.find((s) => s.id === 'anthropic').media.image === 0, connectors);

  // escolher
  check('modelo que o serviço não tem é recusado', /não está na lista/.test(await refused(useImage(bot, 'gemini/gemini-9-image'))));
  let before = cloud.images.length;
  await useImage(bot, 'gemini/gemini-nano-banana-3');
  m = await models();
  check('escolher não desenha nada (não gasta)', m.values.IMAGE_CLOUD_MODEL === 'gemini/gemini-nano-banana-3' && cloud.images.length === before && m.values.AI_CLOUD_MODEL === '', m.values);
  check('a aba Modelos diz que é ele que desenha', m.cloud.mediaStatus.image?.ready === true && m.cloud.mediaStatus.image.name === 'Google Gemini' && m.cloud.mediaStatus.music === null, m.cloud.mediaStatus);
  const conn = await bot.api('/api/ia');
  check('e a aba Conectores marca o Gemini como em uso', conn.inUseMedia.image === 'gemini' && conn.inUse === null, conn.inUseMedia);

  // Gemini (sem a pasta dos memes: é o primeiro meme do bot)
  fs.rmSync(path.join(bot.dir, 'data/memes'), { recursive: true, force: true });
  r = await draw('!meme segunda-feira');
  let [call] = r.calls;
  check('o !Meme é desenhado pelo Gemini, sem o ComfyUI', !r.local && r.calls.length === 1 && call.service === 'gemini' && call.body.model === 'gemini-nano-banana-3' && r.sent.photo?.type === 'image/png', show(r));
  check('o pedido leva o prompt e o formato, e pede para não guardar', /a cat/.test(call.body.input) && call.body.response_format.aspect_ratio === '1:1' && call.body.store === false, show(r));
  let rec = await last();
  check('o histórico guarda quem desenhou e quanto custou', rec.media?.service === 'Google Gemini' && rec.media.model === 'gemini-nano-banana-3' && rec.media.cost === 0.0336 && rec.state === 'ok', rec);
  m = await models();
  check('o gasto do mês separa a imagem do texto', near(m.cloud.spentByKind.image, 0.0336) && near(m.cloud.spent, 0.0336), m.cloud);

  r = await draw(null, { caption: '!meme na lua', ...PHOTO });
  [call] = r.calls;
  const sentPhoto = call && call.body.photo;
  check('com foto, a foto vai junto para editar', !r.local && isJpeg(sentPhoto) && Array.isArray(call.body.input) && /a cat/.test(call.body.input[1].text), show(r));
  check('e sem formato fixo: o serviço segue a foto', call && !call.body.response_format.aspect_ratio, show(r));
  check('a foto vai sem os dados do arquivo', sentPhoto && !(await sharp(sentPhoto).metadata()).exif);

  r = await draw('!figurinha gato de óculos');
  check('a !Figurinha sem foto também, quadrada', !r.local && r.calls.length === 1 && r.calls[0].body.response_format.aspect_ratio === '1:1' && r.sent.sticker?.type === 'image/webp', show(r));
  r = await draw('!meme rapido segunda-feira');
  check('quem escolhe o modelo na mensagem (!meme rapido) fica no ComfyUI', r.local && r.calls.length === 0, show(r));

  await save(bot, { AI_CLOUD_PHOTOS: 'false' });
  r = await draw(null, { caption: '!meme na praia', ...PHOTO });
  check('com "Mandar fotos" desligado, o meme com foto fica no ComfyUI', r.local && r.calls.length === 0, show(r));
  r = await draw('!meme terça');
  check('e o sem foto continua no serviço', !r.local && r.calls.length === 1, show(r));
  await save(bot, { AI_CLOUD_PHOTOS: 'true' });

  // OpenAI
  await useImage(bot, 'openai/gpt-image-3');
  r = await draw('!meme quarta');
  [call] = r.calls;
  check('OpenAI: pede em JSON, com o filtro mais solto', !r.local && call?.path === '/images/generations' && call.body.model === 'gpt-image-3' && call.body.size === '1024x1024' && call.body.moderation === 'low', show(r));
  rec = await last();
  check('e o custo vem dos tokens', near(rec.media?.cost, (100 * 5 + 200 * 8 + 1000 * 30) / 1e6), rec.media);
  r = await draw(null, { caption: '!meme na lua', ...PHOTO });
  [call] = r.calls;
  check('OpenAI com foto: a foto vai como arquivo, no /images/edits', !r.local && call?.path === '/images/edits' && call.multipart && isJpeg(call.body.photo) && call.body.model === 'gpt-image-3' && call.body.size === 'auto', show(r));

  // o outro serviço (formato do OpenRouter)
  await useImage(bot, 'roteador/empresa/desenho');
  r = await draw(null, { caption: '!meme na lua', ...PHOTO });
  [call] = r.calls;
  check('outro serviço: pede no /images, com a foto de referência', !r.local && call?.path === '/images' && call.body.response_format === 'b64_json' && isJpeg(call.body.photo), show(r));
  rec = await last();
  check('e o custo é o que o serviço disse', rec.media?.cost === 0.04, rec.media);
  await useImage(bot, 'roteador/empresa/so-texto');
  r = await draw(null, { caption: '!meme na praia', ...PHOTO });
  check('modelo que não edita foto: o meme com foto fica no ComfyUI', r.local && r.calls.length === 0, show(r));
  r = await draw('!meme quinta');
  check('e o sem foto vai para ele', !r.local && r.calls.length === 1 && r.calls[0].body.model === 'empresa/so-texto', show(r));

  // o limite do mês vale para o texto e a imagem juntos
  await save(bot, { AI_CLOUD_LIMIT_USD: '1' });
  cloud.imageCost = 2;
  r = await draw('!meme sexta');
  check('a imagem que passou do limite ainda é entregue', !r.local && r.calls.length === 1, show(r));
  r = await draw('!meme sábado');
  check('no limite, o ComfyUI desenha', r.local && r.calls.length === 0, show(r));
  m = await models();
  check('e a aba Modelos diz por quê', m.cloud.mediaStatus.image.ready === false && /limite/.test(m.cloud.mediaStatus.image.why), m.cloud.mediaStatus);
  await save(bot, { AI_CLOUD_LIMIT_USD: '100' });
  cloud.imageCost = 0.04;

  // falhas
  cloud.fail = () => 'recusa';
  r = await draw('!meme domingo');
  check('o serviço recusou: o ComfyUI desenha no lugar', r.local && r.calls.length === 1 && r.sent.photo?.type === 'image/png', show(r));
  check('e o terminal diz por quê', /recusou o pedido\. O ComfyUI faz a imagem/.test(bot.logs));
  r = await draw('!meme feriado');
  check('recusa não pausa: o próximo tenta o serviço de novo', r.calls.length === 1 && r.local, show(r));
  cloud.fail = () => 'credito';
  r = await draw('!meme férias');
  check('sem crédito: o ComfyUI desenha', r.local && r.calls.length === 1, show(r));
  r = await draw('!meme natal');
  check('e o serviço fica em pausa, sem novos pedidos', r.local && r.calls.length === 0, show(r));
  m = await models();
  check('a aba Modelos mostra a pausa', m.cloud.mediaStatus.image.ready === false && /crédito/.test(m.cloud.mediaStatus.image.why), m.cloud.mediaStatus);
  cloud.fail = null;
  before = cloud.images.length;
  await useImage(bot, 'gemini/gemini-nano-banana-3');
  r = await draw('!meme ano novo');
  check('a pausa é só daquele serviço', !r.local && r.calls.length === 1 && r.calls[0].service === 'gemini', show(r));

  // ao ligar, e ao desconectar
  await bot.restart();
  check('ao ligar, o terminal diz quem desenha', await bot.sees(/Imagem na internet: gemini-nano-banana-3 \(Google Gemini\)\. O ComfyUI é a reserva/));
  await bot.api('/api/ia/desconectar', { id: 'gemini' });
  m = await models();
  check('desconectar o serviço volta a Imagem para o ComfyUI', m.values.IMAGE_CLOUD_MODEL === '' && m.cloud.mediaStatus.image === null, m.values);
  r = await draw('!meme carnaval');
  check('e o ComfyUI desenha', r.local && r.calls.length === 0, show(r));

  check('nenhuma chave aparece no terminal nem na página', !/SEGREDO/.test(bot.logs) && !/SEGREDO/.test(JSON.stringify(await models())));
  check('nenhum erro inesperado no terminal', !/❌|não tratad/i.test(bot.logs), bot.logs.split('\n').filter((l) => /❌|não tratad/i.test(l)));
}));
