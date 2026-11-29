/**
 * Asset loader for the transparent Dosa sprite, Podi Point backdrop,
 * Super Chutney collectibles, and animated pole sprite sheets.
 */

export const MASK_ROWS = 100;

function extractRowBounds(img, frameWidth, frameHeight, cols, frameCount) {
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0);

  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = imgData.data;
  const sheetW = canvas.width;
  const bounds = new Float32Array(frameCount * MASK_ROWS * 2);
  bounds.fill(Number.NaN);

  for (let f = 0; f < frameCount; f++) {
    const col = f % cols;
    const row = Math.floor(f / cols);
    const fx0 = col * frameWidth;
    const fy0 = row * frameHeight;

    for (let r = 0; r < MASK_ROWS; r++) {
      const yStart = fy0 + Math.floor((r * frameHeight) / MASK_ROWS);
      const yEnd = fy0 + Math.max(yStart - fy0 + 1, Math.floor(((r + 1) * frameHeight) / MASK_ROWS));

      let minX = frameWidth;
      let maxX = -1;

      for (let y = yStart; y < yEnd; y++) {
        const rowOffset = y * sheetW;
        for (let x = 0; x < frameWidth; x++) {
          const alpha = data[(rowOffset + fx0 + x) * 4 + 3];
          if (alpha >= 96) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
          }
        }
      }

      if (maxX >= minX) {
        const idx = (f * MASK_ROWS + r) * 2;
        bounds[idx] = minX / frameWidth - 0.5;
        bounds[idx + 1] = (maxX + 1) / frameWidth - 0.5;
      }
    }
  }

  return bounds;
}

function loadImage(src) {
  const img = new Image();
  const promise = new Promise((resolve) => {
    const done = () => {
      if (typeof img.decode === 'function') {
        img.decode().catch(() => {}).finally(resolve);
      } else {
        resolve();
      }
    };
    img.addEventListener('load', done, { once: true });
    img.addEventListener('error', () => resolve(), { once: true });
    img.src = src;
    if (img.complete && img.naturalWidth > 0) {
      done();
    }
  });
  return { img, promise };
}

export function createSprites() {
  const dosaRes = loadImage('./assets/dosa.webp');
  const bgRes = loadImage('./assets/bg-podipoint.webp?v=2');
  const chutneyWhiteRes = loadImage('./assets/chutney-white.webp');
  const chutneyRedRes = loadImage('./assets/chutney-red.webp');

  const makeSheet = (src, frameWidth, frameHeight, cols, frameCount, fps) => {
    const { img, promise } = loadImage(src);
    const sheet = {
      img,
      frameWidth,
      frameHeight,
      cols,
      frameCount,
      fps,
      rowBounds: null,
    };
    const readyPromise = promise.then(() => {
      if (img.naturalWidth > 0) {
        try {
          sheet.rowBounds = extractRowBounds(img, frameWidth, frameHeight, cols, frameCount);
        } catch {
          sheet.rowBounds = null;
        }
      }
    });
    return { sheet, readyPromise };
  };

  const pole1 = makeSheet('./assets/pole1_sheet.webp?v=2', 47, 260, 10, 60, 10);
  const pole2 = makeSheet('./assets/pole2_sheet.webp?v=2', 55, 260, 10, 60, 10);

  const ready = Promise.race([
    Promise.allSettled([
      dosaRes.promise,
      bgRes.promise,
      chutneyWhiteRes.promise,
      chutneyRedRes.promise,
      pole1.readyPromise,
      pole2.readyPromise,
    ]),
    new Promise((resolve) => setTimeout(resolve, 8000)),
  ]);

  return {
    bg: bgRes.img,
    dosa: dosaRes.img,
    poles: [pole1.sheet, pole2.sheet],
    chutneys: [chutneyWhiteRes.img, chutneyRedRes.img],
    ready,
  };
}
