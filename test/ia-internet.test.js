'use strict';
/** Os modelos pagos: conectar, escolher, responder o grupo e voltar para a IA local quando não dá. */
const fs = require('fs');
const path = require('path');

const { BIA, WA_GROUP, listen, withBot } = require('./helpers/bot');
const { KEYS, cloudEnv, createCloud, questionOf, systemOf } = require('./helpers/fake-cloud');
const { KEY: MCP_KEY, createMcp } = require('./helpers/fake-mcp');
const { sleep, suite, waitFor } = require('./helpers/suite');
const chat = require('../src/services/cloud/chat');

async function withCloud(script, env = {}) {
  const cloud = createCloud();
  const port = await listen(cloud.server);
  try {
    await withBot({ env: { ...cloudEnv(port), ...env } }, (bot) => script(bot, cloud, port));
  } finally {
    cloud.server.closeAllConnections();
    cloud.server.close();
  }
}

const ANSWER = /Resposta|😔/; // antes dela vem o "contando uma piada..."
const refused = async (promise) => promise.then((data) => data.error || '', (err) => err.message);
const useModel = (bot, model, more = {}) => bot.api('/api/config', { changes: { AI_CLOUD_MODEL: model, ...more }, view: 'modelos' });
const LOCAL = /Resposta \*?<?b?>?forte|Resposta .{0,3}forte/;
const CLOUD = /Resposta da internet/;

