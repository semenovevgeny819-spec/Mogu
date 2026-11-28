// Автопроверка фото на телефоне перед загрузкой (NSFWJS + TensorFlow.js).
// Модель (~4 МБ) загружается только при первом добавлении фото и дальше берётся из кэша.
// Если модель не загрузилась (нет сети, старый телефон) — фото пропускается: остаются жалобы и модерация.

const TFJS = 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js';
const NSFWJS = 'https://cdn.jsdelivr.net/npm/nsfwjs@4.4.0/dist/browser/nsfwjs.min.js';
const LIMIT = 0.6;          // Porn + Hentai ≥ 60% — не загружаем
const LOAD_TIMEOUT = 25000;

let modelPromise = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if ([...document.scripts].some((s) => s.src === src)) return resolve();
    const s = document.createElement('script');
    s.src = src; s.async = true; s.crossOrigin = 'anonymous';
    s.onload = resolve; s.onerror = () => reject(new Error('load ' + src));
    document.head.appendChild(s);
  });
}

function getModel() {
  if (!modelPromise) {
    modelPromise = (async () => {
      await loadScript(TFJS);
      await loadScript(NSFWJS);
      if (window.tf?.enableProdMode) window.tf.enableProdMode();
      return window.nsfwjs.load();
    })();
    modelPromise.catch(() => { modelPromise = null; }); // при ошибке — попробовать снова в следующий раз
  }
  return modelPromise;
}

const timeout = (ms) => new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms));

// Возвращает { ok: true } или { ok: false, score }; при недоступной модели — { ok: true, skipped: true }
export async function checkImage(blob) {
  let model;
  try { model = await Promise.race([getModel(), timeout(LOAD_TIMEOUT)]); }
  catch { return { ok: true, skipped: true }; }
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = url; });
    const preds = await model.classify(img);
    const p = (name) => preds.find((x) => x.className === name)?.probability || 0;
    const score = p('Porn') + p('Hentai');
    return score >= LIMIT ? { ok: false, score } : { ok: true, score };
  } catch {
    return { ok: true, skipped: true };
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Самопроверка для админа: загружается ли модель и отвечает ли она
export async function selfTest() {
  const t0 = performance.now();
  try {
    const model = await Promise.race([getModel(), timeout(LOAD_TIMEOUT * 2)]);
    const c = document.createElement('canvas'); c.width = c.height = 224;
    const ctx = c.getContext('2d'); ctx.fillStyle = '#3b6ea8'; ctx.fillRect(0, 0, 224, 224);
    const preds = await model.classify(c);
    return { ok: Array.isArray(preds) && preds.length > 0, ms: Math.round(performance.now() - t0), top: preds[0]?.className };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}
