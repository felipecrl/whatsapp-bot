'use strict';
/** Vídeo pela internet: o !Video (e o !Video com foto) feito por um serviço pago, com o ComfyUI de reserva. */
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
const PHOTO = { photo: [{ file_id: 'p' }, { file_id: 'g' }] };
const near = (a, b) => Math.abs(a - b) < 1e-9;

suite('vídeo pela internet: escolher, filmar e cair no ComfyUI', ({ check }) => withCloud(async (bot, cloud, port) => {
  bot.ai.reply = () => 'A cat dancing on a rooftop at sunset, smooth camera, cinematic light';
  /** Pede e espera o vídeo. local: o ComfyUI fez. calls: os pedidos de vídeo aos serviços. */
  const film = async (text, extra) => {
    const mark = bot.mark();
    const before = cloud.videos.length;
    const downloads = cloud.downloads.length;
    bot.whatsapp.length = 0;
    bot.say(text, extra);
    const sent = await waitFor(() => bot.since(mark).find((c) => c.method === 'sendVideo' || c.method === 'sendDocument'));
    await sleep(50);
    const local = bot.whatsapp.find((m) => m.gen === 'video');
    return { sent, local: Boolean(local), localInfo: local, calls: cloud.videos.slice(before), downloads: cloud.downloads.slice(downloads), text: bot.textSince(mark) };
  };
  const show = (r) => ({ ...r, calls: r.calls.map((c) => ({ ...c, body: { ...c.body, photo: c.body.photo && c.body.photo.length, input: Array.isArray(c.body.input) ? '[foto, texto]' : c.body.input, image: c.body.image && '[foto]' } })) });
  const last = async () => (await bot.api('/api/historico')).records[0];
  const models = () => bot.api('/api/modelos');

  // só a Anthropic: ela não faz vídeo
  await bot.api('/api/ia/conectar', { id: 'anthropic', key: KEYS.anthropic });
  let m = await models();
  check('só a Anthropic: nenhum modelo de vídeo, o Vídeo segue no ComfyUI', m.cloud.services[0].media.video.models.length === 0 && m.values.VIDEO_CLOUD_MODEL === '' && m.values.VIDEO_PHOTO_CLOUD_MODEL === '', m.cloud);
  let r = await film('!video um gato dançando');
  check('sem modelo de vídeo escolhido, o ComfyUI faz', r.local && r.calls.length === 0 && r.sent.method === 'sendVideo', show(r));

  // quem faz vídeo: o Gemini (Omni) e um serviço no formato do Grok
  await bot.api('/api/ia/conectar', { id: 'gemini', key: KEYS.gemini });
  await bot.api('/api/ia/adicionar', { name: 'Grok', url: `http://127.0.0.1:${port}/outro/v1`, key: KEYS.outro });
  m = await models();
  const media = (id, kind) => m.cloud.services.find((s) => s.id === id).media[kind].models;
  const omni = media('gemini', 'video');
  check('Gemini: o Omni, com o preço por segundo e o formato', omni.length === 1 && omni[0].id === 'gemini-omni-1.2-flash' && near(omni[0].price, 0.0695) && omni[0].note === 'só em pé ou deitado', omni);
  const grok = media('grok', 'video');
  // (um serviço na rede de casa não custa nada: o preço vem 0)
  check('Grok: a lista de vídeo dele, do mais novo ao mais antigo', grok.map((v) => v.id).join() === 'grok-imagine-video-1.5,empresa/so-texto-video' && grok[0].photo && !grok[1].photo, grok);
  check('no Vídeo com foto, só os que animam foto', media('grok', 'videoPhoto').map((v) => v.id).join() === 'grok-imagine-video-1.5' && media('gemini', 'videoPhoto').length === 1, m.cloud.services.map((s) => [s.id, s.media.videoPhoto]));
  check('o Omni e o Grok Imagine não aparecem entre os modelos de texto', !m.cloud.services.some((s) => s.models.some((x) => /omni|imagine/.test(x.id))));
  const connectors = (await bot.api('/api/ia')).services;
  check('a aba Conectores conta os de vídeo', connectors.find((s) => s.id === 'gemini').media.video === 1 && connectors.find((s) => s.id === 'grok').media.video === 2 && !('videoPhoto' in connectors.find((s) => s.id === 'grok').media), connectors);
  check('um modelo que não anima foto não serve para o Vídeo com foto', /não está na lista/.test(await refused(save(bot, { VIDEO_PHOTO_CLOUD_MODEL: 'grok/empresa/so-texto-video' }))));
  check('escolher não gasta nada', !(await refused(save(bot, { VIDEO_CLOUD_MODEL: 'gemini/gemini-omni-1.2-flash' }))) && cloud.videos.length === 0);
  m = await models();
  check('a aba Modelos diz que é ele que faz o vídeo', m.cloud.mediaStatus.video?.ready === true && m.cloud.mediaStatus.video.name === 'Google Gemini' && m.cloud.mediaStatus.videoPhoto === null, m.cloud.mediaStatus);

  // o Omni filma
  r = await film('!video um gato dançando no telhado');
  check('o Omni faz: não passa pelo ComfyUI', !r.local && r.calls.length === 1 && r.calls[0].service === 'gemini' && r.calls[0].path === '/interactions', show(r));
  const format = r.calls[0] && r.calls[0].body.response_format;
  check('pede 5 s em 720p, por endereço, e o quadrado vira deitado', format && format.type === 'video' && format.duration === '5s' && format.resolution === '720p' && format.delivery === 'uri' && format.aspect_ratio === '16:9', format);
  check('o pedido leva a cena escrita pela IA', /cat dancing/.test(r.calls[0].body.input), show(r));
  check('espera o arquivo ficar pronto e baixa sem a chave', r.downloads.length === 1 && r.downloads[0].key === '' && /^\/armazem\/vid\d+\.mp4$/.test(r.downloads[0].path), r.downloads);
  check('manda o MP4 do serviço', r.sent.method === 'sendVideo' && r.sent.video?.type === 'video/mp4' && r.sent.video.head.includes('ftyp'), r.sent);
  check('o aviso e a legenda dizem quem fez', /pelo Google Gemini/.test(r.text) && /Google Gemini/.test(r.sent.caption), r.text);
  check('o terminal diz quem fez', /Vídeo feito pelo Google Gemini \(gemini-omni-1\.2-flash\)/.test(bot.logs));
  let rec = await last();
  check('o Histórico mostra o vídeo, o serviço e o custo de 5 s', rec.media && rec.media.kind === 'video' && rec.media.service === 'Google Gemini' && near(rec.media.cost, 0.0695 * 5), rec);
  m = await models();
  check('o gasto do mês separa o vídeo', near(m.cloud.spentByKind.video || 0, 0.0695 * 5), m.cloud.spentByKind);

  r = await film('!video vertical 10s um cachorro surfando');
  const tall = r.calls[0] && r.calls[0].body.response_format;
  check('vertical e 10 s: um clipe só, em pé', r.calls.length === 1 && tall.aspect_ratio === '9:16' && tall.duration === '10s', show(r));
  r = await film('!video hq um gato');
  check('!Video hq escolhe o modo do ComfyUI', r.local && r.calls.length === 0, show(r));
  r = await film(null, { caption: '!video ele pulando', ...PHOTO });
  check('sem modelo escolhido para o Vídeo com foto, a foto fica no ComfyUI', r.local && r.localInfo.withPhoto && r.calls.length === 0, show(r));

  // o Grok anima a foto
  check('escolher o Grok para o Vídeo com foto', !(await refused(save(bot, { VIDEO_PHOTO_CLOUD_MODEL: 'grok/grok-imagine-video-1.5' }))));
  r = await film(null, { caption: '!video ele pulando', ...PHOTO });
  const call = r.calls[0];
  check('o Grok faz: pede, espera ficar pronto e baixa', !r.local && r.calls.length === 1 && call.path === '/videos/generations' && r.downloads.length === 1 && r.downloads[0].key === '', show(r));
  check('a foto vai menor, em JPEG e sem os dados do arquivo', call && call.body.photo && call.body.photo[0] === 0xff && !(await sharp(call.body.photo).metadata()).exif, show(r));
  check('com foto, o vídeo segue a foto e pede para manter as pessoas', call && !('aspect_ratio' in call.body) && call.body.duration === 5 && call.body.resolution === '720p' && /keep everyone in it looking exactly like themselves/.test(call.body.prompt), show(r));
  rec = await last();
  check('vale o custo que o Grok informa', rec.media && rec.media.service === 'Grok' && near(rec.media.cost, 0.4), rec);

  // falhas: o ComfyUI faz no lugar
  cloud.videoEnd = 'moderacao';
  r = await film(null, { caption: '!video ele dançando', ...PHOTO });
  check('o Grok filtrou o vídeo: o ComfyUI faz', r.local && r.localInfo.withPhoto && r.calls.length === 1, show(r));
  check('e o terminal avisa', /Grok: o serviço recusou o pedido\. O ComfyUI faz o vídeo/.test(bot.logs));
  cloud.videoEnd = 'falha';
  r = await film(null, { caption: '!video ele correndo', ...PHOTO });
  check('o Grok barrou no meio: o ComfyUI faz', r.local && r.calls.length === 1, show(r));
  cloud.videoEnd = null;
  cloud.video = Buffer.from('<html>erro</html>'.repeat(200));
  r = await film('!video um gato voando');
  check('o serviço mandou algo que não é MP4: o ComfyUI faz', r.local && r.calls.length === 1 && /não é um MP4/.test(bot.logs), show(r));
  cloud.video = null;
  cloud.fail = (service, body) => (/omni/.test(body.model || '') ? 'credito' : null);
  r = await film('!video um gato correndo');
  check('sem crédito: o ComfyUI faz', r.local && r.calls.length === 1, show(r));
  r = await film('!video um gato dormindo');
  check('e o serviço fica em pausa, sem novos pedidos', r.local && r.calls.length === 0, show(r));
  m = await models();
  check('a aba Modelos mostra a pausa', m.cloud.mediaStatus.video.ready === false && /crédito/.test(m.cloud.mediaStatus.video.why), m.cloud.mediaStatus);
  cloud.fail = (service, body) => (/grok/.test(body.model || '') ? 'queda' : null);
  r = await film(null, { caption: '!video ele nadando', ...PHOTO });
  check('a conexão caiu: não pede de novo (podia pagar duas vezes), e o ComfyUI faz', r.local && r.calls.length === 1, show(r));
  cloud.fail = null;

  // ao ligar, e ao desconectar
  await bot.restart();
  check('ao ligar, o terminal diz quem faz cada vídeo', await bot.sees(/Vídeo com foto na internet: grok-imagine-video-1\.5 \(Grok\)\. O ComfyUI é a reserva/) && /Vídeo na internet: gemini-omni-1\.2-flash \(Google Gemini\)\. O ComfyUI é a reserva/.test(bot.logs), bot.logs.split('\n').filter((l) => /Vídeo/.test(l)));
  await bot.api('/api/ia/desconectar', { id: 'gemini' });
  m = await models();
  check('desconectar o Gemini volta só o Vídeo para o ComfyUI', m.values.VIDEO_CLOUD_MODEL === '' && m.values.VIDEO_PHOTO_CLOUD_MODEL === 'grok/grok-imagine-video-1.5', m.values);
  r = await film('!video um gato pulando');
  check('e o ComfyUI faz', r.local && r.calls.length === 0, show(r));

  check('nenhuma chave aparece no terminal nem na página', !/SEGREDO/.test(bot.logs) && !/SEGREDO/.test(JSON.stringify(await models())));
  check('nenhum erro inesperado no terminal', !/❌|não tratad/i.test(bot.logs), bot.logs.split('\n').filter((l) => /❌|não tratad/i.test(l)));
}));
