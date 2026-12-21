'use strict';
/** Os botões que mexem no bot: reconectar, liberar a GPU, cancelar, interromper e reiniciar. */
const ai = require('../../services/ai');
const comfy = require('../../services/comfyuiClient');
const queue = require('../../core/queue');
const tasks = require('../../core/tasks');
const { refuse, refusing } = require('../http');
const { whatsapp } = require('../names');
const { withTimeout } = require('../util');

const SUPERVISED = process.env.BOT_SUPERVISED === '1';
let restarting = false;

function restartBot() {
  if (restarting) return;
  restarting = true;
  console.log('🔁 Reiniciando o bot (pedido pelo painel)...');
  setTimeout(async () => {
    try {
      if (whatsapp.client) await withTimeout(whatsapp.client.destroy(), 10000, 'fechar o WhatsApp');
    } catch {
      /* encerra assim mesmo */
    }
    process.exit(0); // o scripts/run-forever.sh religa em 5 s
  }, 400);
}

/** Uma ação do painel. Devolve a mensagem para o painel mostrar. */
async function control(body) {
  const action = String(body.acao || '');
  const id = Number(body.id);
  switch (action) {
    case 'reconectar':
      if (!whatsapp.guard) throw refuse(409, 'o WhatsApp ainda está abrindo');
      console.log('🔁 Painel: reconectando o WhatsApp');
      whatsapp.guard.restart('pedido pelo painel').catch((err) => console.warn(`⚠️  Reconexão pelo painel falhou: ${err.message}`));
      return 'Reconectando o WhatsApp. Leva uns 30 segundos.';
    case 'tirar-ia':
      console.log('🧹 Painel: tirando a IA de texto da GPU');
      queue
        .enqueue(() => ai.unloadModel('painel', { reloadLater: false }), { label: 'Tirar a IA de texto da GPU', system: true })
        .catch(() => {});
      return 'A IA de texto sai da GPU assim que a fila deixar. O próximo pedido de IA carrega o modelo de novo.';
    case 'liberar-comfy':
      console.log('🧹 Painel: liberando a VRAM do ComfyUI');
      queue.enqueue(() => comfy.freeMemory('painel'), { label: 'Liberar a VRAM do ComfyUI', system: true }).catch(() => {});
      return 'O ComfyUI libera a VRAM assim que a fila deixar.';
    case 'cancelar': {
      const rec = tasks.get(id);
      if (!queue.cancel(id)) throw refuse(409, 'esse pedido já saiu da fila');
      console.log(`🛑 Painel: pedido ${rec ? `${rec.command} de ${rec.user || '?'}` : id} cancelado na fila`);
      return 'Pedido cancelado. Quem pediu recebe o aviso de que não deu, e a cota não é gasta.';
    }
    case 'interromper': {
      const rec = tasks.get(id);
      const job = comfy.currentJob();
      if (!rec || !job || job.recId !== id) throw refuse(409, 'esse pedido não está gerando no ComfyUI agora');
      tasks.interrupt(rec, 'interrompido no painel');
      await comfy.interruptJob(id);
      console.log(`🛑 Painel: geração de ${rec.command} de ${rec.user || '?'} interrompida`);
      return 'Geração interrompida. Quem pediu recebe o aviso de que não deu, e a cota não é gasta.';
    }
    case 'reiniciar':
      if (!SUPERVISED) throw refuse(409, 'para reiniciar pelo painel, abra o bot com npm run start:forever (ele religa sozinho)');
      restartBot();
      return 'Reiniciando. O painel volta em uns 15 segundos.';
    default:
      throw refuse(400, 'ação desconhecida');
  }
}

const routes = {
  'POST /api/controle': ({ body }) => refusing(async () => ({ ok: true, message: await control(body) })),
};

module.exports = { SUPERVISED, routes };