suite('modelos pagos: conectar e escolher', ({ check }) => withCloud(async (bot, cloud, port) => {
  const services = async () => (await bot.api('/api/ia')).services;
  let r = await bot.ask('!piada gato', { until: ANSWER });
  check('sem nada conectado, responde a IA local', LOCAL.test(r.text) && r.ai.length === 1 && cloud.calls.length === 0, r);
  let list = await services();
  check('começam os quatro desconectados (o ComfyUI pago também)', list.map((s) => s.id).join() === 'anthropic,openai,gemini,comfy' && list.every((s) => !s.connected && s.key === null), list);

  check('chave errada não é salva', /não aceitou a chave/.test(await refused(bot.api('/api/ia/conectar', { id: 'anthropic', key: 'errada' }))) && !(await services())[0].connected);
  check('chave com espaço é recusada antes de sair', /não parece certa/.test(await refused(bot.api('/api/ia/conectar', { id: 'openai', key: 'a b' }))));
  for (const id of ['anthropic', 'openai', 'gemini']) await bot.api('/api/ia/conectar', { id, key: KEYS[id] });
  list = await services();
  check('os três conectam', list.filter((s) => s.id !== 'comfy').every((s) => s.connected && s.key === 'painel'), list);
  check('conectar não pergunta nada a nenhum modelo', cloud.calls.length === 0);

  const added = await bot.api('/api/ia/adicionar', { name: 'Meu <i>serviço', url: `http://127.0.0.1:${port}/outro/v1/`, key: KEYS.outro });
  check('um quarto serviço entra pelo endereço', added.added === 'meu-i-servico' && added.keyTested === true && added.services.length === 5, added);
  check('o mesmo endereço não entra duas vezes', /já está na lista/.test(await refused(bot.api('/api/ia/adicionar', { url: `http://127.0.0.1:${port}/outro/v1`, key: KEYS.outro }))));
  check('endereço de fora sem https é recusado', /https/.test(await refused(bot.api('/api/ia/adicionar', { url: 'http://site.com/v1', key: 'x' }))));
  check('página que não é serviço de IA é recusada', (await refused(bot.api('/api/ia/adicionar', { url: `${bot.panelUrl}/`, key: 'x' }))).length > 5);

  const everything = JSON.stringify([added, await services(), await bot.api('/api/modelos'), await bot.api('/api/estado')]);
  check('nenhuma chave volta para a página nem aparece no terminal', !/SEGREDO/.test(everything) && !/SEGREDO/.test(bot.logs));
  const file = path.join(bot.dir, 'data/ia-servicos.json');
  check('o arquivo das chaves é só do dono', (fs.statSync(file).mode & 0o777) === 0o600 && /SEGREDO/.test(fs.readFileSync(file, 'utf8')));

  const { cloud: { services: withModels }, text } = await bot.api('/api/modelos');
  const names = Object.fromEntries(withModels.map((s) => [s.id, s.models.map((m) => m.id)]));
  check('Anthropic: do mais novo ao mais antigo, sem os aposentados', names.anthropic.join() === 'claude-opus-5-5,claude-haiku-4-5', names);
  check('OpenAI: só os de texto, sem a versão por data repetida', names.openai.join() === 'gpt-6.2-sol,gpt-5.4-mini', names);
  check('Gemini: só os de texto, sem o "models/"', names.gemini.slice().sort().join() === 'gemini-3.1-pro-preview,gemini-3.8-flash', names);
  check('outro serviço: só os que escrevem texto', names['meu-i-servico'].slice().sort().join() === 'empresa/modelo-bom,empresa/sem-preco', names);
  const price = (id, model) => withModels.find((s) => s.id === id).models.find((m) => m.id === model).price;
  check('preço da tabela e "não sei" para o que não está nela', price('anthropic', 'claude-opus-5-5').join() === '4,20' && price('openai', 'gpt-5.4-mini') === null);
  check('os locais continuam na lista', text.models.map((m) => m.id).join() === 'modelo,modelo-b');

  // escolher
  check('serviço que não existe', /modelo da lista/.test(await refused(useModel(bot, 'nada/x'))));
  check('modelo sem serviço', /modelo da lista/.test(await refused(useModel(bot, 'claude'))));
  cloud.fail = () => 'credito';
  check('sem crédito: não salva e diz por quê', /sem crédito/.test(await refused(useModel(bot, 'anthropic/claude-opus-5-5'))) && (await bot.api('/api/modelos')).values.AI_CLOUD_MODEL === '');
  cloud.fail = null;
  let m = await useModel(bot, 'anthropic/claude-opus-5-5');
  check('com crédito: salva, sem mexer no modelo local', m.values.AI_CLOUD_MODEL === 'anthropic/claude-opus-5-5' && m.values.AI_MODEL === 'modelo' && m.preloading === false, m.values);
  check('a aba Agora mostra quem responde', (await bot.api('/api/estado')).ai.cloud.model === 'claude-opus-5-5');

  // cada formato responde o grupo
  for (const [model, service, where] of [
    ['anthropic/claude-opus-5-5', 'anthropic', '/messages'], ['openai/gpt-6.2-sol', 'openai', '/responses'],
    ['gemini/gemini-3.8-flash', 'gemini', '/models/gemini-3.8-flash:generateContent'], ['meu-i-servico/empresa/modelo-bom', 'outro', '/chat/completions'],
  ]) {
    await useModel(bot, model);
    cloud.calls.length = 0;
    r = await bot.ask('!piada gato', { until: ANSWER });
    const [call] = cloud.calls;
    check(`${service}: responde o grupo, sem a IA local`, CLOUD.test(r.text) && r.ai.length === 0 && cloud.calls.length === 1 && call.service === service && call.path === where, { r, call });
    check(`${service}: leva a persona, a tarefa e a segurança`, /bot de um grupo[\s\S]*piada[\s\S]*REGRAS DE SEGURANÇA/i.test(systemOf(call.body)) && /gato/.test(questionOf(call.body)), call.body);
    check(`${service}: não leva nome, grupo nem número`, !/Ana|Souza|Galera|1001111/.test(JSON.stringify(call.body)));
    check(`${service}: não manda a criatividade da IA local`, !('temperature' in call.body));
  }
  const costs = { anthropic: 0.014, openai: 0.007, gemini: 0.00525, 'meu-i-servico': 0.0105 }; // 1.000 tokens de pedido e 500 de resposta
  const used = (await services()).filter((s) => s.id in costs).map((s) => [s.id, s.usage.calls, s.usage.cost]);
  check('o gasto usa o preço de cada um', used.every(([id, calls, cost]) => calls >= 2 && Math.abs(cost - calls * costs[id]) < 1e-9), used);

  // o formato de cada um
  await useModel(bot, 'anthropic/claude-opus-5-5');
  cloud.calls.length = 0;
  await bot.ask('!piada gato', { until: ANSWER });
  check('Claude: esforço pedido no lugar certo e espaço para pensar', cloud.calls[0].body.output_config.effort === 'medium' && cloud.calls[0].body.max_tokens >= 16000, cloud.calls[0].body);
  await useModel(bot, 'anthropic/claude-haiku-4-5');
  cloud.calls.length = 0;
  await bot.ask('!piada gato', { until: ANSWER });
  check('Claude que não aceita esforço não o recebe', !('output_config' in cloud.calls[0].body), cloud.calls[0].body);
  await useModel(bot, 'openai/gpt-6.2-sol');
  cloud.calls.length = 0;
  await bot.ask('!piada gato', { until: ANSWER });
  check('OpenAI: pede para não guardar a conversa', cloud.calls[0].body.store === false);
  await useModel(bot, 'meu-i-servico/empresa/modelo-bom');
  cloud.calls.length = 0;
  await bot.ask('!piada gato', { until: ANSWER });
  check('outro serviço: respeita o teto do modelo e não manda campo que ele pode não ter', cloud.calls[0].body.max_tokens === 9000 && !('reasoning_effort' in cloud.calls[0].body), cloud.calls[0].body);
  cloud.fail = (service, body) => (service === 'openai' && body.reasoning ? 'pedido' : null);
  await useModel(bot, 'openai/gpt-5.4-mini');
  cloud.calls.length = 0;
  r = await bot.ask('!piada gato', { until: ANSWER });
  check('modelo que recusa um campo opcional: aprende e responde sem ele', CLOUD.test(r.text) && cloud.calls.length === 1 && !cloud.calls[0].body.reasoning, cloud.calls);
  cloud.fail = null;

  // desconectar
  const gone = await bot.api('/api/ia/desconectar', { id: 'openai' });
  check('apagar a chave em uso volta para a IA local', gone.inUse === null && !gone.services[1].connected && (await bot.api('/api/modelos')).values.AI_CLOUD_MODEL === '', gone);
  r = await bot.ask('!piada gato', { until: ANSWER });
  check('e o grupo é respondido por ela', LOCAL.test(r.text) && r.ai.length === 1);
  const spent = (await bot.api('/api/ia')).spent;
  await bot.api('/api/ia/desconectar', { id: 'meu-i-servico' });
  const after = await bot.api('/api/ia');
  check('remover um serviço tira da lista, mas o gasto do mês continua', after.services.length === 4 && after.spent === spent && spent > 0, after);
}));

