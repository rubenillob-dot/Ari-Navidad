/**
 * Minijuego 15: Batalla de Bolas de Nieve (Chat Aiming Gallery · 60 FPS)
 * ---------------------------------------------------------------------------
 * - Tablero nevado de 3x3 zonas (Izquierda/Centro/Derecha × Arriba/Medio/Abajo)
 *   con objetivos móviles (🧌 Grinch +60, ⛄ Muñeco +40, 🎯 Diana VIP +100,
 *   🎅 Ayudante aliado -25).
 * - Las palabras normales de #imarixu (sin comandos ! ni /) apuntan y lanzan:
 *   * Zonas: izquierda, centro, derecha, arriba, medio, abajo
 *   * Auto-fijado: grinch, muneco, diana, oro
 *   * Ráfaga: mega, gigante, rafaga, ventisca, bomba (lanza 3 bolas en abanico)
 *   * Cualquier otra palabra lanza una bola rápida hacia el tablero.
 * - También puedes hacer clic/tocar directamente sobre cualquier objetivo.
 */

import { BaseMinigame } from '../game-engine.js';
import { gameRegistry } from '../game-registry.js';
import { perfManager } from '../performance.js';

const G15_LEFT = new Set(['izquierda', 'izq', 'oeste', 'lado1']);
const G15_CENTER = new Set(['centro', 'medio', 'mitad']);
const G15_RIGHT = new Set(['derecha', 'der', 'este', 'lado3']);
const G15_TOP = new Set(['arriba', 'tejado', 'alto', 'cielo', 'norte']);
const G15_BOTTOM = new Set(['abajo', 'suelo', 'bajo', 'trinchera', 'sur']);
const G15_SPREAD = new Set(['mega', 'gigante', 'rafaga', 'ventisca', 'bomba', 'triple', 'hielo', 'tormenta']);

