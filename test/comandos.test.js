'use strict';
/** Os comandos no Telegram e no WhatsApp: o que o grupo manda e o que o bot responde. */
const fs = require('fs');
const path = require('path');

const { ADMIN, ANA, BIA, GROUP, OTHER_GROUP, WA_GROUP, openBot, withBot } = require('./helpers/bot');
const { ME, TOKEN } = require('./helpers/fake-telegram');
const { sleep, suite, waitFor } = require('./helpers/suite');

const escreve = (texto) => () => texto;

suite('conversa: formatação, menções, entradas e grupos', async ({ check }) => {
  // duas mensagens de quando o bot estava desligado: entram no histórico, mas não são respondidas
  const bot = await openBot({ start: false, env: { GROUP_COMMANDS: '-555@tg:clima,quiz', ALLOWED_GROUPS: `${WA_GROUP},${GROUP.id}@tg,-555@tg` } });
  try {
    const antes = Math.floor(Date.now() / 1000) - 600;
    bot.say('!piada velha', { from: BIA, date: antes });
    bot.say('eu amo pizza de abacaxi demais', { from: BIA, date: antes });
    bot.launch();
    check('conecta no Telegram sem o WhatsApp estar pronto', await bot.sees(/Telegram conectado: @zoeira_bot/), bot.logs);
    check('avisa do Privacy Mode ligado', await bot.sees(/Privacy Mode está ligado/), bot.logs);
    await sleep(500);
    check('comando atrasado não é respondido', bot.telegram.sent.length === 0, bot.telegram.sent);

    let r = await bot.ask('!Pesquisa quem foi Tesla?', { count: 2 });
    check('!Pesquisa: aviso e resposta, respondendo à mensagem', r.sent.length === 2 && r.sent.every((c) => c.chat_id === String(GROUP.id) && c.reply_parameters.message_id), r.sent);
    check('menção com link, nome escapado e negrito', r.sent[1]?.text === '<a href="tg://user?id=101">@Ana &lt;3 Souza</a> Resposta <b>forte</b> da IA &lt;ok&gt; &amp; tal', r.sent[1]);
    r = await bot.ask('/pesquisa@zoeira_bot oi', { count: 2 });
    check('/pesquisa@bot vale como !pesquisa', r.sent.length === 2, r.sent);

    let mark = bot.mark();
    bot.say('/help');
    bot.say('/pesquisa@outro_bot oi');
    bot.say('papo normal');
    await sleep(500);
    check('/comando de outro bot e conversa comum são ignorados', bot.since(mark).length === 0, bot.since(mark));

    r = await bot.ask('!comandos');
    check('!Comandos sai formatado', /<b>IA &amp; Utilidades<\/b>/.test(r.text), r.text);
    r = await bot.ask('/votacao pizza hoje?');
    check('/votacao sem acento abre a votação', /abriu a votação: "pizza hoje\?"/.test(r.text), r.text);
    r = await bot.ask('!vote sim', { from: BIA });
    check('!vote conta o voto', /SIM 1 x NÃO 0/.test(r.text), r.text);
    mark = bot.mark();
    await bot.api('/api/jogos/encerrar', { chatJid: `${GROUP.id}@tg` });
    check('encerrar o jogo pelo painel responde no grupo', await waitFor(() => /VOTAÇÃO ENCERRADA/.test(bot.textSince(mark))), bot.since(mark));

    // menções
    bot.say('hoje eu acordei cedo e fui correr na praia');
    bot.say('eu odeio correr, prefiro dormir', { from: BIA });
    await sleep(300);
    r = await bot.ask('!zoa @ana_s', { from: BIA, count: 2, entities: [{ type: 'mention', offset: 5, length: 6 }] });
    check('!Zoa @usuario acha a pessoa pelo @', /fui correr na praia/.test(JSON.stringify(r.ai[0])), r.ai[0]);
    r = await bot.ask('!duelo @ana_s Bia', { count: 2, entities: [{ type: 'mention', offset: 7, length: 6 }, { type: 'text_mention', offset: 14, length: 3, user: BIA }] });
    check('!Duelo com @usuario e com menção por nome', /julgar Ana &lt;3 Souza vs Bia/.test(r.text) && /prefiro dormir/.test(JSON.stringify(r.ai[0])), r.text);
    r = await bot.ask('!duelo @fulano @beltrano', { entities: [{ type: 'mention', offset: 7, length: 7 }, { type: 'mention', offset: 15, length: 9 }] });
    check('!Duelo com desconhecidos usa os @', /fulano vs beltrano/.test(r.text), r.text);
    r = await bot.ask('!quemdisse abacaxi');
    check('!QuemDisse acha a mensagem de quando o bot estava desligado', /Bia .*pizza de abacaxi/.test(r.text), r.text);
    r = await bot.ask('!top10');
    check('!Top10', /Quem mais encheu o saco/.test(r.text), r.text);

    // envio: texto longo, marcação cruzada, limite do Telegram e tópicos
    bot.ai.reply = escreve('linha com texto\n'.repeat(700));
    r = await bot.ask('!pesquisa longa', { count: 4 });
    check('resposta longa vira várias mensagens', r.sent.length >= 4 && r.sent.filter((c) => c.reply_parameters).length === 2, r.sent.map((c) => c.text?.length));
    bot.ai.reply = escreve('cruzado *a _b* c_ e **forte** e 2*3*4 a_b_c');
    r = await bot.ask('!pesquisa cruz', { count: 2 });
    check('marcação cruzada não quebra o envio', /<b>a _b<\/b> c_ e <b>forte<\/b> e 2\*3\*4 a_b_c/.test(r.text), r.text);
    bot.ai.reply = null;
    bot.telegram.limit429 = 1;
    r = await bot.ask('!vote');
    check('quando o Telegram pede calma, espera e manda', r.sent.length === 1, r.sent);
    mark = bot.mark();
    r = await bot.ask('!10seg', { is_topic_message: true, message_thread_id: 42 });
    check('responde no tópico certo', r.sent[0]?.message_thread_id === 42, r.sent);
    bot.say('eu pago', { from: BIA });
    check('!10seg: quem fala paga', await waitFor(() => /Bia não aguentou/.test(bot.textSince(mark))), bot.textSince(mark));

    // entradas e saídas
    r = await bot.ask(null, { from: ADMIN, new_chat_members: [{ id: 300, first_name: 'Novato' }] });
    check('boas-vindas com o nome', /Novato/.test(r.text), r.text);
    r = await bot.ask(null, { from: ADMIN, left_chat_member: { id: 300, first_name: 'Novato' } });
    check('despedida com o nome', /Novato/.test(r.text), r.text);
    r = await bot.ask(null, { from: ADMIN, ms: 300, new_chat_members: [ME] });
    check('o próprio bot entrando não gera boas-vindas', r.sent.length === 0, r.sent);

    // quem não está na lista, conversa privada e admin
    r = await bot.ask('!pesquisa oi', { chat: { ...OTHER_GROUP, title: 'Estranhos' }, ms: 400 });
    check('grupo não liberado: silêncio, e o ID aparece no terminal', r.sent.length === 0 && bot.logs.includes(`"Estranhos" (${OTHER_GROUP.id}@tg)`), r.sent);
    const privado = { id: 101, type: 'private' };
    r = await bot.ask('!pesquisa oi', { chat: privado, ms: 300 });
    check('conversa privada desligada: ignora', r.sent.length === 0, r.sent);
    r = await bot.ask('/start', { chat: privado });
    check('/start responde com o ID', /101@tg/.test(r.text), r.text);
    r = await bot.ask('!grupos', { from: ADMIN, count: 2 });
    check('!Grupos de admin vai para o privado', r.sent[0]?.chat_id === '900' && r.sent[0].text.includes(`Galera TG — ${GROUP.id}@tg (12 membros)`) && r.sent[1]?.chat_id === String(GROUP.id), r.sent);
    r = await bot.ask('!grupos', { from: { id: 901, first_name: 'SemStart' } });
    check('!Grupos de admin que nunca mandou /start: explica', /manda \/start/.test(r.text), r.text);
    r = await bot.ask('!grupos');
    check('!Grupos de quem não é admin é recusado', /só pra quem está por trás/.test(r.text), r.text);

    // um grupo comum vira supergrupo e muda de ID
    bot.say(null, { chat: { id: -555, type: 'group', title: 'Velho' }, migrate_to_chat_id: OTHER_GROUP.id });
    await bot.sees(/mudou de ID/);
    const salvo = JSON.parse(fs.readFileSync(path.join(bot.dir, 'data/painel.json'), 'utf8')).overrides;
    check('grupo que mudou de ID leva as regras', salvo.ALLOWED_GROUPS === `${WA_GROUP},${GROUP.id}@tg,${OTHER_GROUP.id}@tg` && salvo.GROUP_COMMANDS === `${OTHER_GROUP.id}@tg:clima,quiz`, salvo);
    r = await bot.ask('!piada', { chat: OTHER_GROUP });
    check('comando não liberado no grupo é recusado', /não é liberado nesse grupo/.test(r.text), r.text);

    // WhatsApp, só agora
    let grupos = (await bot.api('/api/config')).groups;
    check('painel com o WhatsApp fora: só os grupos do Telegram, com o motivo', grupos.ok && grupos.missing && grupos.groups.some((g) => g.id === `${GROUP.id}@tg` && g.members === 12 && g.app === 'telegram'), grupos);
    bot.order('ready');
    await bot.sees(/WhatsApp conectado/);
    await sleep(100);
    grupos = (await bot.api('/api/config?atualizar=1')).groups;
    check('painel com os dois apps: todos os grupos juntos', grupos.groups.length === 3 && !grupos.missing, grupos);
    mark = bot.mark();
    bot.whatsapp.length = 0;
    bot.order('message', { from: WA_GROUP, author: '5511911111111@c.us', body: '!Pesquisa oi zap' });
    const noZap = () => bot.whatsapp.filter((m) => m.wa === 'send');
    await waitFor(() => noZap().length >= 2);
    check('WhatsApp responde com menção, e nada vaza para o Telegram', noZap().length === 2 && noZap()[1].content === '@5511911111111 Resposta *forte* da IA <ok> & tal' && noZap()[1].options.mentions[0] === '5511911111111@c.us' && bot.since(mark).length === 0, [noZap(), bot.since(mark)]);

    check('nenhuma mensagem recusada por formatação', !bot.telegram.sent.some((c) => c.method === 'REJEITADO'));
    check('o token não aparece no terminal', !bot.logs.includes(TOKEN));
    check('nenhum erro inesperado no terminal', !/❌|não tratad/i.test(bot.logs), bot.logs.split('\n').filter((l) => /❌|não tratad/i.test(l)));
  } finally {
    await bot.close();
  }
});

