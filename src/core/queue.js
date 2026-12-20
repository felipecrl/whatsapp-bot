'use strict';
/** Fila global: um pedido de IA por vez (a IA de texto e o ComfyUI dividem a mesma GPU). */

const ai = require('../ai');
const config = require('../config');

// Fila global: processa UMA pesquisa por vez (a IA local atende 1 request de cada vez,
// e assim a ordem das respostas no grupo fica igual à ordem das perguntas).
let queue = Promise.resolve();

let queuedJobs = 0; // pedidos na fila (inclusive o que está rodando)

function enqueue(task) {
  queuedJobs++;
  const run = queue.then(task).finally(() => {
    queuedJobs--;
    // A fila esvaziou depois de imagem/vídeo/música: recarrega a IA de texto já,
    // para o próximo pedido (todos começam por ela) não esperar o modelo subir.
    if (queuedJobs === 0 && config.ai.warmAfterMedia && ai.needsWarmUp()) {
      enqueue(() => ai.warmUp()).catch(() => {});
    }
  });
  queue = run.catch(() => {});
  return run;
}

module.exports = { enqueue };
