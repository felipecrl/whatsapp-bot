'use strict';
/**
 * O ComfyUI pago: os nós pagos do ComfyUI (Kling, Veo, Flux...) fazendo a imagem, a música e o vídeo, cobrados na
 * conta da Comfy, com o ComfyUI de graça (a GPU) de reserva. Os nós aqui são de mentira, no formato dos de verdade.
 */
const { withBot } = require('./helpers/bot');
const { sleep, suite, waitFor } = require('./helpers/suite');

const KEY = 'comfyui-SEGREDO-5';
const PHOTO = { photo: [{ file_id: 'p' }, { file_id: 'g' }] };
const LYRICS = '[Verse]\nlinha um do forró\nlinha dois do pó\nlinha três do sol\nlinha quatro só\n[Chorus]\nrefrão um\nrefrão dois';
const near = (a, b) => typeof a === 'number' && Math.abs(a - b) < 1e-9;
const refused = async (promise) => promise.then((data) => data.error || '', (err) => err.message);
const save = (bot, changes) => bot.api('/api/config', { changes, view: 'modelos' });

// ===== Os nós =====
const STRING = ['STRING', { multiline: true, default: '' }];
const SEED = ['INT', { default: 0, min: 0, max: 2147483647 }];
const HIDDEN = { auth_token_comfy_org: 'AUTH_TOKEN_COMFY_ORG', api_key_comfy_org: 'API_KEY_COMFY_ORG', unique_id: 'UNIQUE_ID' };
const badge = (expr, widgets = []) => ({ engine: 'jsonata', depends_on: { widgets, inputs: [], input_groups: [] }, expr });
const paid = (name, display, category, output, input, extra = {}) => [name, {
  name, display_name: display, description: '', python_module: 'comfy_api_nodes.teste', category, output, output_name: output,
  output_node: false, api_node: true, deprecated: false, experimental: false, input: { ...input, hidden: HIDDEN }, ...extra,
}];
const free = (name, output = []) => [name, { name, display_name: name, category: 'basico', output, output_node: !output.length, input: { required: {} } }];

const INFO = Object.fromEntries([
  paid('FluxTeste', 'Flux Teste', 'partner/image/BFL', ['IMAGE'], {
    required: { prompt: STRING, aspect_ratio: ['STRING', { default: '16:9' }], seed: SEED },
    optional: { image_prompt: ['IMAGE'] },
  }, { price_badge: badge('{"type":"usd","usd":0.06}') }),
  paid('BananaTeste', 'Banana Teste', 'partner/image/Gemini', ['IMAGE', 'STRING'], {
    required: {
      prompt: STRING, model: [['banana-lite', 'banana-pro'], { default: 'banana-lite' }], seed: SEED,
      aspect_ratio: [['auto', '1:1', '16:9', '9:16', '3:4'], { default: 'auto' }], resolution: [['1K', '2K', '4K'], { default: '1K' }],
    },
    optional: { images: ['COMFY_AUTOGROW_V3', { template: { input: { required: { image: ['IMAGE'] } }, names: ['image_1', 'image_2', 'image_3'] } }] },
  }, { price_badge: badge('widgets.model = "banana-pro" ? {"type":"usd","usd":0.13} : {"type":"usd","usd":0.04}', [{ name: 'model', type: 'COMBO' }]) }),
  paid('NuvemGpuTeste', 'Nuvem GPU Teste', 'comfy cloud/image', ['IMAGE'], {
    required: { prompt: STRING, width: ['INT', { default: 1024, min: 256, max: 2048 }], height: ['INT', { default: 1024, min: 256, max: 2048 }] },
  }, { price_badge: badge('{"type":"usd","usd":0.0005,"format":{"suffix":"/GPU-second","approximate":true}}') }),
  paid('KlingTeste', 'Kling Teste', 'partner/video/Kling', ['VIDEO'], {
    required: {
      model: ['COMFY_DYNAMICCOMBO_V3', { options: [
        { key: 'k-pro', inputs: {
          required: { prompt: STRING, resolution: [['720p', '1080p'], { default: '1080p' }], aspect_ratio: [['16:9', '9:16', '1:1'], { default: '16:9' }], duration: ['INT', { default: 5, min: 3, max: 10 }] },
          optional: { first_frame: ['IMAGE'] },
        } },
        { key: 'k-flash', inputs: { required: { prompt: STRING, first_frame: ['IMAGE'], duration: ['INT', { default: 5, min: 3, max: 10 }] } } },
      ] }],
    },
    optional: { generate_audio: ['BOOLEAN', { default: false }], seed: SEED },
  }, { price_badge: badge('{"type":"usd","usd": $lookup(widgets, "model.duration") * ($lookup(widgets, "model.resolution") = "1080p" ? 0.2 : 0.1)}',
    [{ name: 'model', type: 'COMBO' }, { name: 'model.duration', type: 'INT' }, { name: 'model.resolution', type: 'COMBO' }]) }),
  paid('MusicaTeste', 'Musica Teste', 'partner/audio/Pika', ['AUDIO'], {
    required: { prompt: STRING, lyrics: STRING, duration: ['INT', { default: 30, min: 10, max: 240 }] },
  }, { price_badge: badge('{"type":"usd","usd": 0.002 * widgets.duration}', [{ name: 'duration', type: 'INT' }]) }),
  // os que o bot não sabe usar
  paid('EditaVideoTeste', 'Edita Video Teste', 'partner/video/Kling', ['VIDEO'], { required: { prompt: STRING, video: ['VIDEO'] } }),
  paid('ComecoFimTeste', 'Comeco Fim Teste', 'partner/video/Vidu', ['VIDEO'], { required: { prompt: STRING, first_frame: ['IMAGE'], end_frame: ['IMAGE'] } }),
  paid('VelhoTeste', 'Velho Teste', 'partner/image/BFL', ['IMAGE'], { required: { prompt: STRING } }, { deprecated: true }),
  paid('VozTeste', 'Voz Teste', 'partner/audio/ElevenLabs', ['AUDIO'], { required: { text: STRING, voice: [['ana', 'bia']] } }),
  free('KSampler', ['LATENT']), free('SaveVideo'), free('SaveAudioAdvanced'), free('LoadImage', ['IMAGE', 'MASK']), free('PreviewImage'),
]);

