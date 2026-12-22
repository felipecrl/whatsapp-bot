'use strict';
/** Os serviços de IA da internet: conectar e desconectar (aba Conectores). O modelo se escolhe na aba Modelos. */
const aiServices = require('../../core/aiServices');
const config = require('../../config');
const settings = require('../../core/settings');
const { refusing } = require('../http');

function buildServices() {
  const target = aiServices.parse(config.ai.cloudModel);
  const serviceOf = (ref) => { const t = aiServices.parse(ref); return t ? t.service : null; };
  return {
    services: aiServices.list(),
    inUse: target ? target.service : null, // o serviço que responde o texto
    inUseMedia: Object.fromEntries(Object.keys(aiServices.MEDIA_KINDS).map((kind) => [kind, serviceOf(aiServices.mediaRef(kind))])), // e os da imagem e da música
    spent: aiServices.spent(),
    limit: config.ai.cloudLimitUsd,
  };
}

async function connect({ id, key }) {
  const { name } = aiServices.info(id);
  const count = await aiServices.connect(id, key);
  console.log(`☁️  Painel: ${name} conectado${count ? ` (${count} modelos)` : ''}`);
}

async function add(body) {
  const { id: added, keyTested } = await aiServices.add(body);
  console.log(`☁️  Painel: serviço de IA ${aiServices.info(added).name} adicionado`);
  return { added, keyTested };
}

/** Desconecta e, se era dele o modelo em uso (de texto, imagem ou música), volta para a IA local e o ComfyUI. */
function disconnect({ id }) {
  const uses = (ref) => { const target = aiServices.parse(ref); return Boolean(target && target.service === id); };
  const settingsOf = [['AI_CLOUD_MODEL', config.ai.cloudModel], ...Object.entries(aiServices.MEDIA_KINDS).map(([kind, { setting }]) => [setting, aiServices.mediaRef(kind)])];
  const used = settingsOf.filter(([, ref]) => uses(ref)).map(([setting]) => setting);
  const { name } = aiServices.disconnect(id);
  const gone = !aiServices.list().some((s) => s.id === id && s.connected);
  if (gone && used.length) settings.update(config, Object.fromEntries(used.map((setting) => [setting, ''])));
  console.log(`☁️  Painel: ${name} desconectado`);
}

/** Faz a mudança e devolve a lista atualizada. */
const changing = (action) => ({ body }) => refusing(async () => {
  const extra = await action(body);
  return { ...buildServices(), ...extra };
});

const routes = {
  'GET /api/ia': buildServices,
  'POST /api/ia/conectar': changing(connect),
  'POST /api/ia/adicionar': changing(add),
  'POST /api/ia/desconectar': changing(disconnect),
};

module.exports = { routes };
