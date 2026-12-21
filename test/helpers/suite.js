'use strict';
/**
 * Uma bateria: um roteiro com várias conferências. `check(nome, condição, detalhes)` não para o
 * roteiro quando falha, então uma rodada mostra todos os problemas de uma vez.
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Espera a condição valer; devolve o valor dela, ou null se o prazo acabar. */
async function waitFor(condition, ms = 8000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await condition();
    if (value) return value;
    if (Date.now() > deadline) return null;
    await sleep(30);
  }
}

/** A mensagem de erro de uma função que deveria falhar; { returned } se ela não falhou. */
async function errorOf(fn) {
  try {
    return { returned: await fn() };
  } catch (err) {
    return err.message;
  }
}

function suite(name, script, { timeout = 120000 } = {}) {
  test(name, { timeout }, async (t) => {
    const checks = [];
    const check = (label, ok, details) => {
      const shown = details === undefined ? '' : `\n${JSON.stringify(details, null, 1)?.slice(0, 1500)}`;
      checks.push(t.test(label, () => assert.ok(ok, `${label}${shown}`)));
    };
    await script({ check, t });
    await Promise.all(checks);
  });
}

module.exports = { errorOf, sleep, suite, waitFor };
