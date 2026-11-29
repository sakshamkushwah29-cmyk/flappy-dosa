import { SplitMix64, generateRunSeed } from './prng.js';
import { MASK_ROWS, createSprites } from './sprites.js';

/**
 * Fixed-timestep 120 Hz Q12.20 fixed-point Flappy Bird engine
 * reconstructed from the reverse-engineered flappybird.io mechanics.
 */
export const FIXED_SHIFT = 20;
export const WN = 1 << FIXED_SHIFT; // 1,048,576
export const HZ = 120;
export const DT = 1 / HZ;

// Core world constants
export const WORLD_H = 2.56;
export const WORLD_TOP = WORLD_H / 2; // 1.28
export const MAX_FRAME_W = WORLD_H * (3 / 4); // 1.92
export const LOWEST_HEIGHT = -0.975;
export const BIRD_RADIUS = 0.080;
export const GRAVITY = 5.0;
export const FLAP_VELOCITY = 1.4;
export const FALL_CAP = 2.2;
export const SCROLL_SPEED = 0.45;
export const SPEED_STEP_INTERVAL = 15;
export const SPEED_INCREMENT = 0.03;
export const MAX_SCROLL_SPEED = 0.78;
export const PIPE_START_X = 1.2;
export const PIPE_END_X = -1.2;
export const FIRST_PIPE_STEPS = 180; // 1.5s at 120 Hz
export const PIPE_SPACING = 1.0;
export const PIPE_GAP = 0.47;
export const PIPE_MIN_Y = -0.2;
export const PIPE_MAX_Y = 0.8;
export const PIPE_HALF_WIDTH = 0.095; // fallback half-width before mask loads
export const CHUTNEY_INTERVAL = 5;
export const CHUTNEY_BONUS = 5;
export const CHUTNEY_RADIUS = 0.072;

// Pre-scaled Q12.20 fixed-point per-step values
const FP_GRAVITY_STEP = Math.trunc(Math.round(GRAVITY * WN) / HZ);
const FP_FLAP_VEL = Math.round(FLAP_VELOCITY * WN);
const FP_FALL_CAP = -Math.round(FALL_CAP * WN);
const FP_RADIUS = Math.round(BIRD_RADIUS * WN);
const FP_LOWEST = Math.round(LOWEST_HEIGHT * WN);
const FP_PIPE_HALF_W = Math.round(PIPE_HALF_WIDTH * WN);
const FP_PIPE_HALF_GAP = Math.round((PIPE_GAP / 2) * WN);
const FP_PIPE_START_X = Math.round(PIPE_START_X * WN);
const FP_PIPE_END_X = Math.round(PIPE_END_X * WN);
const FP_PIPE_SPACING = Math.round(PIPE_SPACING * WN);

const STORAGE_KEYS = {
  bestScore: 'flappy_bestScore',
  dailyBest: 'flappy_dailyBest',
  dailyDate: 'flappy_dailyDate',
  runsLifetime: 'flappy_runsLifetime',
  topScores: 'flappy_localTopScores',
};

const LEGACY_REPLAY_KEYS = ['flappy_bestGhost', 'flappy_ghostEnabled'];

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

