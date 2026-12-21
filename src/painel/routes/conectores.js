'use strict';
/** Aba Conectores: o Firecrawl e os serviços MCP. */
const connectors = require('../../core/connectors');
const { GROUP_ID_RE } = require('../../core/ids');
const queue = require('../../core/queue');
const settings = require('../../core/settings');
const tasks = require('../../core/tasks');
const { tryService } = require('../../services/pesquisa');
const config = require('../../config');
const { refuse, refusing } = require('../http');
const { groupList } = require('../names');

async function buildConnectors() {
  const options = settings.describe();
  const names = new Map(settings.COMMANDS.map(([key, , fallback, group]) => [group, options[key].value || fallback]));
  const all = await groupList();
  const answers = new Set(config.groups.map((g) => g.toLowerCase()));
  return {
    connectors: connectors.list().map((c) => ({ ...c, usedBy: c.usedBy.map((k) => names.get(k) || k) })),
    maxTools: connectors.MAX_USE, // ferramentas ligadas ao mesmo tempo, somando os serviços
    // só os grupos em que o bot responde
    groups: { ...all, groups: (all.groups || []).filter((g) => !answers.size || answers.has(g.id.toLowerCase())) },
  };
}

/** Teste de um serviço MCP: que ferramenta a IA escolhe para a pergunta e o que ela traz. Usa a GPU, então entra na fila. */
async function testService(id, name, query) {
  const result = await tasks.track({ command: 'teste de conector', args: name, user: 'painel', system: true }, () => queue.enqueue(() => tryService(query, id)));
  return { picked: result ? { title: result.title, args: result.args, text: result.text.slice(0, 700), failed: result.failed } : null };
}

function updateConnector(body) {
  const { id } = body;
  const changes = {};
  for (const k of ['on', 'key', 'groups', 'tools']) if (body[k] !== undefined) changes[k] = body[k];
  if (Array.isArray(changes.groups) && !changes.groups.every((g) => GROUP_ID_RE.test(String(g)))) throw new Error('tem um grupo com ID inválido');
  if (!Object.keys(changes).length) throw new Error('nada para mudar');
  const { name } = connectors.info(String(id || ''));
  console.log(`🔌 Painel: conector ${name}: ${connectors.update(id, changes).join(', ')}`);
}

/** O teste da gaveta: num serviço MCP, a IA escolhe a ferramenta; no Firecrawl, é uma busca. */
async function testConnector(body) {
  const query = String(body.query || '').trim().slice(0, 300);
  if (!query) throw refuse(400, 'escreva o que buscar no teste');
  const { name, mcp } = connectors.info(String(body.id || ''));
  console.log(`🧪 Painel: testando o conector ${name}`);
  const result = mcp ? await testService(body.id, name, query) : { found: await connectors.call(body.id, 'buscar', { query }) };
  return { ...(await buildConnectors()), ...result };
}

async function addService(body) {
  const added = await connectors.addService(body);
  console.log(`🔌 Painel: serviço ${connectors.info(added).name} adicionado (desligado)`);
  return { added };
}

async function refreshService({ id }) {
  await connectors.refreshService(String(id || ''));
  console.log(`🔌 Painel: ferramentas do serviço ${connectors.info(id).name} atualizadas`);
}

function removeService({ id }) {
  console.log(`🔌 Painel: serviço ${connectors.removeService(String(id || ''))} removido`);
}

/** Faz a mudança e devolve a lista atualizada. */
const changing = (action) => ({ body }) => refusing(async () => {
  const extra = await action(body);
  return { ...(await buildConnectors()), ...extra };
});

const routes = {
  'GET /api/conectores': buildConnectors,
  'POST /api/conectores': changing(updateConnector),
  'POST /api/conectores/testar': ({ body }) => refusing(() => testConnector(body)),
  'POST /api/conectores/adicionar': changing(addService),
  'POST /api/conectores/atualizar': changing(refreshService),
  'POST /api/conectores/remover': changing(removeService),
};

module.exports = { routes };
