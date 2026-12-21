'use strict';
/** Aba Prompts: a persona, a tarefa de cada comando e o teste antes de salvar. */
const ai = require('../../services/ai');
const { answerQuestion } = require('../../services/pesquisa');
const aiServices = require('../../core/aiServices');
const config = require('../../config');
const prompts = require('../../core/prompts');
const queue = require('../../core/queue');
const tasks = require('../../core/tasks');
const { refuse, refusing } = require('../http');
const { textModels } = require('./modelos');

// o modelo que responde o grupo: o da internet, se houver um escolhido, ou o local
const botModel = () => config.ai.cloudModel || config.ai.model;
const buildPrompts = () => ({ prompts: prompts.list(), maxLength: prompts.MAX_LENGTH, model: botModel() });

/** Salva o texto de um prompt; `text: null` volta ao padrão. */
function savePrompt({ key, text }) {
  const def = prompts.info(String(key || ''));
  const result = prompts.update(def.key, text);
  const back = def.env && process.env[def.env] ? 'voltou ao .env' : 'voltou ao padrão';
  console.log(`✍️  Painel: prompt ${def.label} ${result === 'alterado' ? `alterado (${text.trim().length} caracteres)` : back}`);
}

// ===== Teste de prompt (tarefa interna: não gasta a cota de ninguém; com um modelo local, entra na fila da GPU) =====
const promptTests = new Map(); // id → teste
let testSeq = 0;
const MAX_SAMPLE = 6000;

function testView(t) {
  const rec = t.recId ? tasks.get(t.recId) : null;
  let position = null;
  if (t.state === 'fila' && rec) {
    const idx = tasks.queueSnapshot().waiting.findIndex((r) => r.id === rec.id);
    position = idx >= 0 ? idx + 1 : null;
  }
  return {
    id: t.id,
    key: t.key,
    command: t.command, // no teste da persona: o comando usado
    model: t.model,
    state: t.state, // fila | rodando | ok | erro
    position,
    stage: rec && rec.state === 'running' ? rec.stage : null,
    createdAt: t.createdAt,
    startedAt: t.startedAt || null,
    endedAt: t.endedAt || null,
    answer: t.answer,
    error: t.error,
    ai: t.ai,
    json: t.json,
    recId: t.recId,
  };
}

/** O modelo do teste, como o ai.askAI entende: o nome de um local ou { service, model } de um da internet. */
async function testModel(name) {
  const list = await textModels();
  if (list.models.some((m) => m.id === name)) return name;
  const target = aiServices.parse(name);
  if (target && aiServices.connected(target.service)) return target;
  if (!list.ok) throw new Error(`servidor de IA fora do ar (${list.error})`);
  throw new Error(`o modelo "${name}" não existe no servidor de IA`);
}

async function startPromptTest(body) {
  const key = String(body.key || '');
  const def = prompts.check(key, body.text);
  // a persona sozinha não é uma tarefa: o teste dela usa o prompt de um comando
  const isPersona = key === prompts.PERSONA;
  const task = isPersona ? prompts.info(String(body.command || 'pesquisa')) : def;
  if (isPersona && !task.persona) throw new Error(`o ${task.label} não usa a persona do bot`);
  const sample = String(body.sample || '').trim();
  if (!sample) throw new Error('escreva a mensagem de exemplo do teste');
  if (sample.length > MAX_SAMPLE) throw new Error(`a mensagem de exemplo passou de ${MAX_SAMPLE} caracteres`);
  const model = String(body.model || botModel() || '').trim();
  if (!model) throw new Error('escolha um modelo para o teste');
  const target = await testModel(model);
  if ([...promptTests.values()].some((t) => t.state === 'fila' || t.state === 'rodando')) {
    throw refuse(409, 'já tem um teste na fila; espere ele terminar');
  }
  const test = { id: ++testSeq, key, command: isPersona ? task.key : null, model, state: 'fila', createdAt: Date.now(), answer: '', error: '', ai: null, json: null, recId: null };
  promptTests.set(test.id, test);
  for (const old of [...promptTests.keys()].slice(0, -10)) promptTests.delete(old); // guarda os 10 últimos

  const systemPrompt = prompts.system(task.key, isPersona ? { persona: body.text } : { task: body.text });
  const label = isPersona ? `${def.label} no ${task.label}` : def.label;
  const other = model !== botModel() ? ` com ${model}` : '';
  console.log(`🧪 Painel: testando o prompt: ${label}${other}`);
  tasks
    .track({ command: 'teste de prompt', args: `${label}${other}`, user: 'painel', system: true }, () => {
      test.recId = tasks.current().id;
      return queue.enqueueText(() => {
        test.state = 'rodando';
        test.startedAt = Date.now();
        // o !Pesquisa tem um caminho próprio (busca na internet ou conferência da memória): o teste segue o mesmo
        if (task.key === 'pesquisa') return answerQuestion(sample, { systemPrompt, model: target });
        return ai.askAI(sample, { cite: !task.json, ...task.ask, systemPrompt, model: target });
      }, { model: target });
    })
    .then(
      (answer) => {
        test.state = 'ok';
        test.answer = String(answer || '');
        test.json = prompts.checkAnswer(task.key, test.answer);
      },
      (err) => {
        test.state = 'erro';
        test.error = err.message;
      }
    )
    .finally(() => {
      test.endedAt = Date.now();
      const rec = test.recId ? tasks.get(test.recId) : null;
      test.ai = rec ? rec.ai : null;
      console.log(`🧪 Painel: teste (${label}) ${test.state === 'ok' ? 'pronto' : `falhou (${test.error})`}`);
    });
  return test;
}

const routes = {
  'GET /api/prompts': buildPrompts,
  async 'POST /api/prompts'({ body }) {
    await refusing(() => savePrompt(body));
    return buildPrompts();
  },
  async 'POST /api/prompts/testar'({ body }) {
    return refusing(async () => ({ test: testView(await startPromptTest(body)) }));
  },
  'GET /api/prompts/teste'({ query }) {
    const test = promptTests.get(Number(query.get('id')));
    if (!test) throw refuse(404, 'teste não encontrado');
    return { now: Date.now(), test: testView(test) };
  },
};

module.exports = { routes };
