'use strict';
/** Aba Galeria: a lista e os arquivos de mídia que o bot mandou. */
const fs = require('fs');
const path = require('path');

const gallery = require('../../core/gallery');
const settings = require('../../core/settings');
const { refuse, send } = require('../http');

function buildGallery() {
  return { ...gallery.list(), option: settings.describe().GALERIA_DIAS };
}

/** Um arquivo, inteiro ou só um pedaço (Range): assim o navegador avança e volta no vídeo e na música. */
function sendGalleryFile(req, res, id, download) {
  const file = gallery.fileOf(id);
  let st;
  try {
    st = file && fs.statSync(file.path);
  } catch {
    st = null;
  }
  if (!st) return send(res, 404, { error: 'arquivo não encontrado' });
  const headers = {
    'Content-Type': file.mime,
    'Cache-Control': 'private, max-age=86400',
    'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': 'bytes',
    'Content-Security-Policy': "default-src 'none'; sandbox",
  };
  if (download) headers['Content-Disposition'] = `attachment; filename="${path.basename(file.path)}"`;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && (m[1] || m[2])) {
    const start = m[1] ? Number(m[1]) : Math.max(0, st.size - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
    if (start > end || start >= st.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
      return res.end();
    }
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
    return fs.createReadStream(file.path, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, 'Content-Length': st.size });
  return fs.createReadStream(file.path).pipe(res);
}

function removeItems({ body }) {
  if (body.all === true) console.log(`🗑️  Painel: galeria apagada (${gallery.clear()} item(ns))`);
  else if (!gallery.remove(body.id)) throw refuse(404, 'esse item não está mais na galeria');
  return buildGallery();
}

const routes = {
  'GET /api/galeria': buildGallery,
  'GET /api/galeria/arquivo'({ req, res, query }) {
    sendGalleryFile(req, res, query.get('id'), query.get('baixar') === '1');
  },
  'POST /api/galeria/apagar': removeItems,
};

module.exports = { buildGallery, routes };