suite('modelos pagos: reserva, limite e privacidade', ({ check }) => withCloud(async (bot, cloud) => {
  await bot.api('/api/ia/conectar', { id: 'anthropic', key: KEYS.anthropic });
  await useModel(bot, 'anthropic/claude-opus-5-5');
  const again = () => bot.api('/api/ia/conectar', { id: 'anthropic', key: KEYS.anthropic }); // reconectar tira a pausa
  const ask = async (text = '!piada gato', options = {}) => {
    cloud.calls.length = 0;
    return bot.ask(text, { until: ANSWER, ...options });
  };

  // a reserva
  let r;
  for (const [problem, why] of [['credito', /sem crédito/], ['limite', /limite de gasto/], ['chave', /não aceitou a chave/], ['sobrecarga', /fora do ar/], ['pedido', /bad thing/]]) {
    cloud.fail = () => problem;
    r = await ask('!piada gato', { ms: 15000 });
    check(`falha (${problem}): a IA local responde e o terminal diz por quê`, LOCAL.test(r.text) && r.ai.length === 1 && why.test(r.logs) && /A IA local responde/.test(r.logs), r);
    const { status } = (await bot.api('/api/modelos')).cloud;
    if (problem !== 'pedido') {
      check(`falha (${problem}): o painel mostra que parou`, status.ready === false && why.test(status.why), status);
      r = await ask();
      check(`falha (${problem}): o próximo pedido nem tenta`, LOCAL.test(r.text) && cloud.calls.length === 0, cloud.calls);
    } else check('um pedido recusado não para o serviço', status.ready === true, status);
    cloud.fail = null;
    await again();
  }
  check('a chave repetida no erro do serviço não aparece', !/SEGREDO/.test(bot.logs));
  for (const [what, reply] of [['recusa do serviço', { stop: 'refused' }], ['recusa escrita', 'RECUSO.'], ['resposta vazia', { text: '', stop: 'cut' }]]) {
    cloud.reply = () => reply;
    r = await ask();
    check(`${what}: a IA local responde`, LOCAL.test(r.text) && !/RECUSO/.test(r.text) && cloud.calls.length === 1, r);
  }
  cloud.reply = () => '## Título\n**forte** e *fraco*, 2 ** 3';
  r = await ask(undefined, { until: /Título/ });
  check('o destaque do Markdown vira o do WhatsApp', !/\*\*forte|##/.test(JSON.stringify(r.sent)) && /Título/.test(r.text), r.text);
  cloud.reply = () => 'Resposta da internet';

  // o que sai do bot
  await ask('!piada do @5511999998888');
  check('a menção não leva o número da pessoa', !/99999/.test(JSON.stringify(cloud.calls[0].body)) && /@alguém/.test(questionOf(cloud.calls[0].body)), cloud.calls[0]);
  bot.say('a senha do cofre é 123');
  await sleep(200);
  for (const command of ['!resumo', '!zoa ana']) {
    r = await ask(command, { until: CLOUD });
    check(`${command}: também vai para o serviço, com a conversa`, cloud.calls.length === 1 && /cofre/.test(questionOf(cloud.calls[0].body)) && r.ai.length === 0, r);
  }
  await bot.api('/api/config', { changes: { AI_CLOUD_GROUP_MESSAGES: 'false' } });
  for (const command of ['!resumo', '!zoa ana']) {
    r = await ask(command, { until: LOCAL });
    check(`${command}: com a conversa desligada no painel, fica na IA local`, cloud.calls.length === 0 && r.ai.length === 1 && /cofre/.test(JSON.stringify(r.ai)), r);
  }

  // !pesquisa sem a busca do serviço: as conferências da memória ao mesmo tempo
  await bot.api('/api/config', { changes: { AI_CLOUD_SEARCH: 'false' } });
  let now = 0, most = 0;
  cloud.reply = async () => { now++; most = Math.max(most, now); await sleep(150); now--; return 'Resposta da internet'; };
  r = await ask('!pesquisa quem foi campeão em 2099?', { until: CLOUD });
  check('sem a busca, o !pesquisa confere a memória em paralelo', cloud.calls.length === 4 && most === 2 && r.ai.length === 0 && cloud.calls.every((c) => !c.body.tools), { most, calls: cloud.calls.length });
  check('um ano que ainda não passou também leva a data de hoje', cloud.calls.every((c) => /^Agora é/.test(questionOf(c.body))), questionOf(cloud.calls[0].body));
  r = await ask('!pesquisa quem foi campeão em 1998?', { until: CLOUD });
  check('um ano passado não leva', cloud.calls.every((c) => !/Agora é/.test(questionOf(c.body))), questionOf(cloud.calls[0].body));
  await bot.api('/api/config', { changes: { AI_CLOUD_SEARCH: 'true' } });

  // fora da fila da GPU: um pedido de texto não espera a IA local
  cloud.reply = () => 'Resposta da internet';
  let free;
  const held = new Promise((resolve) => { free = resolve; });
  const localServer = bot.ai.server.listeners('request')[0];
  bot.ai.server.removeAllListeners('request');
  bot.ai.server.on('request', async (req, res) => { if (req.url === '/v1/chat/completions') await held; localServer(req, res); });
  bot.say('!resumo');
  await waitFor(async () => (await bot.api('/api/estado')).queue.running.length === 1);
  r = await ask('!piada gato', { until: CLOUD, ms: 4000, from: BIA });
  check('com a GPU ocupada, o texto sai na hora', r.answered && (await bot.api('/api/estado')).queue.running.length === 1, r);
  cloud.fail = () => 'credito';
  bot.say('!piada pato', { from: BIA });
  const waiting = await waitFor(async () => (await bot.api('/api/estado')).queue.waiting.length === 1);
  check('se o serviço falha, a reserva espera a vez na fila', !!waiting);
  const [job] = (await bot.api('/api/estado')).queue.waiting;
  await bot.api('/api/controle', { acao: 'cancelar', id: job.id });
  check('e pode ser cancelada pelo painel', !!(await waitFor(async () => (await bot.api('/api/historico')).records.find((r) => r.id === job.id && r.state === 'interrupted'))), (await bot.api('/api/historico')).records[0]);
  bot.say('!piada pato', { from: BIA });
  await waitFor(async () => (await bot.api('/api/estado')).queue.waiting.length === 1);
  const mark = bot.mark();
  free();
  check('e responde depois', !!(await waitFor(() => bot.since(mark).length >= 2)));
  cloud.fail = null;
  await again();

  // o histórico guarda quem respondeu e quanto custou
  await ask();
  await sleep(100);
  const [record] = (await bot.api('/api/historico')).records;
  check('o histórico guarda o serviço e o custo', record.ai.service === 'Anthropic' && record.ai.model === 'claude-opus-5-5' && Math.abs(record.ai.cost - 0.014) < 1e-9 && record.state === 'ok', record);

  // o limite do mês
  check('limite fora da faixa é recusado', /limite/.test(await refused(bot.api('/api/config', { changes: { AI_CLOUD_LIMIT_USD: '0' } }))));
  const file = path.join(bot.dir, 'data/ia-servicos.json');
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  await bot.stop();
  fs.writeFileSync(file, JSON.stringify({ ...saved, spend: { ...saved.spend, cost: 19.99 } }));
  await bot.start();
  check('ao ligar, o terminal diz quem responde', await bot.sees(/IA de texto na internet: claude-opus-5-5 \(Anthropic\)/));
  r = await ask();
  check('abaixo do limite, responde o serviço', CLOUD.test(r.text), r.text);
  r = await ask();
  check('no limite, a IA local assume', LOCAL.test(r.text) && cloud.calls.length === 0 && r.ai.length === 1, r);
  const { status } = (await bot.api('/api/modelos')).cloud;
  check('e o painel diz que é o limite', status.ready === false && /limite/.test(status.why), status);
  await bot.api('/api/config', { changes: { AI_CLOUD_LIMIT_USD: '50' } });
  check('com um limite maior, volta', CLOUD.test((await ask()).text));
}), { timeout: 120000 });

suite('sem modelo pago, tudo fica na IA local', ({ check }) => withCloud(async (bot, cloud) => {
  const COMMANDS = ['!pesquisa quem foi o campeão de 2026?', '!piada gato', '!receita bolo', '!traduza bom dia', '!resumo', '!zoa ana', '!quiz futebol'];
  bot.say('hoje eu dormi no trabalho');
  await sleep(200);
  const everything = async (when) => {
    for (const command of COMMANDS) {
      cloud.calls.length = 0;
      const r = await bot.ask(command, { until: /forte|😔|quiz/i, ms: 15000 });
      const sent = JSON.stringify(r.ai);
      check(`${when}: ${command.split(' ')[0]} usa a IA local`, r.ai.length >= 1 && cloud.calls.length === 0, { ai: r.ai.length, cloud: cloud.calls.length });
      check(`${when}: ${command.split(' ')[0]} não promete internet a ela`, !/Você tem uma busca na internet|única ferramenta/.test(sent) && /operacional ou a internet/.test(sent), sent.slice(0, 300));
    }
  };
  await everything('nada conectado');
  await bot.api('/api/ia/conectar', { id: 'anthropic', key: KEYS.anthropic });
  await everything('conectado, mas sem escolher o modelo');
  await useModel(bot, 'anthropic/claude-opus-5-5');
  check('com o modelo escolhido, muda', CLOUD.test((await bot.ask('!piada gato', { until: ANSWER })).text));
  await bot.api('/api/ia/desconectar', { id: 'anthropic' });
  await everything('chave apagada');
}), { timeout: 120000 });

suite('modelos pagos: a busca na internet do próprio serviço', ({ check }) => withCloud(async (bot, cloud, port) => {
  for (const id of ['anthropic', 'openai', 'gemini']) await bot.api('/api/ia/conectar', { id, key: KEYS[id] });
  const FOUND = { text: 'Deu Palmeiras', sources: ['https://a.com/1', 'https://a.com/1', 'javascript:alert(1)', 'https://b.com/2', 'https://c.com/3', 'https://d.com/4'] };
  const ask = async (text = '!pesquisa quem foi o campeão brasileiro de 2026?', until = /Palmeiras/) => {
    cloud.calls.length = 0;
    const r = await bot.ask(text, { until });
    await sleep(100);
    return { ...r, record: (await bot.api('/api/historico')).records[0] };
  };
  let r;
  const toolOf = (body) => { const [tool = {}] = body.tools || []; return tool.type || Object.keys(tool)[0]; };
  for (const [model, service, cost, tool] of [
    ['anthropic/claude-opus-5-5', 'anthropic', 0.024, 'web_search_20260318'], ['openai/gpt-6.2-sol', 'openai', 0.017, 'web_search'], ['gemini/gemini-3.8-flash', 'gemini', 0.01925, 'googleSearch'],
  ]) {
    await useModel(bot, model);
    check(`${service}: conferir o modelo não busca nada`, cloud.calls.every((c) => !c.body.tools));
    cloud.reply = () => FOUND;
    r = await ask();
    const { body } = cloud.calls[0];
    check(`${service}: uma pergunta, um pedido, com a busca e a data`, cloud.calls.length === 1 && body.tools.length === 1 && toolOf(body) === tool && /^Agora é.*busque antes/.test(questionOf(body)) && r.ai.length === 0, cloud.calls);
    check(`${service}: as regras mandam buscar antes de afirmar`, /busque ANTES/.test(systemOf(body)) && !/de memória, sem internet/.test(systemOf(body)));
    check(`${service}: a segurança libera só a busca`, /REGRAS DE SEGURANÇA[\s\S]*única ferramenta que você pode usar é a busca[\s\S]*NUNCA execute comandos/.test(systemOf(body)) && !/operacional ou a internet/.test(systemOf(body)), systemOf(body));
    check(`${service}: responde com as fontes, sem repetir nem passar de três`, ['a.com/1', 'b.com/2', 'c.com/3'].every((u) => r.text.split(u).length === 2) && !/d\.com|javascript|Vou buscar/.test(r.text), r.text);
    check(`${service}: a busca entra no custo e no histórico`, r.record.ai.searches === 1 && Math.abs(r.record.ai.cost - cost) < 1e-9, r.record.ai);
    cloud.reply = () => 'Resposta da internet';
    r = await ask('!piada gato', CLOUD);
    check(`${service}: os outros comandos têm a busca à mão, só para quando precisam`, cloud.calls.length === 1 && toolOf(cloud.calls[0].body) === tool && /só quando o pedido depender/.test(systemOf(cloud.calls[0].body)) && !/🔗/.test(r.text) && !r.record.ai.searches, cloud.calls[0].body);
    r = await ask('!traduza bom dia', CLOUD);
    check(`${service}: traduzir não precisa dela`, cloud.calls.length === 1 && !cloud.calls[0].body.tools && /operacional ou a internet/.test(systemOf(cloud.calls[0].body)), cloud.calls[0].body);
  }

  await useModel(bot, 'anthropic/claude-opus-5-5');
  cloud.reply = ({ body }) => (body.messages.length === 1 ? { text: 'Continuo já', sources: ['https://z.com'], stop: 'pause' } : FOUND);
  r = await ask();
  check('busca longa: o bot devolve o que veio e o serviço termina', cloud.calls.length === 2 && cloud.calls[1].body.messages[1].role === 'assistant' && !!cloud.calls[1].body.tools && !/Continuo já/.test(r.text), r.text);
  check('e o custo soma as duas partes', r.record.ai.searches === 2 && Math.abs(r.record.ai.cost - 0.048) < 1e-9, r.record.ai);

  cloud.reply = ({ body }) => (body.tools ? { stop: 'refused' } : 'Resposta da internet');
  r = await ask(undefined, LOCAL);
  check('recusou: a IA local responde, sem pagar por mais pedidos', cloud.calls.length === 1 && r.ai.length === 4, { cloud: cloud.calls.length, local: r.ai.length });
  cloud.reply = () => 'Resposta da internet';
  cloud.reply = () => FOUND;
  r = await ask('!piada a eleição de ontem');
  check('piada que precisou buscar também mostra a fonte', r.text.includes('https://a.com/1') && r.record.ai.searches === 1, r.text);
  cloud.reply = () => ({ text: '{"pergunta": "Quem venceu?", "resposta": "Palmeiras"}', sources: ['https://a.com/1'] });
  r = await ask('!quiz futebol', /Quem venceu/);
  check('no !quiz, o link não estraga a pergunta', /Quem venceu/.test(r.text) && !/a\.com/.test(r.text), r.text);

  // a busca não funciona, mas o modelo sim
  const search = async () => (await bot.api('/api/modelos')).cloud.status;
  check('o painel mostra que há busca', (await search()).search.ready === true, await search());
  cloud.reply = () => 'Resposta da internet';
  for (const problem of ['pedido', 'credito']) {
    cloud.fail = (service, body) => (body.tools ? problem : null);
    r = await ask(undefined, CLOUD);
    check(`busca que falha (${problem}): responde de memória, com o mesmo modelo`, r.ai.length === 0 && cloud.calls.filter((c) => !c.body.tools).length === 4 && /a busca na internet falhou/.test(r.logs), r.logs);
    r = await ask('!piada gato', CLOUD);
    check(`busca que falha (${problem}): os outros pedidos nem tentam`, cloud.calls.length === 1 && r.ai.length === 0, cloud.calls.length);
    const st = await search();
    check(`busca que falha (${problem}): o painel diz por quê, e o serviço segue no ar`, st.ready && !st.search.ready && st.search.why.length > 5, st);
    await bot.api('/api/ia/conectar', { id: 'anthropic', key: KEYS.anthropic });
    r = await ask('!piada gato', CLOUD);
    check(`busca que falha (${problem}) numa piada: responde sem ela`, r.ai.length === 0 && !cloud.calls.at(-1).body.tools && /sem a busca na internet/.test(r.logs), r.logs);
    await bot.api('/api/ia/conectar', { id: 'anthropic', key: KEYS.anthropic });
  }
  cloud.fail = (service) => (service === 'anthropic' ? 'sobrecarga' : null);
  r = await ask(undefined, LOCAL);
  check('serviço fora do ar: a IA local responde', r.ai.length === 4 && !(await search()).ready, r.ai.length);
  cloud.fail = null;

  await bot.api('/api/ia/adicionar', { name: 'Outro', url: `http://127.0.0.1:${port}/outro/v1`, key: KEYS.outro });
  await useModel(bot, 'outro/empresa/modelo-bom');
  r = await ask(undefined, CLOUD);
  check('serviço sem busca própria: de memória', cloud.calls.length === 4 && cloud.calls.every((c) => !c.body.tools), cloud.calls.length);
  check('e o painel avisa', (await search()).search.why === 'este serviço não busca na internet' && (await bot.api('/api/modelos')).cloud.services.map((s) => s.search).join() === 'true,true,true,false', await search());

  // o OpenRouter busca no formato da OpenAI
  const router = createCloud();
  const at = await listen(router.server);
  const answer = await chat.ask({ url: `http://127.0.0.1:${at}/outro/v1`, key: KEYS.outro, model: 'empresa/modelo-bom', system: 's', question: 'q', search: 5, maxTokens: 100, signal: AbortSignal.timeout(5000) });
  router.server.close();
  check('OpenRouter: pede a busca dele', router.calls[0].body.tools[0].type === 'openrouter:web_search' && answer.searches === 0 && answer.sources.length === 0, router.calls[0].body);
  check('e só ele', chat.canSearch({ url: 'https://openrouter.ai/api/v1' }) && !chat.canSearch({ url: 'https://api.groq.com/openai/v1' }) && !chat.canSearch({ url: 'https://openrouter.ai.golpe.com/v1' }));
}));

suite('modelos pagos: ferramentas, chave do .env e testes do painel', ({ check }) => withCloud(async (bot, cloud) => {
  const [first] = (await bot.api('/api/ia')).services;
  check('a chave do .env conecta sozinha', first.connected && first.key === 'env');
  check('e só se apaga no .env', /\.env/.test(await refused(bot.api('/api/ia/desconectar', { id: 'anthropic' }))));
  let r = await bot.ask('!piada gato', { until: ANSWER });
  check('o modelo do .env responde', CLOUD.test(r.text) && r.ai.length === 0, r);

  const runTest = async (body) => {
    const { test } = await bot.api('/api/prompts/testar', body);
    return waitFor(async () => { const { test: t } = await bot.api(`/api/prompts/teste?id=${test.id}`); return ['ok', 'erro'].includes(t.state) && t; });
  };
  const { prompts, model } = await bot.api('/api/prompts');
  const body = { key: 'piada', text: prompts.find((p) => p.key === 'piada').text, sample: 'Piada sobre: gato' };
  check('o teste de prompt já vem com o modelo do bot', model === 'anthropic/claude-opus-5-5');
  let t = await runTest(body);
  check('o teste usa o serviço', t.state === 'ok' && CLOUD.test(t.answer) && t.ai.service === 'Anthropic', t);
  t = await runTest({ ...body, model: 'modelo-b' });
  check('e também um modelo local', t.state === 'ok' && LOCAL.test(t.answer) && t.ai.model === 'modelo-b', t);
  cloud.fail = () => 'pedido';
  t = await runTest(body);
  check('no teste, a falha do serviço aparece, sem reserva', t.state === 'erro' && /bad thing/.test(t.error) && !/SEGREDO/.test(t.error), t);
  check('modelo que não existe', /não existe/.test(await refused(bot.api('/api/prompts/testar', { ...body, model: 'nada' }))));

  // no WhatsApp vale o mesmo
  cloud.fail = null;
  bot.order('message', { from: WA_GROUP, author: '5511911111111@c.us', body: '!piada gato' });
  check('responde também no WhatsApp', !!(await waitFor(() => bot.whatsapp.some((m) => CLOUD.test(JSON.stringify(m))))), bot.whatsapp);
}, { ANTHROPIC_API_KEY: KEYS.anthropic, AI_CLOUD_MODEL: 'anthropic/claude-opus-5-5' }));

suite('modelos pagos: escolher ferramentas dos conectores', ({ check }) => withCloud(async (bot, cloud) => {
  const mcp = createMcp();
  try {
    const { added } = await bot.api('/api/conectores/adicionar', { url: `http://127.0.0.1:${await listen(mcp.server)}/chave`, name: 'Meu Tempo', key: MCP_KEY });
    await bot.api('/api/conectores', { id: added, on: true });
    for (const id of ['anthropic', 'openai', 'gemini']) await bot.api('/api/ia/conectar', { id, key: KEYS[id] });
    cloud.reply = ({ body, text }) => {
      if (!body.tools) return /RESULTADOS DA BUSCA/.test(text) ? 'Vai chover, 75%.\nFONTE: 1' : 'nota';
      if (/CONSULTAS JÁ FEITAS/.test(text)) return 'NENHUMA';
      const [tool] = body.tools;
      return { call: [tool.name || tool.function.name, { cidade: 'Recife' }] };
    };
    for (const model of ['anthropic/claude-opus-5-5', 'openai/gpt-6.2-sol', 'gemini/gemini-3.8-flash']) {
      await useModel(bot, model);
      const before = mcp.calls().length;
      const r = await bot.ask('!pesquisa vai chover em Recife?', { until: /chover, 75|Resposta|não conseguiu/ });
      const made = mcp.calls().slice(before);
      check(`${model}: escolhe a ferramenta e responde com o resultado`, /Vai chover, 75%/.test(r.text) && made.length === 1 && /Recife/.test(JSON.stringify(made[0])) && r.ai.length === 0, { text: r.text, made, logs: r.logs });
    }
  } finally {
    mcp.server.closeAllConnections();
    mcp.server.close();
  }
}));