export class Game15BolasNieve extends BaseMinigame {
  mount() {
    super.mount();
    this.duration = 65;
    this.targetScore = 850;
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
    this.score = 0;
    this.hits = 0;
    this.combo = 1;
    this.targets = [];
    this.snowballs = []; // { x, y, tx, ty, sx, sy, t, dur, r, author, color, label }
    this.splats = [];
    this.playerScores = new Map();
    this.spawnTimer = 0.35;
    this.animTime = 0;
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">❄️ REGLAS</span>
          <span>Alcanza <strong>${this.targetScore} pts</strong> en ${this.duration}s: el chat de <strong>#imarixu</strong> apunta y dispara bolas (<em>izquierda/centro/derecha</em>, <em>arriba/abajo</em>, <em>grinch/diana/muneco</em> o <em>rafaga/mega</em>). ¡No dispares a 🎅!</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">PUNTOS (META ${this.targetScore})</span>
            <span class="chip-val gold" data-role="score">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">IMPACTOS</span>
            <span class="chip-val green" data-role="hits">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">COMBO</span>
            <span class="chip-val cyan" data-role="combo">x1</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">TIEMPO</span>
            <span class="chip-val pink" data-role="timer">${this.duration}s</span>
          </div>
        </div>

        <div class="ag-timer-bar"><div class="ag-timer-fill" data-role="timer-fill"></div></div>

        <div class="ag-canvas-wrap ag-canvas-tall" data-role="canvas-wrap"></div>

        <div class="ag-status-line" data-role="status">❄️ ¡Batalla abierta! Escribe zona (izquierda, centro, derecha, arriba) u objetivo (grinch, diana, rafaga) en #imarixu.</div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-cyan" data-role="btn-volley"><span>❄️</span> Ráfaga x3</button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elScore = q('score');
    this.elHits = q('hits');
    this.elCombo = q('combo');
    this.elTimer = q('timer');
    this.elTimerFill = q('timer-fill');
    this.elStatus = q('status');
    this.elLeaderboard = q('leaderboard');
    this.btnVolley = q('btn-volley');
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

    const grad = g.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, '#0a1230');
    grad.addColorStop(0.55, '#190e3c');
    grad.addColorStop(1, '#0e0720');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);

    // 3x3 shooting gallery zone grid
    g.strokeStyle = 'rgba(0, 240, 255, 0.14)';
    g.setLineDash([6, 8]);
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(width / 3, 24); g.lineTo(width / 3, height - 30);
    g.moveTo((width * 2) / 3, 24); g.lineTo((width * 2) / 3, height - 30);
    g.moveTo(16, height * 0.35); g.lineTo(width - 16, height * 0.35);
    g.moveTo(16, height * 0.66); g.lineTo(width - 16, height * 0.66);
    g.stroke();
    g.setLineDash([]);

    g.textAlign = 'center';
    g.font = '700 11px "Rajdhani", sans-serif';
    g.fillStyle = 'rgba(186, 249, 255, 0.55)';
    g.fillText('IZQUIERDA', width / 6, 16);
    g.fillText('CENTRO', width / 2, 16);
    g.fillText('DERECHA', (width * 5) / 6, 16);

    this._bgCache = bg;
  }

  _syncChatContext() {
    this.updateChatContext({
      chatHint: 'Apunta por zona (izquierda, centro, derecha, arriba) o fija objetivo (grinch, muneco, diana, rafaga).',
      keywords: ['izquierda', 'centro', 'derecha', 'grinch', 'diana', 'rafaga'],
      simPhrases: ['grinch', 'diana', 'izquierda', 'centro', 'derecha', 'arriba muneco', 'rafaga mega', 'lanzar nieve']
    });
  }

  _bindEvents() {
    const canvas = this.canvasCtrl.canvas;

    this.scope.on(canvas, 'click', (e) => {
      if (this.phase !== 'playing') return;
      const rect = canvas.getBoundingClientRect();
      this.audio.playClick();
      this._launchSnowball(e.clientX - rect.left, e.clientY - rect.top, 'Streamer', '#ffd700', 14);
    });

    this.scope.on(this.btnVolley, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      const { width, height } = this.canvasCtrl.getSize();
      this._launchSnowball(width * 0.22, height * 0.45, 'Streamer', '#00f0ff', 16);
      this._launchSnowball(width * 0.50, height * 0.35, 'Streamer', '#00f0ff', 16);
      this._launchSnowball(width * 0.78, height * 0.45, 'Streamer', '#00f0ff', 16);
    });

    this.scope.onChatEvent((payload) => {
      if (this.phase !== 'playing') return;
      this._handleChatThrow(payload);
    });
  }

  _handleChatThrow(payload) {
    const { width, height } = this.canvasCtrl.getSize();
    const isSpread = payload.words.some((w) => G15_SPREAD.has(w));

    // 1. Check direct target lock-on words (grinch / muneco / diana / oro)
    const lockMatch = (kind) => this.targets.find((t) => t.kind === kind);
    let lockedTarget = null;
    if (payload.words.includes('grinch')) lockedTarget = lockMatch('grinch');
    else if (payload.words.includes('diana') || payload.words.includes('oro')) lockedTarget = lockMatch('vip');
    else if (payload.words.includes('muneco') || payload.words.includes('nieve')) lockedTarget = lockMatch('snowman');

    if (isSpread) {
      const hostile = this.targets.filter((t) => t.kind !== 'ally');
      for (let i = 0; i < 3; i++) {
        const tgt = hostile[i];
        const tx = tgt ? tgt.x : width * (0.2 + i * 0.3);
        const ty = tgt ? tgt.y : height * (0.32 + (i % 2) * 0.22);
        this._launchSnowball(tx, ty, payload.displayName, payload.userColor, 17);
      }
      this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: '❄️ RÁFAGA x3', accent: 'gold' });
      return;
    }

    if (lockedTarget) {
      this._launchSnowball(lockedTarget.x + lockedTarget.vx * 0.25, lockedTarget.y, payload.displayName, payload.userColor, 15);
      this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: `🎯 ${lockedTarget.icon} FIJADO`, accent: 'gold' });
      return;
    }

    // 2. Zone coordinates
    let col = -1;
    let row = -1;
    if (payload.words.some((w) => G15_LEFT.has(w))) col = 0;
    else if (payload.words.some((w) => G15_CENTER.has(w))) col = 1;
    else if (payload.words.some((w) => G15_RIGHT.has(w))) col = 2;

    if (payload.words.some((w) => G15_TOP.has(w))) row = 0;
    else if (payload.words.some((w) => G15_BOTTOM.has(w))) row = 2;
    else if (payload.words.includes('medio')) row = 1;

    // Aim at a hostile target inside requested zone if present, else center of zone
    const colMin = col >= 0 ? (col * width) / 3 : 0;
    const colMax = col >= 0 ? ((col + 1) * width) / 3 : width;
    const zoneTarget = this.targets.find((t) => t.kind !== 'ally' && t.x >= colMin && t.x <= colMax);

    const tx = zoneTarget
      ? zoneTarget.x + zoneTarget.vx * 0.2
      : (col >= 0 ? (col + 0.5) * (width / 3) : width * (0.18 + Math.random() * 0.64));
    const ty = zoneTarget
      ? zoneTarget.y
      : (row >= 0 ? height * (0.2 + row * 0.27) : height * (0.22 + Math.random() * 0.52));

    this._launchSnowball(tx, ty, payload.displayName, payload.userColor, 14);
    this.markChatHit(payload, {
      matchedWords: payload.words.slice(0, 2),
      tag: col >= 0 ? `❄️ ZONA ${['IZQ', 'CENTRO', 'DER'][col]}` : '❄️ BOLA',
      accent: 'cyan'
    });
  }

  _launchSnowball(tx, ty, author, color, r = 14) {
    const { width, height } = this.canvasCtrl.getSize();
    const maxBalls = perfManager.isFluid() ? 14 : 28;
    if (this.snowballs.length >= maxBalls) this.snowballs.shift();

    this.snowballs.push({
      sx: width * 0.5 + (Math.random() - 0.5) * 80,
      sy: height - 18,
      tx,
      ty,
      x: width * 0.5,
      y: height - 18,
      t: 0,
      dur: 0.36,
      r,
      author,
      color: color || '#00f0ff'
    });
    this.audio.playTone(540, 'sine', 0.05, 0, 0.18);
  }

  _spawnTarget() {
    const { width, height } = this.canvasCtrl.getSize();
    const maxT = perfManager.isFluid() ? 5 : 8;
    if (this.targets.length >= maxT) return;

    const roll = Math.random();
    let cfg;
    if (roll < 0.22) cfg = { kind: 'vip', icon: '🎯', pts: 100, speed: 120, r: 22, color: '#ffe600' };
    else if (roll < 0.58) cfg = { kind: 'grinch', icon: '🧌', pts: 60, speed: 85, r: 24, color: '#00e676' };
    else if (roll < 0.88) cfg = { kind: 'snowman', icon: '⛄', pts: 40, speed: 65, r: 25, color: '#00f0ff' };
    else cfg = { kind: 'ally', icon: '🎅', pts: -25, speed: 70, r: 22, color: '#ff1e42' };

    const fromLeft = Math.random() < 0.5;
    const rowY = [height * 0.22, height * 0.48, height * 0.72][Math.floor(Math.random() * 3)];
    this.targets.push({
      ...cfg,
      x: fromLeft ? -24 : width + 24,
      y: rowY + (Math.random() - 0.5) * 26,
      vx: (fromLeft ? 1 : -1) * cfg.speed
    });
  }

  _resolveImpact(ball) {
    const splashR = ball.r + 22;
    let hitSomething = false;

    for (let i = this.targets.length - 1; i >= 0; i--) {
      const t = this.targets[i];
      if (Math.hypot(t.x - ball.tx, t.y - ball.ty) <= t.r + splashR) {
        hitSomething = true;
        if (t.kind === 'ally') {
          this.score = Math.max(0, this.score + t.pts);
          this.combo = 1;
          this.audio.playWrong();
          this._addSplat(t.x, t.y, '🎅 -25 ¡ALIADO!', '#ff1e42');
        } else {
          const pts = t.pts;
          this.score += pts;
          this.hits++;
          this.combo = Math.min(5, this.combo + 1);
          this._award(ball.author, ball.color, pts);
          this.audio.playTone(t.kind === 'vip' ? 940 : 720, 'triangle', 0.08, 0, 0.28);
          this._addSplat(t.x, t.y, `${t.icon} +${pts}`, t.color);
        }
        this.targets.splice(i, 1);
        break;
      }
    }

    if (!hitSomething) {
      this._addSplat(ball.tx, ball.ty, '❄️', '#bfefff');
    }

    this._updateHUD();
    this._renderLeaderboard();

    if (this.score >= this.targetScore && this.phase === 'playing') {
      this._finishBattle(true);
    }
  }

  _addSplat(x, y, text, color) {
    if (this.splats.length > (perfManager.isFluid() ? 10 : 20)) this.splats.shift();
    this.splats.push({ x, y, text, color, life: 0.9, maxLife: 0.9 });
  }

  _award(name, color, pts) {
    const key = name.toLowerCase();
    const cur = this.playerScores.get(key) || { name, color: color || '#00f0ff', score: 0 };
    cur.score += pts;
    cur.name = name;
    this.playerScores.set(key, cur);
  }

  _updateHUD() {
    if (this.elScore) this.elScore.textContent = String(this.score);
    if (this.elHits) this.elHits.textContent = String(this.hits);
    if (this.elCombo) this.elCombo.textContent = `x${this.combo}`;
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score).slice(0, 4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">❄️ Tiradores: escribe grinch, diana, izquierda...</span>';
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

  _finishBattle(won) {
    this.phase = won ? 'won' : 'lost';
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score)[0];
    const mvp = top ? top.name : 'Francotiradores de #imarixu';
    if (won) {
      if (this.elStatus) this.elStatus.textContent = `🏆 ¡BATALLA GANADA! ${this.score} pts (${this.hits} impactos) · MVP: ${mvp}`;
      this.triggerVictory({ winner: mvp, score: this.score, avgSpeed: '0.7' });
    } else {
      this.audio.playWrong();
      if (this.elStatus) this.elStatus.textContent = `⏰ Fin de la batalla: ${this.score}/${this.targetScore} pts. ¡Pulsa Reiniciar!`;
    }
  }

  _tickAndRender(dt) {
    this.animTime += dt;
    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    if (this.phase === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (this.elTimer) this.elTimer.textContent = `${Math.ceil(this.timeLeft)}s`;
      if (this.elTimerFill) {
        const pct = (this.timeLeft / this.duration) * 100;
        this.elTimerFill.style.width = `${pct}%`;
        this.elTimerFill.classList.toggle('is-urgent', pct < 25);
      }

      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this._spawnTarget();
        this.spawnTimer = 0.85;
      }

      for (let i = this.targets.length - 1; i >= 0; i--) {
        const t = this.targets[i];
        t.x += t.vx * dt;
        if (t.x < -45 || t.x > width + 45) {
          this.targets.splice(i, 1);
        }
      }

      for (let i = this.snowballs.length - 1; i >= 0; i--) {
        const b = this.snowballs[i];
        b.t += dt / b.dur;
        if (b.t >= 1) {
          this._resolveImpact(b);
          this.snowballs.splice(i, 1);
          continue;
        }
        const p = b.t;
        const arc = Math.sin(p * Math.PI) * 55;
        b.x = b.sx + (b.tx - b.sx) * p;
        b.y = b.sy + (b.ty - b.sy) * p - arc;
      }

      if (this.timeLeft <= 0 && this.phase === 'playing') {
        this._finishBattle(false);
      }
    }

    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Draw Targets
    for (const t of this.targets) {
      ctx.fillStyle = 'rgba(18, 9, 36, 0.9)';
      ctx.strokeStyle = t.color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = '24px sans-serif';
      ctx.fillText(t.icon, t.x, t.y + 1);
    }

    // Draw Snowballs in flight
    for (const b of this.snowballs) {
      const scale = 1.35 - b.t * 0.55;
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = b.color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r * scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Draw Splats
    for (let i = this.splats.length - 1; i >= 0; i--) {
      const s = this.splats[i];
      s.life -= dt;
      if (s.life <= 0) {
        this.splats.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = s.life / s.maxLife;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.beginPath();
      ctx.arc(s.x, s.y, 18 + (1 - s.life / s.maxLife) * 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = '700 16px "Luckiest Guy", sans-serif';
      ctx.fillStyle = s.color;
      ctx.fillText(s.text, s.x, s.y - 16);
    }
    ctx.globalAlpha = 1;
  }

  reset() {
    this._resetState();
    this._updateHUD();
    this._renderLeaderboard();
    if (this.elStatus) {
      this.elStatus.textContent = '❄️ ¡Nueva batalla de nieve! Escribe zona u objetivo en #imarixu.';
    }
  }
}

gameRegistry.register('game-15', Game15BolasNieve, {
  title: 'Batalla de Bolas',
  subtitle: 'de Nieve',
  icon: '❄️',
  category: 'Acción Chat',
  accent: 'cyan',
  implemented: true,
  chatMode: 'Las palabras apuntan zonas, fijan objetivos o disparan ráfagas de bolas de nieve',
  description: 'Galería nevada en Canvas donde las palabras del chat apuntan y lanzan bolas de nieve a objetivos móviles.',
  chatHint: 'Apunta por zona (izquierda, centro, derecha, arriba) o fija objetivo (grinch, muneco, diana, rafaga).',
  keywords: ['izquierda', 'centro', 'derecha', 'grinch', 'diana', 'rafaga'],
  instructions: [
    '<strong>Apunta y Lanza con el Chat:</strong> Escribe zonas (<em>izquierda, centro, derecha, arriba, abajo</em>), objetivos (<em>grinch, muneco, diana</em>) o <em>rafaga/mega</em> para disparar en abanico.',
    '<strong>Cuidado con 🎅:</strong> Golpear a un ayudante de Santa resta 25 puntos.',
    '<strong>Meta:</strong> Alcanza <strong>850 puntos</strong> en 65 segundos.'
  ]
});
