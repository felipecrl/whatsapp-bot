'use strict';
/**
 * Carregado antes do bot (node -r): troca o WhatsApp por um de mentira, comandado por mensagens do
 * teste, e a geração de imagem, música e vídeo por arquivos prontos.
 */
const { EventEmitter } = require('events');
const fs = require('fs');
const Module = require('module');
const path = require('path');

const root = process.cwd();
const tell = (message) => process.send && process.send(message);

class Client extends EventEmitter {
  constructor(options) {
    super();
    this.authStrategy = options.authStrategy;
    this.info = null;
    Client.last = this;
  }

  async initialize() {
    tell({ wa: 'initialize' });
    if (Client.fail) throw new Error('sem rede (teste)');
    let detached = false;
    const page = new EventEmitter();
    page.isClosed = () => false;
    page.mainFrame = () => ({ get detached() { return detached; } });
    page.kill = () => { detached = true; };
    this.pupPage = page;
    this.pupBrowser = Object.assign(new EventEmitter(), { connected: true, process: () => null });
    if (Client.auto) this.ready();
  }

  ready() {
    this.info = { pushname: 'Dono', wid: { _serialized: '5511900000000@c.us', user: '5511900000000' } };
    this.emit('ready');
  }

  async destroy() {
    this.pupPage = null;
    this.pupBrowser = null;
  }

  async sendMessage(to, content, options) {
    tell({ wa: 'send', to, content: typeof content === 'string' ? content : '[midia]', options });
    return {};
  }

  async getChats() {
    return [{ isGroup: true, id: { _serialized: '120363000000000001@g.us' }, name: process.env.TEST_WA_GROUP || 'Zap', participants: [1, 2, 3] }];
  }

  async getContactById(jid) {
    return { pushname: jid.startsWith('5511911111111') ? 'Zeca' : 'Contato' };
  }
}

class LocalAuth {
  constructor(options) {
    this.userDataDir = path.join(options.dataPath, 'session');
  }
}

const realLoad = Module._load;
Module._load = function load(id, ...rest) {
  const real = realLoad.call(this, id, ...rest);
  return id === 'whatsapp-web.js' ? { ...real, Client, LocalAuth, MessageMedia: real.MessageMedia } : real;
};

function receive({ from, author, body, mentions = [] }) {
  const client = Client.last;
  const chat = {
    isGroup: true,
    id: { _serialized: from },
    name: 'Zap',
    sendMessage: (text, options) => client.sendMessage(from, text, options),
    sendStateTyping: async () => {},
    fetchMessages: async () => [],
  };
  client.emit('message_create', {
    client,
    fromMe: false,
    from,
    author,
    body,
    timestamp: Math.floor(Date.now() / 1000),
    id: { _serialized: `w${Math.random()}` },
    _data: { notifyName: 'Zeca' },
    mentionedIds: mentions,
    getChat: async () => chat,
    getContact: async () => ({ pushname: 'Zeca' }),
    reply: (text, to, options) => client.sendMessage(from, text, options),
  });
}

process.on('message', (order) => {
  if (order.do === 'ready') Client.last.ready();
  if (order.do === 'fail') Client.fail = order.value;
  if (order.do === 'auto') Client.auto = order.value;
  if (order.do === 'kill') Client.last.pupPage.emit('error', new Error('travou (teste)'));
  if (order.do === 'logout') Client.last.emit('disconnected', 'LOGOUT');
  if (order.do === 'message') receive(order);
});

// ===== Mídia pronta: nada de ComfyUI =====
const sharp = require(path.join(root, 'node_modules/sharp'));
const comfy = require(path.join(root, 'src/services/comfyuiClient'));
comfy.assertAvailable = async () => {};
comfy.isAvailable = async () => true;

function tempFile(name) {
  const dir = path.join(root, 'data', 'tmp');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, Buffer.alloc(2048, 7));
  return file;
}

require(path.join(root, 'src/media/meme')).generateMemeImage = async ({ outputPath, imagePath }) => {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  tell({ gen: 'meme', withPhoto: !!imagePath && fs.existsSync(imagePath) });
  await sharp({ create: { width: 640, height: 640, channels: 3, background: '#37a' } }).png().toFile(outputPath);
};
require(path.join(root, 'src/media/musica')).generateSongAudio = async () => {
  tell({ gen: 'musica' });
  return tempFile(`musica-${Date.now()}.mp3`);
};
require(path.join(root, 'src/media/video')).generateVideo = async ({ imagePath, durationSec }) => {
  tell({ gen: 'video', withPhoto: Boolean(imagePath), durationSec });
  return { videoPath: tempFile(`video-${Date.now()}.mp4`), fastMode: true, elapsedSec: 5 };
};
