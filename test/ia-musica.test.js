'use strict';
/** Música pela internet: o !Musica cantado por um serviço pago (Lyria, do Gemini), com o ComfyUI de reserva. */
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
const useMusic = (bot, model) => save(bot, { MUSIC_CLOUD_MODEL: model });
const LYRICS = '[Verse]\nlinha um do forró\nlinha dois do pó\nlinha três do sol\nlinha quatro só\n[Chorus]\nrefrão um\nrefrão dois';

suite('música pela internet: escolher, cantar e cair no ComfyUI', ({ check }) => withCloud(async (bot, cloud) => {
  bot.ai.reply = ({ messages: [system] }) => (/música|jingle/i.test(system.content) ? JSON.stringify({ title: 'Churras', lyrics: LYRICS }) : 'forro');
  /** Pede e espera o áudio. local: o ComfyUI cantou. calls: os pedidos de música aos serviços. */
  const sing = async (text) => {
    const mark = bot.mark();
    const before = cloud.songs.length;
    bot.whatsapp.length = 0;
    bot.say(text);
    const sent = await waitFor(() => bot.since(mark).find((c) => c.method === 'sendAudio' || /estúdio|ComfyUI/.test(c.text || '')));
    await sleep(50);
    return { sent, local: bot.whatsapp.some((m) => m.gen === 'musica'), calls: cloud.songs.slice(before), all: bot.since(mark) };
  };
  const show = (r) => ({ ...r, calls: r.calls.map((c) => ({ ...c, body: { ...c.body, input: String(c.body.input).slice(0, 120) } })) });
  const last = async () => (await bot.api('/api/historico')).records[0];
  const models = () => bot.api('/api/modelos');

  // só a Anthropic: ela não canta
  await bot.api('/api/ia/conectar', { id: 'anthropic', key: KEYS.anthropic });
  let m = await models();
  check('só a Anthropic: nenhum modelo de música, a Música segue no ComfyUI', m.cloud.services[0].media.music.models.length === 0 && m.values.MUSIC_CLOUD_MODEL === '', m.cloud);
  let r = await sing('!musica forro churrasco');
  check('sem modelo de música escolhido, o ComfyUI canta', r.local && r.calls.length === 0 && r.sent.audio?.type === 'audio/mpeg', show(r));
  check('um modelo de texto não serve para cantar', /não está na lista/.test(await refused(useMusic(bot, 'anthropic/claude-opus-5-5'))));

  // o Gemini canta, com o Lyria
  await bot.api('/api/ia/conectar', { id: 'gemini', key: KEYS.gemini });
  m = await models();
  const gemini = m.cloud.services.find((s) => s.id === 'gemini');
  const songs = gemini.media.music.models;
  check('Gemini: os Lyria documentados, sem o RealTime (desligado)', songs.map((s) => s.id).sort().join() === 'lyria-3-clip-preview,lyria-3.5,lyria-4', songs);
  check('o recomendado vem primeiro, com o preço por música', songs[0].id === 'lyria-4' && songs[0].price === 0.1 && songs.find((s) => s.id === 'lyria-3-clip-preview').price === 0.04, songs);
  check('cada Lyria diz quanto tempo faz', songs[0].note === 'de 45 s a 5 min' && songs.find((s) => s.id === 'lyria-3-clip-preview').note === 'sempre 30 s', songs);
  check('o Lyria não aparece entre os modelos de texto', !gemini.models.some((x) => /lyria/.test(x.id)), gemini.models);
  const connectors = (await bot.api('/api/ia')).services;
  check('a aba Conectores conta os de música', connectors.find((s) => s.id === 'gemini').media.music === 3 && connectors.find((s) => s.id === 'anthropic').media.music === 0, connectors);

  const before = cloud.songs.length;
  check('escolher o Lyria não gasta nada', !(await refused(useMusic(bot, 'gemini/lyria-4'))) && cloud.songs.length === before);
  m = await models();
  check('a aba Modelos diz que é ele que canta', m.cloud.mediaStatus.music?.ready === true && m.cloud.mediaStatus.music.name === 'Google Gemini' && m.cloud.mediaStatus.image === null, m.cloud.mediaStatus);
  const conn = await bot.api('/api/ia');
  check('e a aba Conectores marca o Gemini como em uso', conn.inUseMedia.music === 'gemini' && conn.inUseMedia.image === null, conn.inUseMedia);

  r = await sing('!musica forro churrasco do Bruno');
  check('o Lyria canta: não passa pelo ComfyUI', !r.local && r.calls.length === 1 && r.calls[0].path.endsWith('/interactions'), show(r));
  check('manda o MP3 do serviço', r.sent?.audio?.type === 'audio/mpeg' && r.sent.audio.head.startsWith('ID3'), r.sent);
  const input = r.calls[0] && r.calls[0].body.input;
  check('o pedido leva o estilo, a duração, o título e a letra', /Global Metadata/.test(input) && /about \d+ seconds/.test(input) && /Title: Churras/.test(input) && /linha um do forró/.test(input), input);
  check('e pede para o Google não guardar', r.calls[0].body.store === false && r.calls[0].body.model === 'lyria-4', show(r));
  await waitFor(() => /Churras/.test(bot.textSince(0)));
  check('a letra vai junto, como antes', /<b>Churras<\/b>/.test(bot.textSince(0)));
  check('o terminal diz quem cantou', /Música feita pelo Google Gemini \(lyria-4\)/.test(bot.logs) && /\(forro\/lyria-4\)/.test(bot.logs));
  const rec = await last();
  check('o Histórico mostra a música, o serviço e o custo', rec.media && rec.media.kind === 'music' && rec.media.service === 'Google Gemini' && rec.media.cost === 0.1, rec);
  m = await models();
  check('o gasto do mês separa a música', Math.abs((m.cloud.spentByKind.music || 0) - 0.1) < 1e-9, m.cloud.spentByKind);

  // quem fica no ComfyUI
  r = await sing('!musica hq forro feira');
  check('!Musica hq escolhe o modelo do ComfyUI', r.local && r.calls.length === 0, show(r));
  await save(bot, { AI_CLOUD_GROUP_MESSAGES: 'false' });
  bot.say('hoje o churrasco foi na casa do Bruno');
  await sleep(200);
  r = await sing('!musica');
  check('com a conversa do grupo fora do serviço, a música da conversa fica no ComfyUI', r.local && r.calls.length === 0, show(r));
  r = await sing('!musica forro pizza');
  check('com um tema, o Lyria canta', !r.local && r.calls.length === 1, show(r));
  await save(bot, { AI_CLOUD_GROUP_MESSAGES: 'true' });

  r = await sing('!musica jingle pizzaria do Zé');
  check('o jingle pede uns 22 s', r.calls.length === 1 && /about 22 seconds/.test(r.calls[0].body.input), show(r));

  // falhas: o ComfyUI canta no lugar
  cloud.fail = () => 'recusa';
  r = await sing('!musica forro samba');
  check('o serviço recusou: o ComfyUI canta', r.local && r.calls.length === 1 && r.sent?.audio, show(r));
  check('e o terminal avisa', /Google Gemini: o serviço recusou o pedido\. O ComfyUI faz a música/.test(bot.logs));
  cloud.fail = null;
  cloud.song = Buffer.from('<html>erro</html>'.repeat(100));
  r = await sing('!musica forro chuva');
  check('o serviço mandou algo que não é MP3: o ComfyUI canta', r.local && r.calls.length === 1 && /não é um MP3/.test(bot.logs), show(r));
  cloud.song = null;

  cloud.rejectStore = true;
  r = await sing('!musica forro sol');
  check('o modelo não aceita o "store": pede de novo sem ele', !r.local && r.calls.length === 2 && r.calls[0].body.store === false && !('store' in r.calls[1].body), show(r));
  r = await sing('!musica forro lua');
  check('e lembra disso no próximo', !r.local && r.calls.length === 1 && !('store' in r.calls[0].body), show(r));
  cloud.rejectStore = false;

  cloud.fail = () => 'credito';
  r = await sing('!musica forro mar');
  check('sem crédito: o ComfyUI canta', r.local && r.calls.length === 1, show(r));
  r = await sing('!musica forro rio');
  check('e o serviço fica em pausa, sem novos pedidos', r.local && r.calls.length === 0, show(r));
  m = await models();
  check('a aba Modelos mostra a pausa', m.cloud.mediaStatus.music.ready === false && /crédito/.test(m.cloud.mediaStatus.music.why), m.cloud.mediaStatus);
  cloud.fail = null;

  // ao ligar, e ao desconectar
  await bot.restart();
  check('ao ligar, o terminal diz quem canta', await bot.sees(/Música na internet: lyria-4 \(Google Gemini\)\. O ComfyUI é a reserva/));
  await bot.api('/api/ia/desconectar', { id: 'gemini' });
  m = await models();
  check('desconectar o serviço volta a Música para o ComfyUI', m.values.MUSIC_CLOUD_MODEL === '' && m.cloud.mediaStatus.music === null, m.values);
  r = await sing('!musica forro festa');
  check('e o ComfyUI canta', r.local && r.calls.length === 0, show(r));

  check('nenhuma chave aparece no terminal nem na página', !/SEGREDO/.test(bot.logs) && !/SEGREDO/.test(JSON.stringify(await models())));
  check('nenhum erro inesperado no terminal', !/❌|não tratad/i.test(bot.logs), bot.logs.split('\n').filter((l) => /❌|não tratad/i.test(l)));
}));