suite('mídia: imagem, figurinha, música e vídeo', async ({ check }) => {
  await withBot({}, async (bot) => {
    const letra = '[Verse]\nlinha um do forró\nlinha dois do pó\nlinha três do sol\nlinha quatro só\n[Chorus]\nrefrão um\nrefrão dois';
    bot.ai.reply = ({ messages: [system] }) => {
      if (/meme/i.test(system.content)) return '{"caption":"piada","prompt":"a cat"}';
      if (/música|jingle/i.test(system.content)) return JSON.stringify({ title: 'Churras', lyrics: letra });
      return 'A man walking slowly in the rain, cinematic lighting';
    };
    const espera = async (metodo, texto, extra) => {
      const mark = bot.mark();
      bot.say(texto, extra);
      const enviado = await waitFor(() => bot.since(mark).find((c) => c.method === metodo));
      return { enviado, tudo: bot.since(mark), mark };
    };

    let r = await espera('sendPhoto', '!meme segunda-feira');
    check('!Meme manda a imagem', r.enviado?.photo?.type === 'image/png' && r.enviado.photo.size > 1000, r.tudo);
    bot.whatsapp.length = 0;
    r = await espera('sendPhoto', null, { caption: '!meme na lua', photo: [{ file_id: 'p' }, { file_id: 'g' }] });
    check('!Meme na legenda de uma foto usa a foto', bot.whatsapp.some((m) => m.gen === 'meme' && m.withPhoto), bot.whatsapp);
    r = await espera('sendSticker', '!figurinha oi', { reply_to_message: { message_id: 5, date: 1, from: BIA, chat: GROUP, photo: [{ file_id: 'g' }] } });
    check('!Figurinha respondendo uma foto vira WEBP de até 512 KB', r.enviado?.sticker?.type === 'image/webp' && /^RIFF/.test(r.enviado.sticker.head) && r.enviado.sticker.size < 512000, r.tudo);
    r = await espera('sendAudio', '!musica forro churrasco do Bruno');
    await waitFor(() => /Churras/.test(bot.textSince(r.mark)));
    check('!Musica manda o áudio e a letra', r.enviado?.audio?.type === 'audio/mpeg' && /<b>Churras<\/b>/.test(bot.textSince(r.mark)), bot.since(r.mark));
    r = await espera('sendVideo', `!video um homem ${'muito '.repeat(300)}longe`);
    check('!Video manda o vídeo, com a legenda cortada no limite', r.enviado?.video?.type === 'video/mp4' && r.enviado.caption.length > 500, r.tudo);
  });
});
