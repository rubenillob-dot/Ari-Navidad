/**
 * Minijuego 08: Trineo Turbo Vicefest (3-Lane Neon Highway · 60 FPS)
 * ---------------------------------------------------------------------------
 * - Autopista vertical Vicefest de 3 carriles sobre Leonida.
 * - Las palabras normales de #imarixu (sin comandos ! ni /):
 *   * izquierda / centro / derecha -> cambian el carril del trineo (también ← → / A-D).
 *   * turbo / nitro / rapido / fuego / volar -> disparan Nitro (x1.7 velocidad + invulnerable)
 *     y colocan rampas turbo ⚡ en la pista.
 *   * hielo / muro / grinch / carbon / trampa -> generan obstáculos en la pista (+15 caos).
 *   * regalo / estrella / oro -> generan estrellas de bonificación en los carriles.
 * - Meta: recorrer 2.400m en 65 segundos antes de agotar las 3 vidas.
 */

import { BaseMinigame } from '../game-engine.js';
import { gameRegistry } from '../game-registry.js';
import { perfManager } from '../performance.js';

const G08_LEFT = new Set(['izquierda', 'izq', 'oeste', 'l1', 'uno']);
const G08_CENTER = new Set(['centro', 'medio', 'recto', 'l2', 'dos']);
const G08_RIGHT = new Set(['derecha', 'der', 'este', 'l3', 'tres']);
const G08_TURBO = new Set(['turbo', 'nitro', 'rapido', 'fuego', 'volar', 'boost', 'acelerar', 'salto']);
const G08_OBSTACLE = new Set(['hielo', 'muro', 'grinch', 'carbon', 'trampa', 'cono', 'obstaculo', 'roca']);
const G08_STAR = new Set(['regalo', 'estrella', 'oro', 'rampa', 'premio', 'navidad']);

export class Game08TrineoTurbo extends BaseMinigame {
  mount() {
    super.mount();
    this.duration = 65;
    this.targetDistance = 2400;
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
    this.distance = 0;
    this.speed = 210; // px/s base road speed
    this.turboTimer = 0;
    this.invulnTimer = 0;
    this.lives = 3;
    this.score = 0;
    this.lane = 1; // 0 = left, 1 = center, 2 = right
    this.visualLane = 1;
    this.roadScroll = 0;
    this.entities = []; // { lane, y, kind: 'obstacle'|'turbo'|'star', icon, label }
    this.popups = [];
    this.playerScores = new Map();
    this.spawnTimer = 0.7;
    this.animTime = 0;
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">🛷 REGLAS</span>
          <span>Recorre <strong>${this.targetDistance}m</strong> en ${this.duration}s. El chat (o <strong>← → / A-D</strong>) cambia carriles (<em>izquierda, centro, derecha</em>), activa <em>turbo/nitro</em> o lanza <em>hielo/grinch/regalo</em> a la pista.</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">DISTANCIA (${this.targetDistance}m)</span>
            <span class="chip-val cyan" data-role="distance">0 m</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">VELOCIDAD</span>
            <span class="chip-val gold" data-role="speed">120 km/h</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">ESCUDOS</span>
            <span class="chip-val pink" data-role="lives">❤️❤️❤️</span>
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

        <div class="ag-timer-bar"><div class="ag-timer-fill" data-role="progress-fill" style="width:0%"></div></div>

        <div class="ag-canvas-wrap ag-canvas-tall" data-role="canvas-wrap"></div>

        <div class="ag-status-line" data-role="status">🛷 ¡Pista abierta! Escribe izquierda, centro, derecha, turbo, hielo o regalo en #imarixu.</div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-cyan" data-role="btn-left"><span>⬅</span> Izq</button>
            <button type="button" class="fn-btn fn-btn-gold" data-role="btn-turbo"><span>⚡</span> Turbo</button>
            <button type="button" class="fn-btn fn-btn-cyan" data-role="btn-right">Der <span>➡</span></button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elDistance = q('distance');
    this.elSpeed = q('speed');
    this.elLives = q('lives');
    this.elScore = q('score');
    this.elTimer = q('timer');
    this.elProgressFill = q('progress-fill');
    this.elStatus = q('status');
    this.elLeaderboard = q('leaderboard');
    this.btnLeft = q('btn-left');
    this.btnTurbo = q('btn-turbo');
    this.btnRight = q('btn-right');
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
    grad.addColorStop(0, '#0a031d');
    grad.addColorStop(1, '#1c0834');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);

    // 3-lane highway asphalt centered on canvas
    const roadW = Math.min(460, width * 0.72);
    const roadLeft = (width - roadW) * 0.5;
    g.fillStyle = '#120b24';
    g.fillRect(roadLeft, 0, roadW, height);

