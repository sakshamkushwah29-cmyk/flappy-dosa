import { SoundEngine } from './audio.js';
import { FlappyGame } from './engine.js';

const canvas = document.getElementById('game-canvas');
const bootLoader = document.getElementById('boot-loader');
const btnRestart = document.getElementById('btn-restart');
const btnLeaderboard = document.getElementById('btn-leaderboard');
const btnHowto = document.getElementById('btn-howto');
const btnMute = document.getElementById('btn-mute');
const muteLabel = document.getElementById('mute-label');
const btnClearScores = document.getElementById('btn-clear-scores');
const leaderboardDialog = document.getElementById('leaderboard-dialog');
const howtoDialog = document.getElementById('howto-dialog');
const statsGrid = document.getElementById('stats-grid');
const scoreList = document.getElementById('score-list');

const sound = new SoundEngine();

function renderMuteState() {
  btnMute.setAttribute('aria-pressed', String(sound.muted));
  muteLabel.textContent = sound.muted ? 'Sound: Off' : 'Sound: On';
}

function renderLeaderboard() {
  const stats = game.getStats();

  statsGrid.innerHTML = '';
  const items = [
    ['All-Time Best', stats.bestScore],
    ['Daily Best', stats.dailyBest],
    ['Total Runs', stats.runsLifetime],
  ];
  for (const [label, value] of items) {
    const box = document.createElement('div');
    box.className = 'stat-box';
    const lEl = document.createElement('span');
    lEl.className = 'stat-box__label';
    lEl.textContent = label;
    const vEl = document.createElement('span');
    vEl.className = 'stat-box__value';
    vEl.textContent = String(value);
    box.append(lEl, vEl);
    statsGrid.append(box);
  }

  scoreList.innerHTML = '';
  if (!stats.topScores.length) {
    const empty = document.createElement('li');
    empty.className = 'score-row';
    empty.textContent = 'No completed runs yet — press Space or click to play!';
    scoreList.append(empty);
    return;
  }

  stats.topScores.forEach((entry, idx) => {
    const row = document.createElement('li');
    row.className = 'score-row';

    const rank = document.createElement('span');
    rank.className = 'score-row__rank';
    rank.textContent = `#${idx + 1}`;

    const meta = document.createElement('span');
    meta.className = 'score-row__meta';
    meta.textContent = `${entry.date} ${entry.time || ''}`.trim();

    const val = document.createElement('span');
    val.className = 'score-row__score';
    val.textContent = String(entry.score);

    row.append(rank, meta, val);
    scoreList.append(row);
  });
}

const game = new FlappyGame(canvas, sound, () => {
  if (leaderboardDialog.open) renderLeaderboard();
});

let assetsReady = false;

renderMuteState();
game.sprites.ready.then(() => {
  assetsReady = true;
  if (bootLoader) bootLoader.hidden = true;
  game.start();
});

// Fallback for browsers without <dialog closedby="any"> light-dismiss support (e.g. Safari)
if (!('closedBy' in HTMLDialogElement.prototype)) {
  const isOutside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = isOutside(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && isOutside(e, dialog)) dialog.close();
      pressedOutside = false;
    });
  }
}

for (const dialog of [leaderboardDialog, howtoDialog]) {
  dialog.addEventListener('close', () => {
    dialog.returnValue = '';
    canvas.focus();
  });
}

canvas.addEventListener('pointerdown', (e) => {
  if (!assetsReady) return;
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  e.preventDefault();
  game.handleCanvasClick(e.clientX, e.clientY);
});

window.addEventListener('keydown', (e) => {
  if (!assetsReady) return;
  if (leaderboardDialog.open || howtoDialog.open) return;

  if (e.code === 'Space' || e.code === 'ArrowUp') {
    e.preventDefault();
    if (e.repeat) return;
    if (game.currentState === 'gameover') {
      game.resetToGetReady(true);
    } else {
      game.flap();
    }
  } else if (e.code === 'Enter' && game.currentState === 'gameover') {
    e.preventDefault();
    game.resetToGetReady(true);
  } else if (e.code === 'KeyP') {
    e.preventDefault();
    game.togglePause();
  }
});

btnRestart.addEventListener('click', () => {
  game.resetToGetReady(true);
  canvas.focus();
});

btnLeaderboard.addEventListener('click', () => {
  renderLeaderboard();
  leaderboardDialog.showModal();
});

btnHowto.addEventListener('click', () => {
  howtoDialog.showModal();
});

btnMute.addEventListener('click', () => {
  sound.toggleMute();
  renderMuteState();
  canvas.focus();
});

btnClearScores.addEventListener('click', () => {
  game.clearLocalData();
  renderLeaderboard();
});
