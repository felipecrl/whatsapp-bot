const config = require('../config');
const comfyui = require('./memeComfyui');
const comfyClient = require('../services/comfyuiClient');
const { unloadModel } = require('../services/ai');

/**
 * 🎨 Geração de imagem para o !Meme e !Figurinha.
 *
 * Modelos no ComfyUI do PC da IA (RTX 4090, via Tailscale):
 *   - qwen21 (padrão t2i): Qwen Image 2.1
 *   - flux3  (rápido t2i): FLUX 3 Image Klein
 *   - flux1  (legado / img2img com foto base): Flux 1 Dev
 */

/** Gera via ComfyUI. Resolve com o caminho absoluto do PNG. */
async function generateComfyui({ prompt, outputPath, imagePath = null, model = null, square = false }) {
  return comfyui.generate({
    prompt,
    width: config.comfyui.width,
    height: config.comfyui.height,
    steps: config.comfyui.steps,
    denoise: imagePath ? config.comfyui.imageStrength : 1.0,
    localImagePath: imagePath,
    outputPath,
    model,
    square,
  });
}

/**
 * Gera a imagem com swap de memória:
 * descarrega a IA de texto → gera no ComfyUI → libera a memória do ComfyUI (/api/free).
 */
async function generateMemeImage({ prompt, outputPath, imagePath = null, model = null, square = false }) {
  await comfyClient.assertAvailable();

  const effectiveModel = comfyui.resolveImageModel(model, Boolean(imagePath));
  await unloadModel(`ComfyUI/${effectiveModel}`);

  try {
    const out = await generateComfyui({ prompt, outputPath, imagePath, model: effectiveModel, square });
    console.log(`🖥️  !Meme/!Figurinha: imagem gerada (ComfyUI/${effectiveModel})`);
    return out;
  } finally {
    await comfyui.freeMemory(effectiveModel);
  }
}

/** 🧹 Remove memes gerados com mais de 24h (a pasta só acumula o dia). */
function cleanOldMemes(maxAgeMs = 24 * 60 * 60 * 1000) {
  return comfyClient.cleanOldFiles(config.comfyui.outputDir, maxAgeMs);
}

module.exports = { generateMemeImage, generateComfyui, cleanOldMemes };