function readInt(key, fallback = 0) {
  const n = Number.parseInt(localStorage.getItem(key) ?? '', 10);
  return Number.isFinite(n) ? n : fallback;
}

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export class FlappyGame {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {import('./audio.js').SoundEngine} sound
   * @param {() => void} onStateChange
   */
  constructor(canvas, sound, onStateChange = () => {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.sound = sound;
    this.onStateChange = onStateChange;
    this.sprites = createSprites();

    this.currentState = 'getready'; // 'getready' | 'play' | 'paused' | 'gameover'
    this.rafId = 0;
    this.lastTimestamp = 0;
    this.accumulator = 0;

    // Camera / screen shake & flash
    this.shakeTimer = 0;
    this.flashTimer = 0;
    this.groundScroll = 0;
    this.cityScroll = 0;
    this.wingTimer = 0;
    this.wingFrame = 0;

    // Play-again button bounds in CSS pixels for pointer hit-test
    this.playAgainRect = null;

    for (const k of LEGACY_REPLAY_KEYS) {
      localStorage.removeItem(k);
    }

    this.resetToGetReady(false);
  }

  start() {
    if (this.rafId) return;
    this.lastTimestamp = performance.now();
    const tick = (now) => {
      const rawDt = (now - this.lastTimestamp) / 1000;
      this.lastTimestamp = now;
      const clampedDt = Math.min(0.25, Math.max(0, rawDt));

      if (this.currentState === 'play') {
        this.accumulator += clampedDt;
        while (this.accumulator >= DT) {
          this.stepSimulation();
          this.accumulator -= DT;
          if (this.currentState !== 'play') {
            this.accumulator = 0;
            break;
          }
        }
      } else {
        this.stepIdleVisuals(clampedDt);
      }

      if (this.shakeTimer > 0) this.shakeTimer = Math.max(0, this.shakeTimer - clampedDt);
      if (this.flashTimer > 0) this.flashTimer = Math.max(0, this.flashTimer - clampedDt);

      const alpha = this.currentState === 'play' ? this.accumulator / DT : 1;
      this.render(alpha);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  getStats() {
    const storedDate = localStorage.getItem(STORAGE_KEYS.dailyDate);
    const today = todayKey();
    const dailyBest = storedDate === today ? readInt(STORAGE_KEYS.dailyBest, 0) : 0;
    return {
      bestScore: readInt(STORAGE_KEYS.bestScore, 0),
      dailyBest,
      runsLifetime: readInt(STORAGE_KEYS.runsLifetime, 0),
      topScores: readJson(STORAGE_KEYS.topScores, []),
    };
  }

  clearLocalData() {
    for (const k of Object.values(STORAGE_KEYS)) {
      localStorage.removeItem(k);
    }
    for (const k of LEGACY_REPLAY_KEYS) {
      localStorage.removeItem(k);
    }
    this.onStateChange();
  }

  resetToGetReady(playSwoosh = true) {
    this.currentState = 'getready';
    this.accumulator = 0;
    this.stepIndex = 0;
    this.score = 0;
    this.isNewBest = false;

    this.seed = generateRunSeed();
    this.prng = new SplitMix64(this.seed);

    this.birdX = 0;
    this.birdY = Math.round(0.2 * WN);
    this.prevBirdY = this.birdY;
    this.birdVy = 0;
    this.birdRot = 0;

    this.pipes = [];
    this.pipeCounter = 0;
    this.pipesPassed = 0;
    this.currentSpeed = SCROLL_SPEED;
    this.fpSpeedStep = Math.trunc(Math.round(this.currentSpeed * WN) / HZ);
    this.pipeSpawnCountdown = FIRST_PIPE_STEPS;
    this.popups = [];

    document.title = 'Flappy Dosa';
    if (playSwoosh) this.sound.play('swoosh');
    this.onStateChange();
  }

  flap() {
    if (this.currentState === 'paused') {
      this.togglePause();
      return;
    }
    if (this.currentState === 'gameover') {
      return;
    }
    if (this.currentState === 'getready') {
      this.currentState = 'play';
      document.title = 'Flappy Dosa — 0';
      this.onStateChange();
    }
    this.birdVy = FP_FLAP_VEL;
    this.sound.play('flap');
  }

  togglePause() {
    if (this.currentState === 'play') {
      this.currentState = 'paused';
      this.onStateChange();
    } else if (this.currentState === 'paused') {
      this.currentState = 'play';
      this.lastTimestamp = performance.now();
      this.onStateChange();
    }
  }

  handleCanvasClick(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;

    if (this.currentState === 'gameover' && this.playAgainRect) {
      const b = this.playAgainRect;
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        this.resetToGetReady(true);
        return;
      }
      return;
    }

    this.flap();
  }

  stepIdleVisuals(dt) {
    this.wingTimer += dt;
    if (this.wingTimer >= 0.15) {
      this.wingTimer = 0;
      this.wingFrame = (this.wingFrame + 1) % 3;
    }
    if (this.currentState === 'getready') {
      this.groundScroll = (this.groundScroll + SCROLL_SPEED * dt) % 0.16;
      this.cityScroll += SCROLL_SPEED * 0.24 * dt;
      const bob = Math.sin(performance.now() * 0.006) * 0.035;
      this.birdY = Math.round((0.2 + bob) * WN);
      this.prevBirdY = this.birdY;
      this.birdRot = 0;
    } else if (this.currentState === 'gameover') {
      // Bird continues falling to ground after hitting a pipe
      if (this.birdY - FP_RADIUS > FP_LOWEST) {
        this.prevBirdY = this.birdY;
        this.birdVy = Math.max(FP_FALL_CAP, this.birdVy - Math.round(GRAVITY * dt * WN));
        this.birdY = Math.max(FP_LOWEST + FP_RADIUS, this.birdY + Math.round(this.birdVy * dt));
        this.birdRot = -Math.PI / 2;
      }
    }
  }

  stepSimulation() {
    this.stepIndex += 1;

    // Wing & parallax updates
    this.wingTimer += DT;
    if (this.wingTimer >= 0.15) {
      this.wingTimer = 0;
      this.wingFrame = (this.wingFrame + 1) % 3;
    }
    this.groundScroll = (this.groundScroll + this.currentSpeed * DT) % 0.16;
    this.cityScroll += this.currentSpeed * 0.24 * DT;

    // Bird physics (Q12.20 fixed-point)
    this.prevBirdY = this.birdY;
    this.birdVy -= FP_GRAVITY_STEP;
    if (this.birdVy < FP_FALL_CAP) this.birdVy = FP_FALL_CAP;
    this.birdY += Math.trunc(this.birdVy / HZ);
    if (this.birdY > Math.round(1.18 * WN)) {
      this.birdY = Math.round(1.18 * WN);
      if (this.birdVy > 0) this.birdVy = 0;
    }

    // Bird rotation
    if (this.birdVy > 0) {
      this.birdRot = Math.PI / 8;
    } else {
      const target = Math.max(-Math.PI / 2, Math.PI / 8 + (this.birdVy / WN) * 0.5);
      this.birdRot += (target - this.birdRot) * 0.12;
    }

    // Pipe spawning & movement (distance-based so spacing stays constant as speed scales)
    let shouldSpawn = false;
    if (this.pipes.length === 0) {
      this.pipeSpawnCountdown -= 1;
      if (this.pipeSpawnCountdown <= 0) shouldSpawn = true;
    } else {
      const lastPipe = this.pipes[this.pipes.length - 1];
      if (lastPipe.x <= FP_PIPE_START_X - FP_PIPE_SPACING) {
        shouldSpawn = true;
      }
    }

    if (shouldSpawn) {
      const gapCenterY = this.prng.range(PIPE_MIN_Y, PIPE_MAX_Y);
      const pipeNumber = this.pipeCounter + 1;
      const hasChutney = pipeNumber % CHUTNEY_INTERVAL === 0;
      const chutneyVariant = Math.floor(pipeNumber / CHUTNEY_INTERVAL - 1) % 2;

      this.pipes.push({
        x: FP_PIPE_START_X,
        prevX: FP_PIPE_START_X,
        gapY: Math.round(gapCenterY * WN),
        variant: this.pipeCounter % 2,
        passed: false,
        chutney: hasChutney
          ? {
              collected: false,
              variant: chutneyVariant,
              phase: pipeNumber,
            }
          : null,
      });
      this.pipeCounter += 1;
    }

    for (const pipe of this.pipes) {
      pipe.prevX = pipe.x;
      pipe.x -= this.fpSpeedStep;

      if (!pipe.passed && pipe.x <= 0) {
        pipe.passed = true;
        this.pipesPassed += 1;
        this.score += 1;
        document.title = `Flappy Dosa — ${this.score}`;
        this.sound.play('score');

        if (this.pipesPassed % SPEED_STEP_INTERVAL === 0) {
          const nextSpeed = Math.min(MAX_SCROLL_SPEED, +(this.currentSpeed + SPEED_INCREMENT).toFixed(4));
          if (nextSpeed > this.currentSpeed) {
            this.currentSpeed = nextSpeed;
            this.fpSpeedStep = Math.trunc(Math.round(this.currentSpeed * WN) / HZ);
            this.popups.push({
              x: 0,
              y: 0.72,
              text: 'SPEED UP!',
              life: 1.0,
              maxLife: 1.0,
            });
          }
        }
      }
    }

    this.pipes = this.pipes.filter((p) => p.x >= FP_PIPE_END_X);

    // Update floating score popups
    for (const p of this.popups) {
      p.y += 0.35 * DT;
      p.life -= DT;
    }
    this.popups = this.popups.filter((p) => p.life > 0);

    // Collision detection: ground + chutney pickup + pixel-edge pole collision
    if (this.birdY - FP_RADIUS < FP_LOWEST) {
      this.birdY = FP_LOWEST + FP_RADIUS;
      this.triggerGameOver(false);
      return;
    }

    const birdYw = this.birdY / WN;
    const animSec = this.stepIndex / HZ;

    for (const pipe of this.pipes) {
      const pipeXw = pipe.x / WN;
      const gapCenter = pipe.gapY / WN;

      // Check Super Chutney (+5) pickup inside the gap
      if (pipe.chutney && !pipe.chutney.collected) {
        const cy = gapCenter + Math.sin(this.stepIndex * 0.06 + pipe.chutney.phase) * 0.045;
        const hitDist = BIRD_RADIUS + CHUTNEY_RADIUS;
        if (pipeXw * pipeXw + (birdYw - cy) * (birdYw - cy) <= hitDist * hitDist) {
          pipe.chutney.collected = true;
          this.score += CHUTNEY_BONUS;
          document.title = `Flappy Dosa — ${this.score}`;
          this.sound.play('super');
          this.popups.push({
            x: pipeXw,
            y: cy + 0.08,
            text: `+${CHUTNEY_BONUS} CHUTNEY!`,
            life: 0.9,
            maxLife: 0.9,
          });
        }
      }
      const switched = pipe.variant === 0;
      const topSheet = switched ? this.sprites.poles[1] : this.sprites.poles[0];
      const botSheet = switched ? this.sprites.poles[0] : this.sprites.poles[1];
      const flipY = switched;

      // Top pole: spans [gapCenter + PIPE_GAP / 2, WORLD_TOP]
      const topBottom = gapCenter + PIPE_GAP / 2;
      if (this.#circleHitsCharacterEdge(birdYw, BIRD_RADIUS, pipeXw, topBottom, WORLD_TOP, topSheet, flipY, animSec)) {
        this.triggerGameOver(true);
        return;
      }

      // Bottom pole: spans [LOWEST_HEIGHT, gapCenter - PIPE_GAP / 2]
      const bottomTop = gapCenter - PIPE_GAP / 2;
      if (this.#circleHitsCharacterEdge(birdYw, BIRD_RADIUS, pipeXw, LOWEST_HEIGHT, bottomTop, botSheet, flipY, animSec)) {
        this.triggerGameOver(true);
        return;
      }
    }
  }

  #circleHitsCharacterEdge(birdY, r, pipeX, segBottom, segTop, sheet, flipY, animSec) {
    const segH = segTop - segBottom;
    if (segH <= 0) return false;
    if (birdY + r <= segBottom || birdY - r >= segTop) return false;

    const segW = sheet
      ? segH * (sheet.frameWidth / sheet.frameHeight)
      : PIPE_HALF_WIDTH * 2;

    // Fast broad-phase horizontal check against full character width
    if (Math.abs(pipeX) >= segW / 2 + r) return false;

    const bounds = sheet?.rowBounds;
    if (!bounds) {
      return Math.abs(pipeX) < segW / 2 + r;
    }

    const frameIdx = Math.floor(animSec * sheet.fps) % sheet.frameCount;
    const frameBase = frameIdx * MASK_ROWS * 2;

    const yMin = Math.max(segBottom, birdY - r);
    const yMax = Math.min(segTop, birdY + r);

    // Sample across every silhouette row overlapping the dosa circle
    const steps = Math.max(8, Math.ceil(((yMax - yMin) / segH) * MASK_ROWS) + 1);
    for (let i = 0; i <= steps; i++) {
      const sy = yMin + ((yMax - yMin) * i) / steps;
      const t = Math.min(1, Math.max(0, (segTop - sy) / segH));
      const v = flipY ? 1 - t : t;
      const maskRow = Math.min(MASK_ROWS - 1, Math.max(0, Math.floor(v * MASK_ROWS)));
      const idx = frameBase + maskRow * 2;
      const leftNorm = bounds[idx];
      if (Number.isNaN(leftNorm)) continue;
      const rightNorm = bounds[idx + 1];

      const charLeft = pipeX + leftNorm * segW;
      const charRight = pipeX + rightNorm * segW;
      const dy = sy - birdY;
      const dxMax = Math.sqrt(Math.max(0, r * r - dy * dy));

      if (charLeft < dxMax && charRight > -dxMax) {
        return true;
      }
    }

    return false;
  }

  triggerGameOver(hitPipe) {
    this.currentState = 'gameover';
    this.shakeTimer = 0.45;
    this.flashTimer = 0.14;
    this.sound.play('hit');
    if (hitPipe) this.sound.play('die');

    this.#recordRun();
    this.onStateChange();
  }

  #recordRun() {
    const prevBest = readInt(STORAGE_KEYS.bestScore, 0);
    const runs = readInt(STORAGE_KEYS.runsLifetime, 0) + 1;
    localStorage.setItem(STORAGE_KEYS.runsLifetime, String(runs));

    const today = todayKey();
    const storedDate = localStorage.getItem(STORAGE_KEYS.dailyDate);
    let dailyBest = storedDate === today ? readInt(STORAGE_KEYS.dailyBest, 0) : 0;
    if (this.score > dailyBest) {
      dailyBest = this.score;
    }
    localStorage.setItem(STORAGE_KEYS.dailyDate, today);
    localStorage.setItem(STORAGE_KEYS.dailyBest, String(dailyBest));

    if (this.score > prevBest) {
      this.isNewBest = true;
      localStorage.setItem(STORAGE_KEYS.bestScore, String(this.score));
    }

    const list = readJson(STORAGE_KEYS.topScores, []);
    list.push({
      score: this.score,
      date: today,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    });
    list.sort((a, b) => b.score - a.score);
    localStorage.setItem(STORAGE_KEYS.topScores, JSON.stringify(list.slice(0, 10)));
  }

  render(alpha) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = this.canvas.clientWidth || 480;
    const cssH = this.canvas.clientHeight || 640;
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;

    // Letterbox background
    ctx.fillStyle = '#111111';
    ctx.fillRect(0, 0, cssW, cssH);

    // 3:4 playfield frame (world height = 2.56, maxFrameW = 1.92)
    const scale = cssH / WORLD_H; // pixels per world unit
    const frameW = Math.min(cssW, MAX_FRAME_W * scale);
    const frameX = (cssW - frameW) / 2;

    // Screen shake offset
    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeTimer > 0) {
      const mag = (this.shakeTimer / 0.45) * 0.035 * scale;
      shakeX = (Math.random() * 2 - 1) * mag;
      shakeY = (Math.random() * 2 - 1) * mag;
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(frameX, 0, frameW, cssH);
    ctx.clip();
    ctx.translate(shakeX, shakeY);

    const worldToScreenX = (wx) => frameX + frameW / 2 + wx * scale;
    const worldToScreenY = (wy) => cssH / 2 - wy * scale;

    // Sky
    ctx.fillStyle = '#4ec0ca';
    ctx.fillRect(frameX, 0, frameW, cssH);

    this.#drawBackground(ctx, frameX, frameW, cssH, scale, worldToScreenY);
    this.#drawPipes(ctx, alpha, scale, cssH, worldToScreenX, worldToScreenY);
    this.#drawChutneys(ctx, alpha, scale, worldToScreenX, worldToScreenY);
    this.#drawGround(ctx, frameX, frameW, cssH, scale, worldToScreenY);

    // Player dosa
    const by = (this.prevBirdY + (this.birdY - this.prevBirdY) * alpha) / WN;
    this.#drawBird(ctx, worldToScreenX(0), worldToScreenY(by), this.birdRot, scale);

    this.#drawPopups(ctx, scale, worldToScreenX, worldToScreenY);

    // Hit flash
    if (this.flashTimer > 0) {
      ctx.fillStyle = `rgba(255, 255, 255, ${(this.flashTimer / 0.14) * 0.7})`;
      ctx.fillRect(frameX, 0, frameW, cssH);
    }

    this.#drawHud(ctx, frameX, frameW, cssH, scale);
    ctx.restore();
  }

  #drawBackground(ctx, frameX, frameW, cssH, scale, worldToScreenY) {
    const horizonY = worldToScreenY(LOWEST_HEIGHT);
    const bg = this.sprites.bg;
    if (bg && bg.complete && bg.naturalWidth > 0) {
      const tileW = horizonY * (bg.naturalWidth / bg.naturalHeight);
      const period = tileW * 2;
      const scrollPx = (this.cityScroll * scale) % period;

      ctx.save();
      ctx.beginPath();
      ctx.rect(frameX, 0, frameW, horizonY);
      ctx.clip();
      ctx.imageSmoothingEnabled = false;

      let tileIdx = 0;
      for (let x = frameX - scrollPx; x < frameX + frameW; x += tileW) {
        if (tileIdx % 2 === 0) {
          ctx.drawImage(bg, x, 0, tileW + 0.5, horizonY);
        } else {
          ctx.save();
          ctx.translate(x + tileW + 0.5, 0);
          ctx.scale(-1, 1);
          ctx.drawImage(bg, 0, 0, tileW + 0.5, horizonY);
          ctx.restore();
        }
        tileIdx += 1;
      }
      ctx.restore();
    }
  }

  #drawPipes(ctx, alpha, scale, cssH, worldToScreenX, worldToScreenY) {
    const pipeW = PIPE_HALF_WIDTH * 2 * scale;
    const groundY = worldToScreenY(LOWEST_HEIGHT);
    const animSec = this.currentState === 'play' || this.currentState === 'gameover'
      ? this.stepIndex / HZ
      : performance.now() / 1000;

    for (const pipe of this.pipes) {
      const px = (pipe.prevX + (pipe.x - pipe.prevX) * alpha) / WN;
      const sx = worldToScreenX(px) - pipeW / 2;
      const gapCenter = pipe.gapY / WN;
      const topGapY = worldToScreenY(gapCenter + PIPE_GAP / 2);
      const botGapY = worldToScreenY(gapCenter - PIPE_GAP / 2);

      // Variant 0: switched + vertically flipped so pole2 hangs looking down on top
      // and pole1 stands upright on bottom. Variant 1: natural pole1 on top, pole2 on bottom.
      const switched = pipe.variant === 0;
      const topSheet = switched ? this.sprites.poles[1] : this.sprites.poles[0];
      const botSheet = switched ? this.sprites.poles[0] : this.sprites.poles[1];
      const flipY = switched;

      // Top animated character pole (always head pointing down)
      this.#drawPipeSegment(ctx, sx, 0, pipeW, topGapY, topSheet, flipY, animSec);
      // Bottom animated character pole (always standing upright)
      const botH = Math.max(0, groundY - botGapY);
      this.#drawPipeSegment(ctx, sx, botGapY, pipeW, botH, botSheet, flipY, animSec);
    }
  }

  #drawPipeSegment(ctx, x, y, w, h, sheet, flipY = false, nowSec = 0) {
    if (h <= 0) return;

    if (sheet && sheet.img.complete && sheet.img.naturalWidth > 0) {
      const frameIdx = Math.floor(nowSec * sheet.fps) % sheet.frameCount;
      const col = frameIdx % sheet.cols;
      const row = Math.floor(frameIdx / sheet.cols);
      const srcX = col * sheet.frameWidth;
      const srcY = row * sheet.frameHeight;
      const drawW = h * (sheet.frameWidth / sheet.frameHeight);
      const centerX = x + w / 2;

      ctx.save();
      if (flipY) {
        ctx.translate(centerX, y + h);
        ctx.scale(1, -1);
      } else {
        ctx.translate(centerX, y);
      }
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(
        sheet.img,
        srcX,
        srcY,
        sheet.frameWidth,
        sheet.frameHeight,
        -drawW / 2,
        0,
        drawW,
        h,
      );
      ctx.restore();
    } else {
      ctx.fillStyle = '#73bf2e';
      ctx.fillRect(x, y, w, h);
    }
  }

  #drawGround(ctx, frameX, frameW, cssH, scale, worldToScreenY) {
    const gy = worldToScreenY(LOWEST_HEIGHT);
    const gh = cssH - gy;

    // Dirt base
    ctx.fillStyle = '#ded895';
    ctx.fillRect(frameX, gy, frameW, gh);

    // Grass trim + diagonal chevrons
    const trimH = Math.max(14, 0.075 * scale);
    ctx.fillStyle = '#73bf2e';
    ctx.fillRect(frameX, gy, frameW, trimH);

    const stripeSpan = 0.16 * scale;
    const scrollPx = (this.groundScroll * scale) % stripeSpan;
    ctx.fillStyle = '#9ce659';
    for (let x = frameX - stripeSpan; x < frameX + frameW + stripeSpan; x += stripeSpan) {
      const sx = x - scrollPx;
      ctx.beginPath();
      ctx.moveTo(sx, gy + trimH);
      ctx.lineTo(sx + stripeSpan * 0.45, gy + trimH);
      ctx.lineTo(sx + stripeSpan * 0.75, gy);
      ctx.lineTo(sx + stripeSpan * 0.3, gy);
      ctx.closePath();
      ctx.fill();
    }

    ctx.strokeStyle = '#543847';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(frameX, gy);
    ctx.lineTo(frameX + frameW, gy);
    ctx.moveTo(frameX, gy + trimH);
    ctx.lineTo(frameX + frameW, gy + trimH);
    ctx.stroke();
  }

  #drawChutneys(ctx, alpha, scale, worldToScreenX, worldToScreenY) {
    const size = CHUTNEY_RADIUS * 2.15 * scale;
    const pulse = 1 + Math.sin(performance.now() * 0.008) * 0.1;

    for (const pipe of this.pipes) {
      if (!pipe.chutney || pipe.chutney.collected) continue;

      const px = (pipe.prevX + (pipe.x - pipe.prevX) * alpha) / WN;
      const gapCenter = pipe.gapY / WN;
      const py = gapCenter + Math.sin(this.stepIndex * 0.06 + pipe.chutney.phase) * 0.045;
      const cx = worldToScreenX(px);
      const cy = worldToScreenY(py);

      ctx.save();
      // Golden glow ring behind the +5 chutney
      ctx.fillStyle = 'rgba(250, 204, 21, 0.42)';
      ctx.beginPath();
      ctx.arc(cx, cy, (size * 0.68) * pulse, 0, Math.PI * 2);
      ctx.fill();

      const sprite = this.sprites.chutneys?.[pipe.chutney.variant];
      if (sprite && sprite.complete && sprite.naturalWidth > 0) {
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(sprite, cx - size / 2, cy - size / 2, size, size);
      } else {
        ctx.fillStyle = pipe.chutney.variant === 0 ? '#fef3c7' : '#ef4444';
        ctx.beginPath();
        ctx.arc(cx, cy, CHUTNEY_RADIUS * scale, 0, Math.PI * 2);
        ctx.fill();
      }

      this.#drawOutlinedText(
        ctx,
        `+${CHUTNEY_BONUS}`,
        cx,
        cy - size * 0.58,
        Math.max(12, Math.round(0.055 * scale)),
        '#fde047',
      );
      ctx.restore();
    }
  }

  #drawPopups(ctx, scale, worldToScreenX, worldToScreenY) {
    for (const p of this.popups) {
      const alpha = Math.max(0, Math.min(1, p.life / p.maxLife));
      ctx.save();
      ctx.globalAlpha = alpha;
      this.#drawOutlinedText(
        ctx,
        p.text,
        worldToScreenX(p.x),
        worldToScreenY(p.y),
        Math.max(15, Math.round(0.075 * scale)),
        '#fde047',
      );
      ctx.restore();
    }
  }

  #drawBird(ctx, cx, cy, rot, scale) {
    const sprite = this.sprites.dosa;
    const size = BIRD_RADIUS * 2.15 * scale;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-rot * 0.65);
    if (sprite.complete && sprite.naturalWidth > 0) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(sprite, -size / 2, -size / 2, size, size);
    } else {
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.arc(0, 0, BIRD_RADIUS * scale, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  #drawHud(ctx, frameX, frameW, cssH, scale) {
    const centerX = frameX + frameW / 2;

    if (this.currentState === 'play' || this.currentState === 'paused') {
      this.#drawOutlinedText(ctx, String(this.score), centerX, cssH * 0.13, Math.round(0.24 * scale), '#ffffff');
    }

    if (this.currentState === 'getready') {
      this.playAgainRect = null;
      this.#drawOutlinedText(ctx, 'FLAPPY DOSA', centerX, cssH * 0.18, Math.round(0.18 * scale), '#ffffff');
      this.#drawOutlinedText(ctx, 'GET READY!', centerX, cssH * 0.28, Math.round(0.12 * scale), '#86efac');
      this.#drawOutlinedText(
        ctx,
        'SPACE / CLICK TO FLAP',
        centerX,
        cssH * 0.62,
        Math.max(14, Math.round(0.065 * scale)),
        '#ffffff',
      );
      const best = readInt(STORAGE_KEYS.bestScore, 0);
      this.#drawOutlinedText(
        ctx,
        `HIGH SCORE ${best}`,
        centerX,
        cssH * 0.69,
        Math.max(13, Math.round(0.055 * scale)),
        '#fde047',
      );
    }

    if (this.currentState === 'paused') {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.fillRect(frameX, 0, frameW, cssH);
      this.#drawOutlinedText(ctx, 'PAUSED', centerX, cssH * 0.45, Math.round(0.16 * scale), '#fde047');
      this.#drawOutlinedText(ctx, 'PRESS P OR TAP TO RESUME', centerX, cssH * 0.54, Math.max(13, Math.round(0.055 * scale)), '#ffffff');
    }

    if (this.currentState === 'gameover') {
      this.#drawGameOverCard(ctx, centerX, frameW, cssH, scale);
    }
  }

  #drawGameOverCard(ctx, centerX, frameW, cssH, scale) {
    this.#drawOutlinedText(ctx, 'GAME OVER', centerX, cssH * 0.18, Math.round(0.17 * scale), '#f97316');

    const cardW = Math.min(frameW * 0.84, 340);
    const cardH = 164;
    const cardX = centerX - cardW / 2;
    const cardY = cssH * 0.27;

    ctx.fillStyle = '#ded895';
    ctx.strokeStyle = '#543847';
    ctx.lineWidth = 4;
    ctx.fillRect(cardX, cardY, cardW, cardH);
    ctx.strokeRect(cardX, cardY, cardW, cardH);

    // Inner panel
    ctx.fillStyle = '#d2c882';
    ctx.fillRect(cardX + 12, cardY + 12, cardW - 24, cardH - 24);

    const best = readInt(STORAGE_KEYS.bestScore, 0);

    // Medal slot
    const medalX = cardX + 58;
    const medalY = cardY + 88;
    const medal = this.#medalForScore(this.score);
    ctx.fillStyle = '#b9ad6b';
    ctx.beginPath();
    ctx.arc(medalX, medalY, 28, 0, Math.PI * 2);
    ctx.fill();

    if (medal) {
      ctx.fillStyle = medal.fill;
      ctx.beginPath();
      ctx.arc(medalX, medalY, 26, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = medal.stroke;
      ctx.lineWidth = 3;
      ctx.stroke();
      this.#drawOutlinedText(ctx, medal.label, medalX, medalY + 42, 12, '#ffffff');
    } else {
      ctx.fillStyle = '#78716c';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('NO MEDAL', medalX, medalY + 42);
    }

    ctx.fillStyle = '#e17055';
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('MEDAL', medalX, cardY + 38);

    // Score + Best
    const rightX = cardX + cardW - 56;
    ctx.fillStyle = '#e17055';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText('SCORE', rightX, cardY + 36);
    this.#drawOutlinedText(ctx, String(this.score), rightX, cardY + 64, 28, '#ffffff');

    ctx.fillStyle = '#e17055';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText('HIGH SCORE', rightX, cardY + 102);
    this.#drawOutlinedText(ctx, String(best), rightX, cardY + 130, 28, '#ffffff');

    if (this.isNewBest) {
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(rightX - 54, cardY + 89, 34, 15);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 10px sans-serif';
      ctx.fillText('NEW', rightX - 37, cardY + 100);
    }

    // PLAY AGAIN button
    const btnW = Math.min(220, cardW * 0.72);
    const btnH = 48;
    const btnX = centerX - btnW / 2;
    const btnY = cardY + cardH + 22;

    ctx.fillStyle = '#73bf2e';
    ctx.fillRect(btnX, btnY, btnW, btnH);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.strokeRect(btnX, btnY, btnW, btnH);
    this.#drawOutlinedText(ctx, 'PLAY AGAIN', centerX, btnY + 31, 20, '#ffffff');

    this.playAgainRect = { x: btnX, y: btnY, w: btnW, h: btnH };
  }

  #medalForScore(score) {
    if (score >= 40) return { label: 'PLATINUM', fill: '#e5e7eb', stroke: '#9ca3af' };
    if (score >= 30) return { label: 'GOLD', fill: '#facc15', stroke: '#ca8a04' };
    if (score >= 20) return { label: 'SILVER', fill: '#cbd5e1', stroke: '#64748b' };
    if (score >= 10) return { label: 'BRONZE', fill: '#d97706', stroke: '#92400e' };
    return null;
  }

  #drawOutlinedText(ctx, text, x, y, sizePx, fill) {
    ctx.save();
    ctx.font = `900 ${sizePx}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(3, Math.round(sizePx * 0.16));
    ctx.strokeStyle = '#1f2937';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = fill;
    ctx.fillText(text, x, y);
    ctx.restore();
  }
}
