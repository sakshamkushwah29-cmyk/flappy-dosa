/**
 * Asset loader for the transparent Dosa sprite and animated transparent pole sprite sheets,
 * including per-row alpha silhouette extraction for pixel-accurate edge collision.
 */

export const MASK_ROWS = 100;

function extractRowBounds(img, frameWidth, frameHeight, cols, frameCount) {
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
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

export function createSprites() {
  const dosa = new Image();
  dosa.src = './assets/dosa.png';

  const bg = new Image();
  bg.src = './assets/bg-podipoint.webp?v=2';

  const chutneyWhite = new Image();
  chutneyWhite.src = './assets/chutney-white.png';
  const chutneyRed = new Image();
  chutneyRed.src = './assets/chutney-red.png';

  const makeSheet = (src, frameWidth, frameHeight, cols, frameCount, fps) => {
    const img = new Image();
    const sheet = {
      img,
      frameWidth,
      frameHeight,
      cols,
      frameCount,
      fps,
      rowBounds: null,
    };
    img.addEventListener('load', () => {
      sheet.rowBounds = extractRowBounds(img, frameWidth, frameHeight, cols, frameCount);
    });
    img.src = src;
    return sheet;
  };

  const poles = [
    makeSheet('./assets/pole1_sheet.webp', 67, 400, 10, 91, 15),
    makeSheet('./assets/pole2_sheet.webp', 84, 400, 10, 91, 15),
  ];

  return {
    bg,
    dosa,
    poles,
    chutneys: [chutneyWhite, chutneyRed],
  };
}
