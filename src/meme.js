const fs = require('fs');
const path = require('path');
const config = require('./config');
const comfyui = require('./memeComfyui');
const { unloadModel } = require('./ai');

/**
 * 🎨 Geração de imagem para o !Meme.
 *
 * Provider único: ComfyUI + Flux no PC Windows (RTX 4090, via Tailscale).
 *
 * ⚠️ SWAP DE MEMÓRIA (o Windows não cabe Ollama 27B + Flux ao mesmo tempo):
 *   1. Check se o ComfyUI está online (SÓ então descarrega o Ollama)
 *   2. unloadModel() → Ollama libera RAM/VRAM (keep_alive=0)
 *   3. ComfyUI carrega o Flux e gera a imagem
 *   4. freeMemory() → ComfyUI libera VRAM+RAM (no finally, sempre)
 *   5. A próxima request de texto recarrega o Ollama automaticamente (~10-30s)
 *
 * Segurança:
 * - O prompt viaja como JSON no corpo da API REST do ComfyUI (sem shell)
 *   → nenhum caractere do grupo vira "comando" (sem shell injection).
 */

/** Gera via ComfyUI (Windows). Resolve com o caminho absoluto do PNG. */
async function generateComfyui({ prompt, outputPath, imagePath = null }) {
  return comfyui.generate({
    prompt,
    width: config.comfyui.width,
    height: config.comfyui.height,
    steps: config.comfyui.steps,
    denoise: imagePath ? config.comfyui.imageStrength : 1.0,
    localImagePath: imagePath,
    outputPath,
  });
}

/**
 * Gera a imagem do meme com swap de memória:
 * descarrega o Ollama → gera no ComfyUI → libera a memória do ComfyUI.
 */
async function generateMemeImage({ prompt, outputPath, imagePath = null }) {
  // 1. Só descarrega o Ollama se o ComfyUI estiver de fato online
  if (!(await comfyui.isAvailable())) {
    throw new Error(
      'ComfyUI (Windows) está offline. Verifique se o PC Windows está ligado, ' +
      'o Tailscale está conectado e o ComfyUI está rodando (COMFYUI_BASE_URL no .env).'
    );
  }

  // 2. Libera a memória do Ollama para o Flux caber
  await unloadModel();

  try {
    // 3. Gera a imagem (o Flux carrega na demanda)
    const out = await generateComfyui({ prompt, outputPath, imagePath });
    console.log('🖥️  !Meme: imagem gerada no Windows (ComfyUI/Flux)');
    return out;
  } finally {
    // 4. Sempre libera a memória do ComfyUI (mesmo em falha)
    await comfyui.freeMemory();
  }
}

/** 🧹 Remove memes gerados com mais de 24h (a pasta só acumula o dia). */
function cleanOldMemes(maxAgeMs = 24 * 60 * 60 * 1000) {
  let removed = 0;
  try {
    const now = Date.now();
    for (const f of fs.readdirSync(config.comfyui.outputDir)) {
      const full = path.join(config.comfyui.outputDir, f);
      try {
        const st = fs.statSync(full);
        if (st.isFile() && now - st.mtimeMs > maxAgeMs) {
          fs.unlinkSync(full);
          removed += 1;
        }
      } catch {
        /* ignora arquivo individual problemático */
      }
    }
  } catch {
    /* pasta ainda não existe — nada a limpar */
  }
  return removed;
}

module.exports = { generateMemeImage, generateComfyui, cleanOldMemes };
