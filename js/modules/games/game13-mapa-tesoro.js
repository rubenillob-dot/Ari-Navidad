/**
 * Minijuego 13: Mapa del Tesoro Invernal (Chat Coordinates & Radar Dig · 60 FPS)
 * ---------------------------------------------------------------------------
 * - Cuadrícula invernal 6x5 (A1..F5) con 5 Cofres Legendarios 👑, 6 Regalos 🎁
 *   y 4 Trampas de Carbón 🪨 enterrados bajo la nieve.
 * - Las palabras normales de #imarixu (sin comandos ! ni /) excavan el mapa:
 *   * Coordenadas directas: a1..f5 (o "b 3") excavan esa casilla exacta.
 *   * Direcciones: norte, sur, este, oeste, centro, esquina mueven y excavan.
 *   * Radar / Brujula / Mapa / Pista: lanza un pulso sonar que indica qué zona
 *     está 🔥 MUY CALIENTE respecto al cofre más cercano (+20 pts).
 *   * Cualquier otra palabra excavadora: cava la casilla asociada automáticamente.
 * - También clic directo sobre cualquier casilla del Canvas.
 */

import { BaseMinigame } from '../game-engine.js';
import { gameRegistry } from '../game-registry.js';

const G13_COLS = ['A', 'B', 'C', 'D', 'E', 'F'];
const G13_ROWS = 5;
const G13_RADAR_WORDS = new Set(['radar', 'brujula', 'mapa', 'pista', 'sonar', 'buscar', 'escanear']);

export class Game13MapaTesoro extends BaseMinigame {
  mount() {
    super.mount();
    this.duration = 75;
    this.targetChests = 5;
    this._resetState();
    this._buildUI();
    this._setupCanvas();
    this._bindEvents();
    this._syncChatContext();
    this.startLoop((dt) => this._tickAndRender(dt));
  }

  _resetState() {
    this.phase = 'playing'; // playing | won | lost
    this.timeLeft = this.duration;
    this.chestsFound = 0;
    this.dugCount = 0;
    this.score = 0;
    this.cursor = { c: 2, r: 2 };
    this.pings = [];
    this.playerScores = new Map();
    this.animTime = 0;

    // Build 6x5 board
    const total = G13_COLS.length * G13_ROWS;
    const pool = [
      ...new Array(this.targetChests).fill('chest'),
      ...new Array(6).fill('gift'),
      ...new Array(4).fill('coal'),
      ...new Array(total - this.targetChests - 10).fill('snow')
    ].sort(() => Math.random() - 0.5);

    this.grid = [];
    for (let r = 0; r < G13_ROWS; r++) {
      for (let c = 0; c < G13_COLS.length; c++) {
        this.grid.push({
          c,
          r,
          coord: `${G13_COLS[c]}${r + 1}`,
          type: pool[r * G13_COLS.length + c],
          dug: false,
          heat: 0, // 0 cold, 1 warm, 2 hot
          revealAnim: 0,
          by: ''
        });
      }
    }
  }

  _getCell(c, r) {
    if (c < 0 || c >= G13_COLS.length || r < 0 || r >= G13_ROWS) return null;
    return this.grid[r * G13_COLS.length + c];
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">🗺️ REGLAS</span>
          <span>Desentierra los <strong>${this.targetChests} Cofres 👑</strong> en ${this.duration}s: el chat de <strong>#imarixu</strong> escribe coordenadas (<em>a1..f5</em>), rumbos (<em>norte, sur, este, oeste, centro</em>) o <em>radar / brujula</em> para detectar calor.</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">COFRES 👑</span>
            <span class="chip-val gold" data-role="chests">0 / ${this.targetChests}</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">EXCAVADAS</span>
            <span class="chip-val cyan" data-role="dug">0 / 30</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">PUNTOS</span>
            <span class="chip-val green" data-role="score">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">TIEMPO</span>
            <span class="chip-val pink" data-role="timer">${this.duration}s</span>
          </div>
        </div>

        <div class="ag-timer-bar"><div class="ag-timer-fill" data-role="timer-fill"></div></div>

        <div class="ag-canvas-wrap ag-canvas-tall" data-role="canvas-wrap"></div>

        <div class="ag-status-line" data-role="status">🗺️ ¡Mapa listo! Escribe coordenadas (ej: b3, d4, a1), norte/sur/este/oeste o "radar" en #imarixu.</div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-cyan" data-role="btn-radar"><span>📡</span> Pulso Radar</button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elChests = q('chests');
    this.elDug = q('dug');
    this.elScore = q('score');
    this.elTimer = q('timer');
    this.elTimerFill = q('timer-fill');
    this.elStatus = q('status');
    this.elLeaderboard = q('leaderboard');
    this.btnRadar = q('btn-radar');
  }

