'use strict';
/** Fila global: um pedido de IA por vez (a IA de texto e o ComfyUI dividem a mesma GPU). */

const ai = require('../ai');
const config = require('../config');
const tasks = require('./tasks');

// Fila global: processa UMA pesquisa por vez (a IA local atende 1 request de cada vez,
// e assim a ordem das respostas no grupo fica igual à ordem das perguntas).
let queue = Promise.resolve();

let queuedJobs = 0; // pedidos na fila (inclusive o que está rodando)

/**
 * Põe uma tarefa na fila da GPU. O painel acompanha a tarefa pelo registro do pedido em
 * andamento (core/tasks.js); `meta` ({ label, system: true }) cria um registro próprio para
 * tarefas internas, como recarregar a IA de texto.
 */
function enqueue(task, meta = null) {
  const job = tasks.gpuQueued(meta);
  queuedJobs++;
  const run = queue
    .then(() =>
      tasks.runInRecord(job.rec, () => {
        tasks.gpuStarted(job);
        return task();
      })
    )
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
  queue = run.catch(() => {});
  return run;
}

module.exports = { enqueue };
