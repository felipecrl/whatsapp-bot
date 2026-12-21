'use strict';
/** Os serviços de IA da internet: conectar e desconectar (aba Conectores). O modelo se escolhe na aba Modelos. */
const aiServices = require('../../core/aiServices');
const config = require('../../config');
const settings = require('../../core/settings');
const { refusing } = require('../http');

function buildServices() {
  const target = aiServices.parse(config.ai.cloudModel);
  const drawing = aiServices.parse(config.ai.cloudImageModel);
  return {
    services: aiServices.list(),
    inUse: target ? target.service : null, // o serviço que responde o texto
    drawing: drawing ? drawing.service : null, // e o que desenha
    spent: aiServices.spent(),
    limit: config.ai.cloudLimitUsd,
  };
}

async function connect({ id, key }) {
  const { name } = aiServices.info(id);
  const count = await aiServices.connect(id, key);
  console.log(`☁️  Painel: ${name} conectado (${count} modelos)`);
}

async function add(body) {
  const { id: added, keyTested } = await aiServices.add(body);
  console.log(`☁️  Painel: serviço de IA ${aiServices.info(added).name} adicionado`);
  return { added, keyTested };
}

/** Desconecta e, se era dele o modelo em uso (de texto ou de imagem), volta para a IA local. */
function disconnect({ id }) {
  const uses = (ref) => { const target = aiServices.parse(ref); return Boolean(target && target.service === id); };
  const [text, image] = [uses(config.ai.cloudModel), uses(config.ai.cloudImageModel)];
  const { name } = aiServices.disconnect(id);
  const gone = !aiServices.list().some((s) => s.id === id && s.connected);
  if (gone && text) settings.update(config, { AI_CLOUD_MODEL: '' });
  if (gone && image) settings.update(config, { IMAGE_CLOUD_MODEL: '' });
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