  _setupCanvas() {
    const wrap = this.container.querySelector('[data-role="canvas-wrap"]');
    this._bgCache = null;
    this.canvasCtrl = this.createResponsiveCanvas(wrap, {
      minHeight: 330,
      alpha: false,
      onResize: ({ width, height }) => this._bakeBg(width, height)
    });
    const { width, height } = this.canvasCtrl.getSize();
    this._bakeBg(width, height);
    this.scope.addCleanup(() => {
      if (this._bgCache) {
        this._bgCache.width = 0;
        this._bgCache.height = 0;
        this._bgCache = null;
      }
    });
  }

  _bakeBg(width, height) {
    const bg = this._bgCache || document.createElement('canvas');
    bg.width = Math.max(1, width);
    bg.height = Math.max(1, height);
    const g = bg.getContext('2d');
    if (!g) return;
    const grad = g.createLinearGradient(0, 0, width, height);
    grad.addColorStop(0, '#09152d');
    grad.addColorStop(1, '#120828');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);
    this._bgCache = bg;
  }

  _syncChatContext() {
    this.updateChatContext({
      chatHint: 'Excava con coordenadas (a1..f5), direcciones (norte, sur, este, oeste) o escanea con "radar".',
      keywords: ['a1', 'c3', 'e4', 'norte', 'sur', 'radar'],
      simPhrases: ['a1', 'b2', 'c3', 'd4', 'e5', 'f2', 'b4', 'radar', 'norte', 'este', 'centro']
    });
  }

  _getGridLayout() {
    const { width, height } = this.canvasCtrl.getSize();
    const padX = 36;
    const padY = 28;
    const cellW = Math.min(92, (width - padX * 2) / G13_COLS.length);
    const cellH = Math.min(58, (height - padY * 2) / G13_ROWS);
    const gridW = cellW * G13_COLS.length;
    const gridH = cellH * G13_ROWS;
    const ox = (width - gridW) * 0.5;
    const oy = (height - gridH) * 0.5 + 8;
    return { ox, oy, cellW, cellH };
  }

  _bindEvents() {
    const canvas = this.canvasCtrl.canvas;

    this.scope.on(canvas, 'click', (e) => {
      if (this.phase !== 'playing') return;
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const { ox, oy, cellW, cellH } = this._getGridLayout();
      const c = Math.floor((x - ox) / cellW);
      const r = Math.floor((y - oy) / cellH);
      const cell = this._getCell(c, r);
      if (cell) {
        this.audio.playClick();
        this._digCell(cell, 'Streamer', '#ffd700', null);
      }
    });

    this.scope.on(this.btnRadar, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      this._triggerRadarPing('Streamer', '#00f0ff', null);
    });

    this.scope.onChatEvent((payload) => {
      if (this.phase !== 'playing') return;
      this._handleChatDig(payload);
    });
  }

  _handleChatDig(payload) {
    // 1. Radar / Sonar word
    if (payload.words.some((w) => G13_RADAR_WORDS.has(w))) {
      this._triggerRadarPing(payload.displayName, payload.userColor, payload);
      return;
    }

    // 2. Direct coordinate like "b3", "c4", "a 1"
    let targetCell = null;
    for (const w of payload.words) {
      const m = /^([a-f])([1-5])$/.exec(w);
      if (m) {
        const c = m[1].charCodeAt(0) - 97;
        const r = parseInt(m[2], 10) - 1;
        targetCell = this._getCell(c, r);
        if (targetCell) break;
      }
    }

    if (!targetCell && payload.words.length >= 2) {
      const colW = payload.words.find((w) => /^[a-f]$/.test(w));
      const rowW = payload.words.find((w) => /^[1-5]$/.test(w));
      if (colW && rowW) {
        targetCell = this._getCell(colW.charCodeAt(0) - 97, parseInt(rowW, 10) - 1);
      }
    }

    // 3. Directional movement from cursor
    if (!targetCell) {
      let { c, r } = this.cursor;
      if (payload.words.includes('norte') || payload.words.includes('arriba')) r = Math.max(0, r - 1);
      else if (payload.words.includes('sur') || payload.words.includes('abajo')) r = Math.min(G13_ROWS - 1, r + 1);
      else if (payload.words.includes('este') || payload.words.includes('derecha')) c = Math.min(G13_COLS.length - 1, c + 1);
      else if (payload.words.includes('oeste') || payload.words.includes('izquierda')) c = Math.max(0, c - 1);
      else if (payload.words.includes('centro')) { c = 2; r = 2; }
      else if (payload.words.includes('esquina')) { c = Math.random() < 0.5 ? 0 : 5; r = Math.random() < 0.5 ? 0 : 4; }
      else {
        // Hash any other normal word to an undug tile
        const undug = this.grid.filter((cell) => !cell.dug);
        if (undug.length > 0) {
          let h = 0;
          for (let i = 0; i < payload.primaryWord.length; i++) h = (h * 31 + payload.primaryWord.charCodeAt(i)) % undug.length;
          targetCell = undug[h];
        }
      }
      if (!targetCell) {
        targetCell = this._getCell(c, r);
        if (targetCell && targetCell.dug) {
          // Pick nearest undug neighbor
          const undug = this.grid.filter((cell) => !cell.dug);
          undug.sort((a, b) => (Math.abs(a.c - c) + Math.abs(a.r - r)) - (Math.abs(b.c - c) + Math.abs(b.r - r)));
          targetCell = undug[0] || targetCell;
        }
      }
    }

    if (targetCell) {
      this._digCell(targetCell, payload.displayName, payload.userColor, payload);
    }
  }

  _nearestHiddenChestDist(c, r) {
    let best = 99;
    for (const cell of this.grid) {
      if (!cell.dug && cell.type === 'chest') {
        const d = Math.abs(cell.c - c) + Math.abs(cell.r - r);
        if (d < best) best = d;
      }
    }
    return best;
  }

  _triggerRadarPing(user, color, payload) {
    const hiddenChests = this.grid.filter((cell) => !cell.dug && cell.type === 'chest');
    if (hiddenChests.length === 0) return;
    const target = hiddenChests[Math.floor(Math.random() * hiddenChests.length)];
    // Give approximate zone hint (column OR row) without giving both
    const hintText = Math.random() < 0.5
      ? `Columna ${G13_COLS[target.c]}`
      : `Fila ${target.r + 1}`;

    this.pings.push({ c: target.c, r: target.r, life: 1.4, maxLife: 1.4 });
    this._award(user, color, 20);
    this.audio.playTone(840, 'sine', 0.12, 0, 0.25);
    if (payload) {
      this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: `📡 ${hintText}`, accent: 'cyan' });
    }
    if (this.elStatus) {
      this.elStatus.textContent = `📡 ¡Sonar de ${user}! Señal dorada detectada cerca de: ${hintText}.`;
    }
    this._renderLeaderboard();
  }

  _digCell(cell, user, color, payload) {
    this.cursor = { c: cell.c, r: cell.r };
    if (cell.dug) return;

    cell.dug = true;
    cell.revealAnim = 1.0;
    cell.by = user;
    this.dugCount++;

    const dist = this._nearestHiddenChestDist(cell.c, cell.r);
    cell.heat = dist <= 1 ? 2 : (dist <= 2 ? 1 : 0);

    let tag = `❄️ ${cell.coord}`;
    let accent = 'cyan';

    if (cell.type === 'chest') {
      this.chestsFound++;
      this._award(user, color, 150);
      this.audio.playCorrect();
      this.confetti.blast(45);
      tag = `👑 COFRE ${cell.coord} +150`;
      accent = 'gold';
      if (this.elStatus) {
        this.elStatus.textContent = `👑 ¡${user} desenterró un Cofre Legendario en ${cell.coord} (${this.chestsFound}/${this.targetChests})!`;
      }
    } else if (cell.type === 'gift') {
      this._award(user, color, 50);
      this.audio.playTone(760, 'triangle', 0.08, 0, 0.28);
      tag = `🎁 REGALO ${cell.coord} +50`;
      accent = 'cyan';
      if (this.elStatus) {
        this.elStatus.textContent = `🎁 ${user} halló un regalo en ${cell.coord} (+50 pts). Calor: ${cell.heat === 2 ? '🔥 ¡ARDE!' : (cell.heat === 1 ? '🟡 Tibio' : '❄️ Frío')}`;
      }
    } else if (cell.type === 'coal') {
      this.score = Math.max(0, this.score - 20);
      this.audio.playWrong();
      tag = `🪨 CARBÓN ${cell.coord}`;
      accent = 'pink';
      if (this.elStatus) {
        this.elStatus.textContent = `🪨 ¡Ups! ${user} picó carbón congelado en ${cell.coord}.`;
      }
    } else {
      this._award(user, color, 15);
      this.audio.playTone(540, 'sine', 0.06, 0, 0.2);
      const heatLabel = cell.heat === 2 ? '🔥 ARDE' : (cell.heat === 1 ? '🟡 TIBIO' : '❄️ FRÍO');
      tag = `${cell.coord} ${heatLabel}`;
      accent = cell.heat === 2 ? 'gold' : 'cyan';
      if (this.elStatus) {
        this.elStatus.textContent = `⛏️ ${user} excavó ${cell.coord} → ${heatLabel} respecto al cofre más cercano.`;
      }
    }

    if (payload) {
      this.markChatHit(payload, { matchedWords: payload.words.slice(0, 2), tag, accent });
    }

    this._updateHUD();
    this._renderLeaderboard();

    if (this.chestsFound >= this.targetChests) {
      this._finishMap(true);
    }
  }

  _award(name, color, pts) {
    this.score += pts;
    const key = name.toLowerCase();
    const cur = this.playerScores.get(key) || { name, color: color || '#00f0ff', score: 0 };
    cur.score += pts;
    cur.name = name;
    this.playerScores.set(key, cur);
  }

  _updateHUD() {
    if (this.elChests) this.elChests.textContent = `${this.chestsFound} / ${this.targetChests}`;
    if (this.elDug) this.elDug.textContent = `${this.dugCount} / ${this.grid.length}`;
    if (this.elScore) this.elScore.textContent = String(this.score);
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score).slice(0, 4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">🗺️ Exploradores: escribe a1..f5 o radar...</span>';
      return;
    }
    const medals = ['🥇', '🥈', '🥉', '⭐'];
    this.elLeaderboard.innerHTML = top.map((p, i) => `
      <span class="ag-lb-chip">
        <span>${medals[i] || '⭐'}</span>
        <strong style="color:${this.chat.escapeHtml(p.color)}">${this.chat.escapeHtml(p.name)}</strong>
        <span class="ag-lb-pts">${p.score}</span>
      </span>
    `).join('');
  }

  _finishMap(won) {
    this.phase = won ? 'won' : 'lost';
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score)[0];
    const mvp = top ? top.name : 'Exploradores de #imarixu';
    if (won) {
      if (this.elStatus) this.elStatus.textContent = `👑 ¡TODOS LOS TESOROS HALLADOS! Puntos: ${this.score} · Explorador MVP: ${mvp}`;
      this.triggerVictory({ winner: mvp, score: this.score, avgSpeed: '0.8' });
    } else {
      // Reveal remaining chests on timeout
      this.grid.forEach((cell) => { if (cell.type === 'chest') cell.dug = true; });
      this.audio.playWrong();
      if (this.elStatus) this.elStatus.textContent = `⏰ Tiempo agotado: ${this.chestsFound}/${this.targetChests} cofres encontrados. Pulsa Reiniciar.`;
    }
  }

  _tickAndRender(dt) {
    this.animTime += dt;
    if (this.phase === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (this.elTimer) this.elTimer.textContent = `${Math.ceil(this.timeLeft)}s`;
      if (this.elTimerFill) {
        const pct = (this.timeLeft / this.duration) * 100;
        this.elTimerFill.style.width = `${pct}%`;
        this.elTimerFill.classList.toggle('is-urgent', pct < 25);
      }
      if (this.timeLeft <= 0) this._finishMap(false);
    }

    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    const { ox, oy, cellW, cellH } = this._getGridLayout();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Column headers (A-F) and Row headers (1-5)
    ctx.font = '700 12px "Rajdhani", sans-serif';
    ctx.fillStyle = '#00f0ff';
    for (let c = 0; c < G13_COLS.length; c++) {
      ctx.fillText(G13_COLS[c], ox + c * cellW + cellW * 0.5, oy - 12);
    }
    for (let r = 0; r < G13_ROWS; r++) {
      ctx.fillText(String(r + 1), ox - 16, oy + r * cellH + cellH * 0.5);
    }

    // Draw grid tiles
    for (const cell of this.grid) {
      if (cell.revealAnim > 0) cell.revealAnim = Math.max(0, cell.revealAnim - dt * 3);
      const x = ox + cell.c * cellW + 3;
      const y = oy + cell.r * cellH + 3;
      const w = cellW - 6;
      const h = cellH - 6;

      const isCursor = cell.c === this.cursor.c && cell.r === this.cursor.r;
      if (!cell.dug) {
        ctx.fillStyle = 'rgba(28, 18, 56, 0.9)';
        ctx.strokeStyle = isCursor ? '#ffe600' : 'rgba(0, 240, 255, 0.35)';
        ctx.lineWidth = isCursor ? 2.5 : 1.4;
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, 8);
        ctx.fill();
        ctx.stroke();

        ctx.font = '700 12px "Rajdhani", sans-serif';
        ctx.fillStyle = 'rgba(200, 232, 255, 0.65)';
        ctx.fillText(cell.coord, x + w * 0.5, y + h * 0.5);
      } else {
        const bgCol = cell.type === 'chest'
          ? 'rgba(255, 230, 0, 0.28)'
          : (cell.type === 'gift' ? 'rgba(0, 240, 255, 0.22)' : (cell.type === 'coal' ? 'rgba(255, 30, 66, 0.24)' : 'rgba(10, 6, 22, 0.72)'));
        const strokeCol = cell.type === 'chest'
          ? '#ffe600'
          : (cell.type === 'gift' ? '#00f0ff' : (cell.type === 'coal' ? '#ff1e42' : (cell.heat === 2 ? '#ff6600' : 'rgba(255,255,255,0.12)')));

        ctx.fillStyle = bgCol;
        ctx.strokeStyle = strokeCol;
        ctx.lineWidth = cell.type === 'chest' ? 2.6 : 1.5;
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, 8);
        ctx.fill();
        ctx.stroke();

        const icon = cell.type === 'chest'
          ? '👑'
          : (cell.type === 'gift' ? '🎁' : (cell.type === 'coal' ? '🪨' : (cell.heat === 2 ? '🔥' : (cell.heat === 1 ? '🟡' : '❄️'))));
        ctx.font = cell.type === 'chest' ? '24px sans-serif' : '18px sans-serif';
        ctx.fillText(icon, x + w * 0.5, y + h * 0.5);
      }
    }

    // Radar sonar pings
    for (let i = this.pings.length - 1; i >= 0; i--) {
      const p = this.pings[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.pings.splice(i, 1);
        continue;
      }
      const px = ox + (p.c + 0.5) * cellW;
      const py = oy + (p.r + 0.5) * cellH;
      const prog = 1 - p.life / p.maxLife;
      ctx.globalAlpha = p.life / p.maxLife;
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(px, py, 12 + prog * 95, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  reset() {
    this._resetState();
    this._updateHUD();
    this._renderLeaderboard();
    if (this.elStatus) {
      this.elStatus.textContent = '🗺️ ¡Nuevo mapa invernal! Escribe coordenadas (a1..f5), rumbos o "radar".';
    }
  }
}

gameRegistry.register('game-13', Game13MapaTesoro, {
  title: 'Mapa del Tesoro',
  subtitle: 'Invernal',
  icon: '🗺️',
  category: 'Estrategia',
  accent: 'cyan',
  implemented: true,
  chatMode: 'Coordenadas (a1..f5), direcciones y sonar radar para excavar cofres',
  description: 'Excava la cuadrícula nevada de Leonida usando coordenadas y pistas del chat para desenterrar 5 cofres.',
  chatHint: 'Excava con coordenadas (a1..f5), direcciones (norte, sur, este, oeste) o escanea con "radar".',
  keywords: ['a1', 'c3', 'e4', 'norte', 'sur', 'radar'],
  instructions: [
    '<strong>Excava con Coordenadas:</strong> Escribe casillas como <em>a1, b3, d4, f5</em> o rumbos (<em>norte, sur, este, oeste, centro</em>) en <strong>#imarixu</strong>.',
    '<strong>Calor y Radar:</strong> Cada excavación indica si estás 🔥 Ardiendo, 🟡 Tibio o ❄️ Frío; escribe <em>radar</em> para lanzar un sonar.',
    '<strong>Meta:</strong> Encuentra los <strong>5 Cofres Legendarios 👑</strong> antes de que acabe el tiempo.'
  ]
});
