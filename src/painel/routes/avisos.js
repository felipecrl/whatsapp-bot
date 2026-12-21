'use strict';
/** Aba Avisos: o que o bot vigia e onde ele avisa. */
const config = require('../../config');
const botStatus = require('../../core/botStatus');
const health = require('../../core/health');
const { isTelegramId } = require('../../core/ids');
const settings = require('../../core/settings');
const { refusing } = require('../http');

function buildAlerts() {
  const all = settings.describe();
  return {
    now: Date.now(),
    ...health.snapshot(),
    options: Object.fromEntries(['ALERT_WHATSAPP', 'ALERT_TELEGRAM', 'ALERT_MAC'].map((k) => [k, all[k]])),
    values: {
      ALERT_WHATSAPP: config.alerts.whatsapp,
      ALERT_TELEGRAM: String(config.alerts.telegram),
      ALERT_MAC: String(config.alerts.mac),
    },
    macAvailable: process.platform === 'darwin',
    admins: config.adminIds.filter((id) => !isTelegramId(id)).length, // os do Telegram vêm em telegramAdmins (health)
    account: botStatus.snapshot().account,
  };
}

const routes = {
  'GET /api/avisos': buildAlerts,
  async 'POST /api/avisos/testar'() {
    const test = await refusing(() => health.test());
    console.log(`🔔 Painel: aviso de teste (${test.whatsapp})`);
    return { ...buildAlerts(), test };
  },
};

module.exports = { buildAlerts, routes };
