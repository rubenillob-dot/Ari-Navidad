/**
 * Minijuego 10: Esquiva los Copos Malditos (Chat-Mutated Dodge Arena · 60 FPS)
 * ---------------------------------------------------------------------------
 * - Sobrevive 60 segundos esquivando copos malditos (ratón/táctil o WASD/←→↑↓).
 * - Las palabras escritas en #imarixu (sin comandos ! ni /) mutan la arena en vivo:
 *   * TAMAÑO: gigante / grande / mega (1.6x) vs mini / pequeno / micro (0.6x)
 *   * GRAVEDAD: gravedad / pesado / rapido (1.65x) vs flotar / luna / lento (0.5x)
 *   * PATRÓN: espiral / zigzag / rebote / lluvia / calma (estrella dorada)
 */

import { BaseMinigame } from '../game-engine.js';
import { gameRegistry } from '../game-registry.js';
import { perfManager } from '../performance.js';

const G10_BIG = new Set(['gigante', 'grande', 'enorme', 'mega', 'gordo', 'titan']);
const G10_MINI = new Set(['mini', 'pequeno', 'chico', 'micro', 'enano', 'diminuto']);
const G10_HEAVY = new Set(['gravedad', 'pesado', 'rapido', 'plomo', 'caida', 'turbo', 'veloz']);
const G10_FLOAT = new Set(['flotar', 'luna', 'lento', 'suave', 'pluma', 'espacio', 'baja']);
const G10_SPIRAL = new Set(['espiral', 'remolino', 'giro', 'vortex', 'torbellino']);
const G10_ZIGZAG = new Set(['zigzag', 'rayo', 'vibora', 'ondas', 'curva']);
const G10_BOUNCE = new Set(['rebote', 'caos', 'locura', 'pinball', 'rebotar']);
const G10_RAIN = new Set(['lluvia', 'recto', 'tormenta', 'ventisca', 'granizo']);
const G10_CALM = new Set(['calma', 'escudo', 'estrella', 'ayuda', 'oro', 'paz']);

export class Game10CoposMalditos extends BaseMinigame {
  mount() {
    super.mount();
    this.duration = 60;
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
    this.lives = 3;
    this.score = 0;
    this.invulnTimer = 0;
    this.sizeScale = 1.0;
    this.gravityScale = 1.0;
    this.pattern = 'lluvia'; // lluvia | zigzag | espiral | rebote
    this.windX = 0;
    this.mutatorTimer = 0;

    this.px = 0.5;
    this.py = 0.78;
    this.targetX = 0.5;
    this.targetY = 0.78;
    this.keys = { up: false, down: false, left: false, right: false };

    this.flakes = [];
    this.stars = [];
    this.playerScores = new Map();
    this.spawnTimer = 0.4;
    this.starTimer = 5.0;
    this.spiralAngle = 0;
    this.animTime = 0;
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">❄️ REGLAS</span>
          <span>Esquiva durante <strong>${this.duration}s</strong> (<strong>ratón / WASD / flechas</strong>). El chat de <strong>#imarixu</strong> muta <strong>Tamaño</strong> (<em>gigante/mini</em>), <strong>Gravedad</strong> (<em>pesado/luna</em>) y <strong>Patrón</strong> (<em>espiral, zigzag, rebote, calma</em>).</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">VIDAS</span>
            <span class="chip-val pink" data-role="lives">❤️❤️❤️</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">MUTADORES ACTIVOS</span>
            <span class="chip-val cyan" data-role="mutators">1.0x · LLUVIA</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">PUNTOS</span>
            <span class="chip-val gold" data-role="score">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">SOBREVIVIR</span>
            <span class="chip-val green" data-role="timer">${this.duration}s</span>
          </div>
        </div>

        <div class="ag-timer-bar"><div class="ag-timer-fill" data-role="timer-fill"></div></div>

        <div class="ag-canvas-wrap ag-canvas-tall" data-role="canvas-wrap"></div>

        <div class="ag-status-line" data-role="status">❄️ ¡Sobrevive a los copos malditos! El chat puede mutar tamaño, gravedad y patrón en vivo.</div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-cyan" data-role="btn-pattern"><span>🌀</span> Cambiar Patrón</button>
            <button type="button" class="fn-btn fn-btn-gold" data-role="btn-star"><span>⭐</span> Soltar Estrella</button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elLives = q('lives');
    this.elMutators = q('mutators');
    this.elScore = q('score');
    this.elTimer = q('timer');
    this.elTimerFill = q('timer-fill');
    this.elStatus = q('status');
    this.elLeaderboard = q('leaderboard');
    this.btnPattern = q('btn-pattern');
    this.btnStar = q('btn-star');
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
    grad.addColorStop(0, '#07112b');
    grad.addColorStop(0.55, '#130b33');
    grad.addColorStop(1, '#090314');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);