    // Neon road borders
    g.fillStyle = '#ff007f';
    g.fillRect(roadLeft - 4, 0, 4, height);
    g.fillStyle = '#00f0ff';
    g.fillRect(roadLeft + roadW, 0, 4, height);

    this._roadLeft = roadLeft;
    this._roadW = roadW;
    this._bgCache = bg;
  }

  _syncChatContext() {
    this.updateChatContext({
      chatHint: 'Carriles: izquierda, centro, derecha · Boost: turbo, nitro · Pista: hielo, muro, regalo.',
      keywords: ['izquierda', 'centro', 'derecha', 'turbo', 'hielo', 'regalo'],
      simPhrases: ['turbo', 'izquierda', 'derecha', 'centro', 'nitro rapido', 'hielo', 'regalo', 'muro']
    });
  }

  _bindEvents() {
    this.scope.on(window, 'keydown', (e) => {
      if (this.phase !== 'playing') return;
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') this._shiftLane(this.lane - 1);
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') this._shiftLane(this.lane + 1);
      if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') this._activateTurbo('Streamer', '#ffe600', null);
    });

    this.scope.on(this.btnLeft, 'click', () => { this.audio.playClick(); this._shiftLane(this.lane - 1); });
    this.scope.on(this.btnRight, 'click', () => { this.audio.playClick(); this._shiftLane(this.lane + 1); });
    this.scope.on(this.btnTurbo, 'click', () => { this.audio.playClick(); this._activateTurbo('Streamer', '#ffe600', null); });

    this.scope.onChatEvent((payload) => {
      if (this.phase !== 'playing') return;
      this._handleChatControl(payload);
    });
  }

  _shiftLane(target) {
    this.lane = Math.max(0, Math.min(2, target));
  }

  _activateTurbo(user, color, payload) {
    this.turboTimer = Math.min(4.5, this.turboTimer + 2.4);
    this._award(user, color, 35);
    this.audio.playTone(900, 'triangle', 0.1, 0, 0.3);
    this._spawnEntity('turbo', this.lane, '⚡', 'TURBO');
    if (payload) {
      this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: '⚡ NITRO +35', accent: 'gold' });
    }
    this._addPopup('⚡ NITRO TURBO!', '#ffe600');
    this._renderLeaderboard();
  }

  _handleChatControl(payload) {
    if (payload.words.some((w) => G08_LEFT.has(w))) {
      this._shiftLane(0);
      this._award(payload.displayName, payload.userColor, 15);
      this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: '⬅ CARRIL 1', accent: 'cyan' });
      this._renderLeaderboard();
      return;
    }
    if (payload.words.some((w) => G08_CENTER.has(w))) {
      this._shiftLane(1);
      this._award(payload.displayName, payload.userColor, 15);
      this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: '⬆ CARRIL 2', accent: 'cyan' });
      this._renderLeaderboard();
      return;
    }
    if (payload.words.some((w) => G08_RIGHT.has(w))) {
      this._shiftLane(2);
      this._award(payload.displayName, payload.userColor, 15);
      this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: '➡ CARRIL 3', accent: 'cyan' });
      this._renderLeaderboard();
      return;
    }
    if (payload.words.some((w) => G08_TURBO.has(w))) {
      this._activateTurbo(payload.displayName, payload.userColor, payload);
      return;
    }
    if (payload.words.some((w) => G08_OBSTACLE.has(w))) {
      const randLane = Math.floor(Math.random() * 3);
      this._spawnEntity('obstacle', randLane, '🧊', payload.primaryWord.toUpperCase().slice(0, 7));
      this._award(payload.displayName, payload.userColor, 20);
      this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: '🧊 OBSTÁCULO', accent: 'pink' });
      this._renderLeaderboard();
      return;
    }
    if (payload.words.some((w) => G08_STAR.has(w))) {
      const randLane = Math.floor(Math.random() * 3);
      this._spawnEntity('star', randLane, '🎁', '+80');
      this._award(payload.displayName, payload.userColor, 25);
      this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: '🎁 BONUS', accent: 'gold' });
      this._renderLeaderboard();
    }
  }

  _spawnEntity(kind, lane, icon, label) {
    const maxEnt = perfManager.isFluid() ? 10 : 18;
    if (this.entities.length >= maxEnt) this.entities.shift();
    this.entities.push({ kind, lane, y: -32, icon, label });
  }

  _award(name, color, pts) {
    this.score += pts;
    const key = name.toLowerCase();
    const cur = this.playerScores.get(key) || { name, color: color || '#00f0ff', score: 0 };
    cur.score += pts;
    cur.name = name;
    this.playerScores.set(key, cur);
  }

  _addPopup(text, color) {
    if (this.popups.length > 10) this.popups.shift();
    this.popups.push({ text, color, life: 1.0, maxLife: 1.0 });
  }

  _updateHUD() {
    if (this.elDistance) this.elDistance.textContent = `${Math.floor(this.distance)} m`;
    const kmh = Math.round((this.speed * (this.turboTimer > 0 ? 1.65 : 1)) * 0.65);
    if (this.elSpeed) this.elSpeed.textContent = `${kmh} km/h`;
    if (this.elLives) this.elLives.textContent = this.lives > 0 ? '❤️'.repeat(this.lives) : '💀';
    if (this.elScore) this.elScore.textContent = String(this.score);
    if (this.elProgressFill) {
      this.elProgressFill.style.width = `${Math.min(100, (this.distance / this.targetDistance) * 100)}%`;
    }
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score).slice(0, 4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">🛷 Copilotos: escribe izquierda/centro/derecha o turbo...</span>';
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

  _finishRace(won) {
    this.phase = won ? 'won' : 'lost';
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score)[0];
    const mvp = top ? top.name : 'Pilotos de #imarixu';
    if (won) {
      if (this.elStatus) this.elStatus.textContent = `🏁 ¡META DE ${this.targetDistance}m ALCANZADA! Puntos: ${this.score} · Copiloto MVP: ${mvp}`;
      this.triggerVictory({ winner: mvp, score: this.score, avgSpeed: '0.7' });
    } else {
      this.audio.playWrong();
      if (this.elStatus) this.elStatus.textContent = `💥 Carrera terminada en ${Math.floor(this.distance)}m. ¡Pulsa Reiniciar para volver a acelerar!`;
    }
  }

  _tickAndRender(dt) {
    this.animTime += dt;
    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    const roadW = this._roadW || Math.min(460, width * 0.72);
    const roadLeft = this._roadLeft || (width - roadW) * 0.5;
    const laneW = roadW / 3;
    const laneCenter = (l) => roadLeft + laneW * (l + 0.5);
    const sledY = height - 62;

    if (this.phase === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (this.elTimer) this.elTimer.textContent = `${Math.ceil(this.timeLeft)}s`;

      if (this.turboTimer > 0) this.turboTimer = Math.max(0, this.turboTimer - dt);
      if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);

      const curSpeed = this.speed * (this.turboTimer > 0 ? 1.7 : 1);
      this.speed = Math.min(340, this.speed + dt * 2.2);
      this.distance += curSpeed * dt * 0.16;
      this.roadScroll = (this.roadScroll + curSpeed * dt) % 44;

      this.visualLane += (this.lane - this.visualLane) * Math.min(1, dt * 13);

      // Ambient traffic/stars
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawnTimer = Math.max(0.55, 1.15 - (this.distance / this.targetDistance) * 0.45);
        const r = Math.random();
        const l = Math.floor(Math.random() * 3);
        if (r < 0.6) this._spawnEntity('obstacle', l, '🪨', 'CARBÓN');
        else if (r < 0.85) this._spawnEntity('star', l, '🎁', '+60');
        else this._spawnEntity('turbo', l, '⚡', 'NITRO');
      }

      // Update entities & collisions
      for (let i = this.entities.length - 1; i >= 0; i--) {
        const e = this.entities[i];
        e.y += curSpeed * dt;
        if (e.y > height + 40) {
          if (e.kind === 'obstacle') this.score += 10; // dodge bonus
          this.entities.splice(i, 1);
          continue;
        }

        if (Math.abs(e.y - sledY) < 34 && Math.abs(e.lane - this.visualLane) < 0.42) {
          if (e.kind === 'obstacle') {
            if (this.turboTimer > 0) {
              this.score += 50;
              this.audio.playTone(840, 'triangle', 0.06, 0, 0.25);
              this._addPopup('💥 SMASH +50!', '#ffe600');
            } else if (this.invulnTimer <= 0) {
              this.lives--;
              this.invulnTimer = 1.6;
              this.audio.playWrong();
              this._addPopup('💥 IMPACTO -1 ❤️', '#ff1e42');
              if (this.lives <= 0) {
                this.entities.splice(i, 1);
                this._finishRace(false);
                break;
              }
            }
          } else if (e.kind === 'turbo') {
            this.turboTimer = Math.min(4.5, this.turboTimer + 2.0);
            this.score += 40;
            this.audio.playTone(920, 'triangle', 0.08, 0, 0.28);
            this._addPopup('⚡ TURBO +40!', '#ffe600');
          } else if (e.kind === 'star') {
            this.score += 80;
            this.audio.playCorrect();
            this._addPopup('🎁 +80 PTS!', '#00f0ff');
          }
          this.entities.splice(i, 1);
        }
      }

      if (this.distance >= this.targetDistance && this.phase === 'playing') {
        this._finishRace(true);
      } else if (this.timeLeft <= 0 && this.phase === 'playing') {
        this._finishRace(false);
      }
      this._updateHUD();
    }

    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    // Animated lane dividers
    ctx.strokeStyle = 'rgba(255, 230, 0, 0.35)';
    ctx.lineWidth = 3;
    ctx.setLineDash([22, 22]);
    ctx.lineDashOffset = -this.roadScroll;
    ctx.beginPath();
    ctx.moveTo(roadLeft + laneW, 0);
    ctx.lineTo(roadLeft + laneW, height);
    ctx.moveTo(roadLeft + laneW * 2, 0);
    ctx.lineTo(roadLeft + laneW * 2, height);
    ctx.stroke();
    ctx.setLineDash([]);

    // Draw road entities
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const e of this.entities) {
      const ex = laneCenter(e.lane);
      const col = e.kind === 'obstacle' ? '#ff1e42' : (e.kind === 'turbo' ? '#ffe600' : '#00f0ff');
      ctx.fillStyle = 'rgba(15, 7, 32, 0.9)';
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(ex, e.y, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = '22px sans-serif';
      ctx.fillText(e.icon, ex, e.y + 1);
      ctx.font = '700 10px "Rajdhani", sans-serif';
      ctx.fillStyle = col;
      ctx.fillText(e.label, ex, e.y - 30);
    }

    // Draw Sleigh
    const sx = laneCenter(this.visualLane);
    if (this.turboTimer > 0) {
      // Nitro flame trail
      ctx.fillStyle = 'rgba(255, 230, 0, 0.45)';
      ctx.beginPath();
      ctx.moveTo(sx - 18, sledY + 20);
      ctx.lineTo(sx + 18, sledY + 20);
      ctx.lineTo(sx, sledY + 54 + Math.sin(this.animTime * 30) * 8);
      ctx.closePath();
      ctx.fill();
    }

    const blink = this.invulnTimer > 0 && Math.floor(this.animTime * 16) % 2 === 0;
    if (!blink) {
      ctx.fillStyle = this.turboTimer > 0 ? 'rgba(255, 230, 0, 0.35)' : 'rgba(255, 0, 127, 0.32)';
      ctx.strokeStyle = this.turboTimer > 0 ? '#ffe600' : '#00f0ff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(sx - 28, sledY - 24, 56, 48, 14);
      ctx.fill();
      ctx.stroke();

      ctx.font = '30px sans-serif';
      ctx.fillText('🛷', sx, sledY + 1);
    }

    // Floating popups
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.popups.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = p.life / p.maxLife;
      ctx.font = '700 17px "Luckiest Guy", sans-serif';
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, sx, sledY - 40 - (1 - p.life / p.maxLife) * 34);
    }
    ctx.globalAlpha = 1;
  }

  reset() {
    this._resetState();
    this._updateHUD();
    this._renderLeaderboard();
    if (this.elStatus) {
      this.elStatus.textContent = '🛷 ¡Nueva carrera Vicefest! Escribe izquierda, centro, derecha, turbo, hielo o regalo.';
    }
  }
}

