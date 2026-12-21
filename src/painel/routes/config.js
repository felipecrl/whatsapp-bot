'use strict';
/** Abas Grupos, Comandos e Cotas, e o salvar das opções de todas as abas. */
const ai = require('../../services/ai');
const aiServices = require('../../core/aiServices');
const config = require('../../config');
const botStatus = require('../../core/botStatus');
const gallery = require('../../core/gallery');
const historiaFile = require('../../core/historiaFile');
const { GROUP_COMMAND_DEFS } = require('../../core/permissions');
const { pendingFor, rateLimiter } = require('../../core/quota');
const settings = require('../../core/settings');
const { refuse, refusing } = require('../http');
const { groupList, namesFor } = require('../names');
const { COMMAND_KEYS, checkCommandNames, describeChange, validate } = require('../validation');
const { buildAlerts } = require('./avisos');
const { buildGallery } = require('./galeria');
const { buildGames } = require('./jogos');
const { buildModels, preloadTextModel, textModels } = require('./modelos');

async function buildConfig(refreshGroups = false) {
  const groups = await groupList(refreshGroups);
  const usage = rateLimiter.usageToday();
  const names = await namesFor([...config.adminIds, ...usage.map((u) => u.id)]);
  return {
    options: settings.describe(),
    commands: GROUP_COMMAND_DEFS.map(([key, label]) => ({ key, label })),
    // nome de cada comando: a opção do .env, o padrão e a chave de GROUP_COMMANDS
    commandNames: settings.COMMANDS.map(([key, field, fallback, group]) => ({ key, fallback, group, value: config[field] })),
    pixKey: config.pixKey,
    limits: { RESUMO_MAX_MESSAGES: config.resumoMaxMessages, HISTORIA_MAX_MESSAGES: config.historiaMaxMessages },
    groups,
    admins: config.adminIds.map((id) => ({ id, name: names[id] || '' })),
    owner: botStatus.snapshot().account,
    quota: { maxPerDay: config.rateLimit.maxPerDay, maxPending: config.rateLimit.maxPendingPerPerson },
    usage: usage
      .map((u) => ({
        id: u.id,
        name: names[u.id] || '',
        count: u.count,
        remaining: rateLimiter.remaining(u.id),
        pending: pendingFor(u.id),
      }))
      .sort((a, b) => b.count - a.count),
  };
}

/** Salva as opções, que valem na hora. Devolve `preloading`: o modelo de texto novo já está abrindo? */
async function saveOptions(changes) {
  const ctx = {};
  if (typeof changes.AI_MODEL === 'string') {
    const list = await textModels();
    if (!list.ok) throw refuse(400, `não consegui confirmar o modelo no servidor de IA (${list.error})`);
    ctx.serverModels = list.models.map((m) => m.id);
  }
  // o bot só passa a usar um modelo da internet depois de ele responder uma vez
  if (changes.AI_CLOUD_MODEL) await aiServices.check(String(changes.AI_CLOUD_MODEL).trim());
  for (const [kind, { setting }] of Object.entries(aiServices.MEDIA_KINDS)) if (changes[setting]) await aiServices.checkMedia(kind, String(changes[setting]).trim());
  const inGpu = () => (ai.cloudFor() ? '' : config.ai.model); // o modelo que a GPU precisa ter aberto
  const before = inGpu();
  if (Object.keys(changes).some((k) => COMMAND_KEYS.has(k))) checkCommandNames(changes);
  const keys = settings.update(config, changes, (key, value) => validate(key, value, ctx));
  for (const key of keys) console.log(`⚙️  Painel: ${describeChange(key, changes[key])}`);
  if (keys.includes('GALERIA_DIAS')) gallery.prune();
  return { preloading: inGpu() !== '' && inGpu() !== before && preloadTextModel() };
}

/** A aba que salvou recebe os próprios dados de volta. */
const VIEWS = { modelos: buildModels, jogos: buildGames, avisos: buildAlerts, galeria: buildGallery };

const routes = {
  'GET /api/config': ({ query }) => buildConfig(query.get('atualizar') === '1'),
  async 'POST /api/config'({ body }) {
    const changes = body.changes && typeof body.changes === 'object' ? body.changes : {};
    const { preloading } = await refusing(() => saveOptions(changes));
    if (body.view === 'modelos') return { ...(await buildModels()), preloading };
    return Object.hasOwn(VIEWS, body.view || '') ? VIEWS[body.view]() : buildConfig();
  },
  async 'POST /api/cota/zerar'({ body }) {
    const id = String(body.id || '');
    if (!id) throw refuse(400, 'falta a pessoa');
    if (rateLimiter.resetToday(id)) console.log(`⚙️  Painel: cota de hoje zerada para ${historiaFile.cachedName(id) || id}`);
    return buildConfig();
  },
};

module.exports = { routes };
