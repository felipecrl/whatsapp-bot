'use strict';
/** Limpezas de disco que rodam de hora em hora. */

const fs = require('fs');
const path = require('path');

/** Apaga as cópias antigas do WhatsApp Web em .wwebjs_cache (padrão do LocalWebCache), mantendo as `keep` mais novas. */
function pruneWebVersionCache(keep = 3) {
  const dir = path.resolve('.wwebjs_cache');
  let removed = 0;
  try {
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.html'))
      .map((f) => ({ full: path.join(dir, f), mtime: fs.statSync(path.join(dir, f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    for (const { full } of files.slice(keep)) {
      try {
        fs.unlinkSync(full);
        removed++;
      } catch {}
    }
  } catch {}
  return removed;
}

module.exports = { pruneWebVersionCache };