gameRegistry.register('game-08', Game08TrineoTurbo, {
  title: 'Trineo Turbo',
  subtitle: 'Vicefest',
  icon: '🛷',
  category: 'Arcade Canvas',
  accent: 'cyan',
  implemented: true,
  chatMode: 'Palabras de carril, nitro y obstáculos sobre la autopista neón',
  description: 'Acelera sobre la autopista de Vice City: el chat cambia carriles, dispara Nitro o lanza obstáculos y regalos.',
  chatHint: 'Carriles: izquierda, centro, derecha · Boost: turbo, nitro · Pista: hielo, muro, regalo.',
  keywords: ['izquierda', 'centro', 'derecha', 'turbo', 'hielo', 'regalo'],
  instructions: [
    '<strong>Conducción Compartida:</strong> Cambia de carril con palabras del chat (<em>izquierda, centro, derecha</em>) o teclas <strong>← → / A-D</strong>.',
    '<strong>Turbo y Caos:</strong> Escribe <em>turbo, nitro, fuego</em> para acelerar y destrozar obstáculos, o <em>hielo, muro, regalo</em> para alterar la pista.',
    '<strong>Meta:</strong> Alcanza los <strong>2.400 metros</strong> antes de que acabe el tiempo o las 3 vidas.'
  ]
});