suite('ComfyUI pago: conectar, listar, fazer e cair no ComfyUI de graça', ({ check }) => withBot({}, async (bot) => {
  const { comfy } = bot;
  comfy.info = INFO;
  const models = () => bot.api('/api/modelos');
  const service = async () => (await bot.api('/api/ia')).services.find((s) => s.id === 'comfy');
  const last = async () => (await bot.api('/api/historico')).records[0];
  /** Pede e espera o que o bot manda. local: a GPU fez. calls: os pedidos ao ComfyUI pago. */
  const ask = async (text, extra, wanted, gen) => {
    const mark = bot.mark();
    const before = comfy.prompts.length;
    bot.whatsapp.length = 0;
    bot.say(text, extra);
    const sent = await waitFor(() => bot.since(mark).find((c) => wanted.includes(c.method)));
    await sleep(50);
    return { sent, local: bot.whatsapp.some((m) => m.gen === gen), calls: comfy.prompts.slice(before).map((p) => p.body), text: bot.textSince(mark) };
  };
  const draw = (text, extra) => ask(text, extra, ['sendPhoto', 'sendSticker'], 'meme');
  const film = (text, extra) => ask(text, extra, ['sendVideo', 'sendDocument'], 'video');
  const sing = (text) => ask(text, undefined, ['sendAudio'], 'musica');
  const graph = (r) => (r.calls[0] ? r.calls[0].prompt : {});
  const show = (r) => ({ ...r, calls: r.calls.map((c) => ({ ...c, extra_data: c.extra_data && Object.keys(c.extra_data) })) });

  // ----- conectar -----
  comfy.balance = { status: 401, body: { message: 'Unauthorized: invalid api key' } };
  check('chave errada: não conecta', /não aceitou a chave/.test(await refused(bot.api('/api/ia/conectar', { id: 'comfy', key: 'comfyui-ERRADA' }))));
  let svc = await service();
  check('e não guarda a chave', svc && !svc.connected && svc.mediaOnly && svc.site === 'https://platform.comfy.org', svc);
  comfy.balance = { status: 200, body: { amount_cents: 1234.5, currency: 'usd' } };
  check('a chave certa conecta', !(await refused(bot.api('/api/ia/conectar', { id: 'comfy', key: KEY }))));
  const call = comfy.balanceCalls.at(-1);
  check('confere pelo saldo da conta, com a chave no X-API-Key', call && call.apiKey === KEY && call.authorization === '', comfy.balanceCalls);
  check('conectar não manda nada para o ComfyUI fazer', comfy.prompts.length === 0);

  // ----- as listas -----
  let m = await models();
  const mine = m.cloud.services.find((s) => s.id === 'comfy');
  const list = (kind) => mine.media[kind].models;
  const ids = (kind) => list(kind).map((x) => x.id).join();
  const find = (kind, id) => list(kind).find((x) => x.id === id) || {};
  check('nenhum modelo de texto', mine.models.length === 0 && !mine.error, mine);
  check('imagem: um por modelo de cada nó, por empresa', ids('image') === 'FluxTeste,BananaTeste:banana-lite,BananaTeste:banana-pro,NuvemGpuTeste', list('image'));
  check('o nome diz o nó e o modelo', find('image', 'BananaTeste:banana-pro').name === 'Banana Teste (banana-pro)' && find('image', 'FluxTeste').name === 'Flux Teste', list('image'));
  check('o preço vem da etiqueta do nó', near(find('image', 'FluxTeste').price, 0.06) && near(find('image', 'BananaTeste:banana-lite').price, 0.04) && near(find('image', 'BananaTeste:banana-pro').price, 0.13), list('image'));
  check('cobrado por segundo de GPU: preço pelo uso', find('image', 'NuvemGpuTeste').price === null, list('image'));
  check('quem edita foto vem marcado', find('image', 'BananaTeste:banana-pro').photo && find('image', 'FluxTeste').photo && !find('image', 'NuvemGpuTeste').photo, list('image'));
  check('vídeo: só o que filma sem foto', ids('video') === 'KlingTeste:k-pro', list('video'));
  check('o preço do vídeo é por segundo, em 720p', near(find('video', 'KlingTeste:k-pro').price, 0.1), list('video'));
  check('vídeo com foto: também o que só anima foto, marcado', ids('videoPhoto') === 'KlingTeste:k-flash,KlingTeste:k-pro' && find('videoPhoto', 'KlingTeste:k-flash').note === 'só com foto', list('videoPhoto'));
  check('música: só o que canta, com o preço da duração', ids('music') === 'MusicaTeste' && near(find('music', 'MusicaTeste').price, 0.15), list('music'));
  const everything = JSON.stringify(mine.media);
  check('ficam de fora: vídeo de vídeo, duas fotos, os velhos, voz e os nós grátis', !/EditaVideo|ComecoFim|Velho|Voz|KSampler|Save|LoadImage|Preview/.test(everything), everything);
  svc = await service();
  check('a aba Conectores: só mídia, as contas e o saldo', svc.connected && svc.mediaOnly && svc.media.image === 4 && svc.media.music === 1 && svc.media.video === 1 && near(svc.balance, 12.345), svc);

  // ----- escolher -----
  check('o que só anima foto não serve para o Vídeo sem foto', /não está na lista/.test(await refused(save(bot, { VIDEO_CLOUD_MODEL: 'comfy/KlingTeste:k-flash' }))));
  check('escolher não gasta nada', !(await refused(save(bot, { IMAGE_CLOUD_MODEL: 'comfy/BananaTeste:banana-pro' }))) && comfy.prompts.length === 0);
  m = await models();
  check('a aba Modelos diz que é ele que desenha', m.cloud.mediaStatus.image?.ready === true && m.cloud.mediaStatus.image.name === 'ComfyUI pago', m.cloud.mediaStatus);

  // ----- imagem -----
  bot.ai.reply = () => '{"caption":"piada","prompt":"a cat wearing sunglasses"}';
  let r = await draw('!meme segunda-feira');
  let g = graph(r);
  check('o ComfyUI pago desenha, sem a GPU', !r.local && r.calls.length === 1 && r.sent.photo?.type === 'image/png', show(r));
  const body = r.calls[0] || {};
  check('a chave vai no extra_data, e o pedido passa na frente da fila', body.extra_data?.api_key_comfy_org === KEY && body.front === true && body.client_id === 'whatsapp-bot' && body.prompt_id, show(r));
  check('o nó e o modelo escolhidos, com a cena escrita pela IA', g[1]?.class_type === 'BananaTeste' && g[1].inputs.model === 'banana-pro' && /a cat wearing sunglasses/.test(g[1].inputs.prompt), g);
  check('quadrado, na resolução padrão, com uma semente', g[1]?.inputs.aspect_ratio === '1:1' && g[1].inputs.resolution === '1K' && Number.isInteger(g[1].inputs.seed), g);
  check('a imagem fica só na pasta temporária do ComfyUI', g[3]?.class_type === 'PreviewImage' && JSON.stringify(g[3].inputs.images) === '["1",0]' && !g[2], g);
  check('e o bot baixa o que o nó guardou', /filename=ComfyUI_temp_00001_\.png/.test(comfy.views.at(-1) || '') && /type=temp/.test(comfy.views.at(-1)), comfy.views);
  let rec = await last();
  check('o Histórico mostra o serviço e o custo da etiqueta', rec.media && rec.media.service === 'ComfyUI pago' && near(rec.media.cost, 0.13), rec);
  check('o terminal diz quem desenhou e quanto custou', /Imagem feita pelo ComfyUI pago \(BananaTeste:banana-pro\), US\$ 0,13/.test(bot.logs));

  r = await draw(null, { caption: '!meme ele de rei', ...PHOTO });
  g = graph(r);
  const upload = comfy.uploads.at(-1);
  check('com foto: a foto vai para o ComfyUI, em JPEG', !r.local && r.calls.length === 1 && upload && upload.bytes.includes(Buffer.from([0xff, 0xd8, 0xff])), show(r));
  check('e entra no nó pelo LoadImage, na primeira linha das fotos', g[2]?.class_type === 'LoadImage' && g[2].inputs.image === 'whatsapp-bot/foto-1.jpg [temp]' && JSON.stringify(g[1].inputs['images.image_1']) === '["2",0]', g);
  check('com foto, o formato segue a foto', g[1]?.inputs.aspect_ratio === 'auto', g);

  // ----- vídeo -----
  check('escolher o Kling para o Vídeo e para o Vídeo com foto', !(await refused(save(bot, { VIDEO_CLOUD_MODEL: 'comfy/KlingTeste:k-pro', VIDEO_PHOTO_CLOUD_MODEL: 'comfy/KlingTeste:k-flash' }))));
  bot.ai.reply = () => 'A cat dancing on a rooftop at sunset, smooth camera';
  r = await film('!video um gato dançando');
  g = graph(r);
  check('o ComfyUI pago filma', !r.local && r.calls.length === 1 && r.sent.method === 'sendVideo' && r.sent.video?.head.includes('ftyp'), show(r));
  check('o modelo escolhido, com os campos dele pelo nome com ponto', g[1]?.inputs.model === 'k-pro' && /cat dancing/.test(g[1].inputs['model.prompt']) && g[1].inputs['model.duration'] === 5, g);
  check('720p, quadrado e com som', g[1]?.inputs['model.resolution'] === '720p' && g[1].inputs['model.aspect_ratio'] === '1:1' && g[1].inputs.generate_audio === true, g);
  check('guarda em MP4 (H.264) na pasta do bot', g[3]?.class_type === 'SaveVideo' && g[3].inputs.format === 'mp4' && g[3].inputs['format.codec'] === 'h264' && /^whatsapp-bot\//.test(g[3].inputs.filename_prefix) && JSON.stringify(g[3].inputs.video) === '["1",0]', g);
  check('e baixa da pasta de saída', /filename=pago_00001_\.mp4/.test(comfy.views.at(-1) || '') && /subfolder=whatsapp-bot/.test(comfy.views.at(-1)) && /type=output/.test(comfy.views.at(-1)), comfy.views);
  rec = await last();
  check('custo de 5 s em 720p', rec.media && rec.media.kind === 'video' && near(rec.media.cost, 0.5), rec);

  r = await film(null, { caption: '!video ele pulando', ...PHOTO });
  g = graph(r);
  check('com foto: o modelo que só anima foto', !r.local && r.calls.length === 1 && g[1]?.inputs.model === 'k-flash', show(r));
  check('a foto entra como o primeiro quadro', g[2]?.class_type === 'LoadImage' && JSON.stringify(g[1]?.inputs['model.first_frame']) === '["2",0]' && !('model.resolution' in (g[1]?.inputs || {})), g);

  // ----- música -----
  check('escolher a música', !(await refused(save(bot, { MUSIC_CLOUD_MODEL: 'comfy/MusicaTeste' }))));
  bot.ai.reply = ({ messages: [system] }) => (/música|jingle/i.test(system.content) ? JSON.stringify({ title: 'Churras', lyrics: LYRICS }) : 'forro');
  r = await sing('!musica forro churrasco');
  g = graph(r);
  const seconds = g[1]?.inputs.duration;
  check('o ComfyUI pago canta', !r.local && r.calls.length === 1 && r.sent.audio?.type === 'audio/mpeg', show(r));
  check('a letra vai no campo da letra, e o pedido leva o estilo', g[1]?.inputs.lyrics === LYRICS && /Sung in Brazilian Portuguese/.test(g[1].inputs.prompt) && !/linha um do forró/.test(g[1].inputs.prompt), g);
  check('com a duração da música', Number.isInteger(seconds) && seconds >= 15 && seconds <= 180 && new RegExp(`about ${seconds} seconds`).test(g[1].inputs.prompt), g);
  check('guarda em MP3', g[3]?.class_type === 'SaveAudioAdvanced' && g[3].inputs.format === 'mp3' && g[3].inputs['format.quality'] === 'V0', g);
  rec = await last();
  check('o custo pela duração', rec.media && rec.media.kind === 'music' && near(rec.media.cost, 0.002 * seconds), rec);

  // ----- a chave não aparece -----
  const panel = JSON.stringify([await bot.api('/api/ia'), await models()]);
  check('a chave não aparece no painel nem no terminal', !panel.includes(KEY) && !bot.logs.includes(KEY));

  // ----- falhas: a GPU faz no lugar -----
  comfy.finish = () => ({ error: 'Content moderation: the request was flagged as inappropriate' });
  r = await draw('!meme segunda');
  check('o filtro do nó barrou: a GPU desenha', r.local && r.calls.length === 1, show(r));
  check('e o terminal avisa', /ComfyUI pago: o serviço recusou o pedido\. O ComfyUI faz a imagem/.test(bot.logs));
  comfy.finish = () => null;
  comfy.refuse = { status: 400, body: { error: { type: 'invalid_prompt', message: 'Cannot execute because node BananaTeste does not exist.' }, node_errors: {} } };
  r = await draw('!meme terça');
  check('o nó sumiu do ComfyUI: a GPU desenha', r.local && r.calls.length === 1 && /o nó não está no seu ComfyUI/.test(bot.logs), show(r));
  comfy.refuse = null;
  r = await draw('!meme quarta');
  check('e a imagem fica um tempo na GPU, sem novos pedidos', r.local && r.calls.length === 0, show(r));
  comfy.finish = () => ({ error: 'Payment Required: Please add credits to your account to use this node.' });
  r = await film('!video um gato correndo');
  check('sem crédito na Comfy: a GPU filma', r.local && r.calls.length === 1, show(r));
  r = await sing('!musica forro de novo');
  check('e o saldo vale para tudo: a música também vai para a GPU', r.local && r.calls.length === 0, show(r));
  svc = await service();
  check('a aba Conectores mostra o problema', /sem crédito/.test(svc.last?.error || ''), svc);
  comfy.finish = () => 'rodando';

  // ----- desconectar -----
  await bot.api('/api/ia/desconectar', { id: 'comfy' });
  m = await models();
  check('desconectar volta tudo para a GPU', ['IMAGE_CLOUD_MODEL', 'VIDEO_CLOUD_MODEL', 'VIDEO_PHOTO_CLOUD_MODEL', 'MUSIC_CLOUD_MODEL'].every((k) => m.values[k] === ''), m.values);
  comfy.balance = { status: 404, body: { message: 'customer not found' } };
  check('uma conta que nunca usou conecta, com saldo zero', !(await refused(bot.api('/api/ia/conectar', { id: 'comfy', key: KEY }))) && near((await service()).balance, 0));
}));
