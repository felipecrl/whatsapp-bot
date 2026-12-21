'use strict';
/** Os arquivos da página (pasta pagina/): o index.html, as folhas de estilo e os scripts. */
const fs = require('fs');
const path = require('path');

const PAGE_DIR = path.join(__dirname, 'pagina');
const TYPES = { html: 'text/html', css: 'text/css', js: 'text/javascript' };
// só letras, números e hífen nos nomes: nenhum endereço sai da pasta
const FILE = /^\/(?:index\.html|css\/[a-z0-9-]+\.css|js\/(?:abas\/)?[a-z0-9-]+\.js)$/;

/** { text, type } do arquivo pedido; null = não existe. Lê do disco a cada pedido: mudar a página não pede reinício. */
function pageFile(pathname) {
  const name = pathname === '/' ? '/index.html' : pathname;
  if (!FILE.test(name)) return null;
  try {
    const text = fs.readFileSync(path.join(PAGE_DIR, name), 'utf8');
    return { text, type: `${TYPES[name.split('.').pop()]}; charset=utf-8` };
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

module.exports = { pageFile };