    g.strokeStyle = 'rgba(0, 240, 255, 0.08)';
    g.lineWidth = 1;
    g.beginPath();
    for (let x = 0; x < width; x += 50) { g.moveTo(x, 0); g.lineTo(x, height); }
    for (let y = 0; y < height; y += 50) { g.moveTo(0, y); g.lineTo(width, y); }
    g.stroke();

    this._bgCache = bg;
  }

  _syncChatContext() {
    this.updateChatContext({
      chatHint: 'Tamaño: gigante, mini · Gravedad: pesado, luna · Patrón: espiral, zigzag, rebote, calma.',
      keywords: ['gigante', 'mini', 'luna', 'pesado', 'espiral', 'zigzag', 'rebote', 'calma'],
      simPhrases: ['gigante', 'mini', 'luna flotar', 'pesado rapido', 'espiral', 'zigzag', 'rebote', 'calma estrella']
    });
  }

  _bindEvents() {
    const canvas = this.canvasCtrl.canvas;

    const movePointer = (clientX, clientY) => {
      if (this.phase !== 'playing') return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      this.targetX = Math.max(0.05, Math.min(0.95, (clientX - rect.left) / rect.width));
      this.targetY = Math.max(0.08, Math.min(0.92, (clientY - rect.top) / rect.height));
    };

    this.scope.on(canvas, 'mousemove', (e) => movePointer(e.clientX, e.clientY));
    this.scope.on(canvas, 'touchmove', (e) => {
      if (e.touches && e.touches[0]) movePointer(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });

    this.scope.on(window, 'keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') this.keys.left = true;
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') this.keys.right = true;
      if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') this.keys.up = true;
      if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') this.keys.down = true;
    });
    this.scope.on(window, 'keyup', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') this.keys.left = false;
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') this.keys.right = false;
      if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') this.keys.up = false;
      if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') this.keys.down = false;
    });

    this.scope.on(this.btnPattern, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      const order = ['lluvia', 'zigzag', 'espiral', 'rebote'];
      this.pattern = order[(order.indexOf(this.pattern) + 1) % order.length];
      this.mutatorTimer = 8;
      this._updateHUD();
    });

    this.scope.on(this.btnStar, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      this._spawnStar();
    });

    this.scope.onChatEvent((payload) => {
      if (this.phase !== 'playing') return;
      this._handleChatMutation(payload);
    });
  }

  _handleChatMutation(payload) {
    let applied = null;
    let accent = 'cyan';

    if (payload.words.some((w) => G10_BIG.has(w))) {
      this.sizeScale = 1.6;
      this.mutatorTimer = 7;
      applied = '❄️ COPOS GIGANTES (1.6x)';
      accent = 'pink';
    } else if (payload.words.some((w) => G10_MINI.has(w))) {
      this.sizeScale = 0.6;
      this.mutatorTimer = 7;
      applied = '✨ COPOS MINI (0.6x)';
      accent = 'cyan';
    } else if (payload.words.some((w) => G10_HEAVY.has(w))) {
      this.gravityScale = 1.65;
      this.mutatorTimer = 7;
      applied = '⬇️ GRAVEDAD ALTA (1.65x)';
      accent = 'pink';
    } else if (payload.words.some((w) => G10_FLOAT.has(w))) {
      this.gravityScale = 0.5;
      this.mutatorTimer = 7;
      applied = '🌙 GRAVEDAD LUNAR (0.5x)';
      accent = 'cyan';
    } else if (payload.words.some((w) => G10_SPIRAL.has(w))) {
      this.pattern = 'espiral';
      this.mutatorTimer = 8;
      applied = '🌀 PATRÓN ESPIRAL';
      accent = 'pink';
    } else if (payload.words.some((w) => G10_ZIGZAG.has(w))) {
      this.pattern = 'zigzag';
      this.mutatorTimer = 8;
      applied = '⚡ PATRÓN ZIGZAG';
      accent = 'gold';
    } else if (payload.words.some((w) => G10_BOUNCE.has(w))) {
      this.pattern = 'rebote';
      this.mutatorTimer = 8;
      applied = '🪩 PATRÓN REBOTE';
      accent = 'pink';
    } else if (payload.words.some((w) => G10_RAIN.has(w))) {
      this.pattern = 'lluvia';
      this.mutatorTimer = 8;
      applied = '🌧️ PATRÓN LLUVIA';
      accent = 'cyan';
    } else if (payload.words.some((w) => G10_CALM.has(w))) {
      this.gravityScale = 0.65;
      this.sizeScale = 0.8;
      this.mutatorTimer = 6;
      this._spawnStar();
      applied = '⭐ ESTRELLA + CALMA';
      accent = 'gold';
    } else {
      // Any other normal word adds subtle wind drift
      this.windX = (Math.random() - 0.5) * 140;
      this._award(payload.displayName, payload.userColor, 10);
      this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: '💨 VIENTO', accent: 'cyan' });
      this._renderLeaderboard();
      return;
    }

    this._award(payload.displayName, payload.userColor, 25);
    this.audio.playTone(accent === 'pink' ? 480 : 760, 'triangle', 0.08, 0, 0.26);
    this.markChatHit(payload, { matchedWords: payload.words.slice(0, 2), tag: applied, accent });
    if (this.elStatus) {
      this.elStatus.textContent = `${applied} activado por ${payload.displayName}!`;
    }
    this._updateHUD();
    this._renderLeaderboard();
  }

  _spawnFlake() {
    const { width, height } = this.canvasCtrl.getSize();
    const maxFlakes = perfManager.isFluid() ? 22 : 38;
    if (this.flakes.length >= maxFlakes) this.flakes.shift();

    const baseR = 11 + Math.random() * 5;
    if (this.pattern === 'espiral') {
      this.spiralAngle += 0.65;
      const spd = 115 * this.gravityScale;
      this.flakes.push({
        x: width * 0.5,
        y: 26,
        vx: Math.cos(this.spiralAngle) * spd,
        vy: Math.abs(Math.sin(this.spiralAngle)) * spd + 65 * this.gravityScale,
        r: baseR,
        phase: this.spiralAngle,
        bounces: 0,
        color: '#ff007f'
      });
    } else if (this.pattern === 'rebote') {
      this.flakes.push({
        x: 30 + Math.random() * (width - 60),
        y: -14,
        vx: (Math.random() < 0.5 ? -1 : 1) * (95 + Math.random() * 65),
        vy: (105 + Math.random() * 55) * this.gravityScale,
        r: baseR,
        phase: Math.random() * 6,
        bounces: 2,
        color: '#ffe600'
      });
    } else {
      this.flakes.push({
        x: 20 + Math.random() * (width - 40),
        y: -16,
        vx: this.windX * 0.35,
        vy: (125 + Math.random() * 75) * this.gravityScale,
        r: baseR,
        phase: Math.random() * Math.PI * 2,
        bounces: 0,
        color: this.pattern === 'zigzag' ? '#00f0ff' : '#d6f5ff'
      });
    }
  }

  _spawnStar() {
    const { width, height } = this.canvasCtrl.getSize();
    if (this.stars.length >= 3) return;
    this.stars.push({
      x: 50 + Math.random() * (width - 100),
      y: 70 + Math.random() * (height - 130),
      life: 9.0
    });
  }

  _award(name, color, pts) {
    const key = name.toLowerCase();
    const cur = this.playerScores.get(key) || { name, color: color || '#00f0ff', score: 0 };
    cur.score += pts;
    cur.name = name;
    this.playerScores.set(key, cur);
  }

  _updateHUD() {
    if (this.elLives) this.elLives.textContent = this.lives > 0 ? '❤️'.repeat(this.lives) : '💀';
    if (this.elScore) this.elScore.textContent = String(Math.floor(this.score));
    if (this.elMutators) {
      this.elMutators.textContent = `T:${this.sizeScale.toFixed(1)}x · G:${this.gravityScale.toFixed(1)}x · ${this.pattern.toUpperCase()}`;
    }
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score).slice(0, 4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">❄️ Mutadores del chat: gigante, mini, luna, espiral...</span>';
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

  _finishSurvival(won) {
    this.phase = won ? 'won' : 'lost';
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score)[0];
    const mvp = top ? top.name : 'Chat de #imarixu';
    if (won) {
      if (this.elStatus) this.elStatus.textContent = `🏆 ¡SOBREVIVISTE LOS ${this.duration}s! Puntos: ${Math.floor(this.score)} · Arquitecto del caos: ${mvp}`;
      this.triggerVictory({ winner: mvp, score: Math.floor(this.score), avgSpeed: '0.8' });
    } else {
      this.audio.playWrong();
      if (this.elStatus) this.elStatus.textContent = `❄️ ¡Congelado! Aguantaste ${(this.duration - this.timeLeft).toFixed(1)}s (${Math.floor(this.score)} pts). Pulsa Reiniciar.`;
    }
  }

  _tickAndRender(dt) {
    this.animTime += dt;
    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    if (this.phase === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      this.score += dt * 12;
      if (this.elTimer) this.elTimer.textContent = `${Math.ceil(this.timeLeft)}s`;
      if (this.elTimerFill) {
        const pct = (this.timeLeft / this.duration) * 100;
        this.elTimerFill.style.width = `${pct}%`;
      }

      if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);
      if (this.mutatorTimer > 0) {
        this.mutatorTimer = Math.max(0, this.mutatorTimer - dt);
        if (this.mutatorTimer === 0) {
          this.sizeScale = 1.0;
          this.gravityScale = 1.0;
          this.windX = 0;
        }
      }

      // Keyboard movement
      const kSpd = 0.78 * dt;
      if (this.keys.left) this.targetX = Math.max(0.05, this.targetX - kSpd);
      if (this.keys.right) this.targetX = Math.min(0.95, this.targetX + kSpd);
      if (this.keys.up) this.targetY = Math.max(0.08, this.targetY - kSpd);
      if (this.keys.down) this.targetY = Math.min(0.92, this.targetY + kSpd);

      this.px += (this.targetX - this.px) * Math.min(1, dt * 14);
      this.py += (this.targetY - this.py) * Math.min(1, dt * 14);

      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this._spawnFlake();
        this.spawnTimer = this.pattern === 'espiral' ? 0.26 : 0.34;
      }

      this.starTimer -= dt;
      if (this.starTimer <= 0) {
        this.starTimer = 6.5;
        this._spawnStar();
      }

      const playerX = this.px * width;
      const playerY = this.py * height;
      const playerR = 16;

      // Update collectibles
      for (let i = this.stars.length - 1; i >= 0; i--) {
        const st = this.stars[i];
        st.life -= dt;
        if (st.life <= 0) {
          this.stars.splice(i, 1);
          continue;
        }
        if (Math.hypot(st.x - playerX, st.y - playerY) < playerR + 18) {
          this.score += 100;
          this.audio.playCorrect();
          this.stars.splice(i, 1);
        }
      }

      // Update cursed flakes
      for (let i = this.flakes.length - 1; i >= 0; i--) {
        const f = this.flakes[i];
        const effR = f.r * this.sizeScale;
        const zig = this.pattern === 'zigzag' ? Math.sin(this.animTime * 6 + f.phase) * 165 : 0;
        f.x += (f.vx + zig) * dt;
        f.y += f.vy * dt;

        if (f.bounces > 0 && (f.x < effR || f.x > width - effR)) {
          f.vx *= -1;
          f.x = Math.max(effR, Math.min(width - effR, f.x));
          f.bounces--;
        }

        if (f.y > height + 36 || f.x < -60 || f.x > width + 60) {
          this.flakes.splice(i, 1);
          continue;
        }

        if (this.invulnTimer <= 0 && Math.hypot(f.x - playerX, f.y - playerY) < playerR + effR * 0.78) {
          this.lives--;
          this.invulnTimer = 1.5;
          this.audio.playWrong();
          this.flakes.splice(i, 1);
          if (this.lives <= 0) {
            this._finishSurvival(false);
            break;
          }
        }
      }

      if (this.timeLeft <= 0 && this.phase === 'playing') {
        this._finishSurvival(true);
      }
      this._updateHUD();
    }

    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Draw Stars
    for (const st of this.stars) {
      ctx.fillStyle = 'rgba(255, 230, 0, 0.22)';
      ctx.beginPath();
      ctx.arc(st.x, st.y, 20 + Math.sin(this.animTime * 6) * 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = '24px sans-serif';
      ctx.fillText('⭐', st.x, st.y + 1);
    }

    // Draw Cursed Snowflakes
    for (const f of this.flakes) {
      const effR = f.r * this.sizeScale;
      ctx.fillStyle = 'rgba(20, 8, 40, 0.82)';
      ctx.strokeStyle = f.color;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(f.x, f.y, effR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = `${Math.max(12, Math.round(effR * 1.25))}px sans-serif`;
      ctx.fillText('❄️', f.x, f.y + 1);
    }

    // Draw Player Core
    const px = this.px * width;
    const py = this.py * height;
    const blink = this.invulnTimer > 0 && Math.floor(this.animTime * 16) % 2 === 0;
    if (!blink) {
      ctx.fillStyle = 'rgba(0, 240, 255, 0.28)';
      ctx.strokeStyle = '#ffe600';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(px, py, 20, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = '24px sans-serif';
      ctx.fillText('🎅', px, py + 1);
    }
  }

  reset() {
    this._resetState();
    this._updateHUD();
    this._renderLeaderboard();
    if (this.elStatus) {
      this.elStatus.textContent = '❄️ ¡Nueva partida! El chat muta tamaño, gravedad y patrón en tiempo real.';
    }
  }
}

gameRegistry.register('game-10', Game10CoposMalditos, {
  title: 'Esquiva los Copos',
  subtitle: 'Malditos',
  icon: '❄️',
  category: 'Supervivencia',
  accent: 'pink',
  implemented: true,
  chatMode: 'Palabras del chat mutan tamaño, gravedad y patrón de los copos',
  description: 'Arena de esquiva contrarreloj donde el chat modifica el tamaño, la gravedad y el patrón de los copos malditos.',
  chatHint: 'Tamaño: gigante, mini · Gravedad: pesado, luna · Patrón: espiral, zigzag, rebote, calma.',
  keywords: ['gigante', 'mini', 'luna', 'pesado', 'espiral', 'zigzag', 'rebote', 'calma'],
  instructions: [
    '<strong>Esquiva 60 Segundos:</strong> Muévete con el ratón, pantalla táctil o <strong>WASD / Flechas</strong> y recoge estrellas doradas (+100 pts).',
    '<strong>El Chat Muta la Física:</strong> Escribe <em>gigante/mini</em> (tamaño), <em>pesado/luna</em> (gravedad) o <em>espiral/zigzag/rebote/calma</em> (patrón).',
    '<strong>Sin Comandos:</strong> Solo texto normal en <strong>#imarixu</strong> para controlar el caos invernal.'
  ]
});
