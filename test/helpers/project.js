'use strict';
/**
 * Uma cópia do projeto numa pasta temporária. Os testes rodam sempre nela: nunca leem o .env nem
 * escrevem no data/ de verdade, e podem rodar com o bot ligado.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');

function copyProject({ quickRetry = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-teste-'));
  for (const item of ['index.js', 'package.json', 'src', 'assets']) {
    fs.cpSync(path.join(ROOT, item), path.join(dir, item), { recursive: true });
  }
  fs.symlinkSync(fs.realpathSync(path.join(ROOT, 'node_modules')), path.join(dir, 'node_modules'), 'junction');
  fs.mkdirSync(path.join(dir, 'data'));
  shortenWaits(dir, SHORT_WAITS);
  if (quickRetry) shortenWaits(dir, QUICK_RETRY);
  return dir;
}

/** Prazos que levariam minutos, encurtados só na cópia. */
const SHORT_WAITS = {
  'src/core/waGuard.js': [['sleep(5000 * attempt)', 'sleep(300 * attempt)']],
  'src/core/health.js': [['CHECK_EVERY_MS = 20000', 'CHECK_EVERY_MS = 1000'], ['APP_DOWN_AFTER_MS = 60000', 'APP_DOWN_AFTER_MS = 4000']],
  'src/services/mcp.js': [['TIMEOUT_MS = 20000', 'TIMEOUT_MS = 2000'], ['RETRY_WAITS = [1000, 2000]', 'RETRY_WAITS = [50, 50]']],
};

/** O WhatsApp que desistiu tenta de novo em 5 min; com isto, em 1 s. */
const QUICK_RETRY = { 'src/core/waGuard.js': [['RETRY_LATER_MS = 5 * 60 * 1000', 'RETRY_LATER_MS = 1000']] };

function shortenWaits(dir, waits) {
  for (const [file, changes] of Object.entries(waits)) {
    const full = path.join(dir, file);
    let code = fs.readFileSync(full, 'utf8');
    for (const [from, to] of changes) {
      if (!code.includes(from)) throw new Error(`${file} mudou: não achei "${from}". Ajuste os prazos em test/helpers/project.js`);
      code = code.replace(from, to);
    }
    fs.writeFileSync(full, code);
  }
}

function removeCopy(dir) {
  if (!path.basename(dir).startsWith('bot-teste-')) throw new Error(`não é uma cópia de teste: ${dir}`);
  fs.rmSync(dir, { recursive: true, force: true });
}

module.exports = { copyProject, removeCopy };
