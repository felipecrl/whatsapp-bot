'use strict';
/** Fila global: um pedido de IA por vez (a IA de texto e o ComfyUI dividem a mesma GPU). */

const ai = require('../services/ai');
const config = require('../config');
const tasks = require('./tasks');

// Fila global: processa UMA pesquisa por vez (a IA local atende 1 request de cada vez,
// e assim a ordem das respostas no grupo fica igual à ordem das perguntas).
let queue = Promise.resolve();

let queuedJobs = 0; // pedidos na fila (inclusive o que está rodando)
const waiting = new Map(); // id do registro → pedido ainda esperando a vez (o painel cancela)

/**
 * Põe uma tarefa na fila da GPU. O painel acompanha a tarefa pelo registro do pedido em
 * andamento (core/tasks.js); `meta` ({ label, system: true }) cria um registro próprio para
 * tarefas internas, como recarregar a IA de texto.
 *
 * Um pedido cancelado no painel enquanto espera sai da fila na hora e devolve null (o mesmo
 * que um comando devolve quando falha): o comando avisa quem pediu, sem gastar a cota.
 */
function enqueue(task, meta = null) {
  const job = tasks.gpuQueued(meta);
  queuedJobs++;
  let cancelNow;
  const cancelled = new Promise((resolve) => {
    cancelNow = resolve;
  });
  job.cancel = () => {
    if (job.started || job.cancelled) return false;
    job.cancelled = true;
    waiting.delete(job.rec.id);
    tasks.interrupt(job.rec, 'cancelado no painel');
    cancelNow(null);
    return true;
  };
  waiting.set(job.rec.id, job);

  const turn = queue.then(() => {
    waiting.delete(job.rec.id);
    if (job.cancelled) return null; // cancelado enquanto esperava: a vez passa direto
    job.started = true;
    return tasks.runInRecord(job.rec, () => {
      tasks.gpuStarted(job);
      return task();
    });
  });
  const run = Promise.race([turn, cancelled])
    .then(
      (result) => {
        tasks.gpuEnded(job, { result });
        return result;
      },
      (error) => {
        tasks.gpuEnded(job, { error });
        throw error;
      }
    )
    .finally(() => {
      queuedJobs--;
      // A fila esvaziou depois de imagem/vídeo/música: recarrega a IA de texto já,
      // para o próximo pedido (todos começam por ela) não esperar o modelo subir.
      if (queuedJobs === 0 && config.ai.warmAfterMedia && ai.needsWarmUp()) {
        enqueue(() => ai.warmUp(), { label: 'Recarregar a IA de texto', system: true }).catch(() => {});
      }
    });
  queue = turn.catch(() => {});
  return run;
}

// ===== Pedidos de texto =====
const MAX_OUTSIDE = 3; // ao mesmo tempo, fora da fila
let outside = 0;
const nextOutside = [];

/** Roda sem ocupar a fila: quem responde é um serviço da internet. Se a reserva local for usada, só ela entra na fila. */
async function runOutside(task) {
  if (outside >= MAX_OUTSIDE) await new Promise((resolve) => nextOutside.push(resolve));
  else outside++;
  const rec = tasks.current();
  try {
    const result = await ai.outsideQueue(enqueue, task);
    tasks.noteResult(rec, { result });
    return result;
  } catch (error) {
    tasks.noteResult(rec, { error });
    throw error;
  } finally {
    const next = nextOutside.shift();
    if (next) next(); // passa a vaga
    else outside--;
  }
}

/** Um comando só de texto: usa a fila da GPU quando quem responde é a IA local. options: as mesmas do ai.cloudFor. */
const enqueueText = (task, options = {}) => (ai.cloudFor(options) ? runOutside(task) : enqueue(task));

/** Um comando de mídia: com a imagem feita na internet (cloud), não espera a fila; a IA local e a reserva entram nela. */
const enqueueMedia = (task, { cloud = false } = {}) => (cloud ? runOutside(task) : enqueue(task));

/** Cancela pelo painel um pedido que ainda espera a vez na fila da GPU. */
function cancel(recId) {
  const job = waiting.get(Number(recId));
  return job ? job.cancel() : false;
}

module.exports = { enqueue, enqueueMedia, enqueueText, cancel };
