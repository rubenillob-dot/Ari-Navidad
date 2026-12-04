/**
 * Minijuego 06: Lluvia de Regalos en Leonida (Chat-Controlled Drops · 60 FPS)
 * ---------------------------------------------------------------------------
 * - Las palabras normales que escribe el chat de #imarixu (sin comandos ! ni /)
 *   determinan DÓNDE caen los paquetes (izquierda, centro, derecha) y QUÉ tipo
 *   de regalo o bonificación aparece:
 *   * oro / dorado / vip / estrella -> Regalo Legendario (+100 pts)
 *   * iman / turbo / doble / escudo -> Power-Up Imán/x2 (6s)
 *   * carbon / grinch / bomba       -> Carbón travieso (-40 pts)
 *   * Cualquier otra palabra normal -> Paquete navideño con la palabra (+35 pts)
 * - Control del trineo con ratón/táctil o flechas/A-D.
 */

import { BaseMinigame } from '../game-engine.js';
import { gameRegistry } from '../game-registry.js';
import { perfManager } from '../performance.js';

const G06_LEFT_WORDS = new Set(['izquierda', 'izq', 'oeste', 'lado1', 'l1']);
const G06_CENTER_WORDS = new Set(['centro', 'medio', 'mitad', 'arriba', 'c']);
const G06_RIGHT_WORDS = new Set(['derecha', 'der', 'este', 'lado3', 'l3']);

const G06_GOLD_WORDS = new Set(['oro', 'dorado', 'vip', 'estrella', 'sub', 'mitico', 'legendario', 'premio', 'ticket']);
const G06_BOOST_WORDS = new Set(['iman', 'turbo', 'doble', 'escudo', 'rapido', 'boost', 'magia']);
const G06_COAL_WORDS = new Set(['carbon', 'grinch', 'bomba', 'troll', 'trampa', 'hielo', 'malo']);

export class Game06LluviaRegalos extends BaseMinigame {
  mount() {
    super.mount();
    this.duration = 60;
    this.targetScore = 750;
    this._resetState();
    this._buildUI();
    this._setupCanvas();
    this._bindEvents();
    this._syncChatContext();
    this.startLoop((dt) => this._tickAndRender(dt));
  }

  _resetState() {
    this.phase = 'playing'; // playing | finished
    this.timeLeft = this.duration;
    this.score = 0;
    this.caughtCount = 0;
    this.combo = 1;
    this.magnetTimer = 0;
    this.doubleTimer = 0;
    this.sledX = 0.5; // normalized 0..1
    this.sledTargetX = 0.5;
    this.keys = { left: false, right: false };
    this.drops = [];
    this.popups = [];
    this.playerScores = new Map();
    this.ambientSpawnTimer = 0.6;
    this.animTime = 0;
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">🎁 REGLAS</span>
          <span>Mueve el saco (<strong>ratón / ← → / A-D</strong>). El chat de <strong>#imarixu</strong> decide zona (<em>izquierda, centro, derecha</em>) y tipo de caída (<em>oro, iman, doble, regalo, carbon</em>). ¡Meta: <strong>${this.targetScore} pts</strong>!</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">PUNTOS (META ${this.targetScore})</span>
            <span class="chip-val gold" data-role="score">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">ATRAPADOS</span>
            <span class="chip-val green" data-role="caught">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">COMBO / BOOST</span>
            <span class="chip-val cyan" data-role="boost">x1</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">TIEMPO</span>
            <span class="chip-val pink" data-role="timer">${this.duration}s</span>
          </div>
        </div>

        <div class="ag-timer-bar"><div class="ag-timer-fill" data-role="timer-fill"></div></div>

        <div class="ag-canvas-wrap ag-canvas-tall" data-role="canvas-wrap"></div>

        <div class="ag-status-line" data-role="status">🎁 ¡Lluvia abierta! Escribe zona y regalo en #imarixu (ej: "izquierda oro", "centro iman", "derecha regalo").</div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-gold" data-role="btn-drop-gold"><span>👑</span> Soltar Oro</button>
            <button type="button" class="fn-btn fn-btn-cyan" data-role="btn-drop-magnet"><span>🧲</span> Soltar Imán</button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elScore = q('score');
    this.elCaught = q('caught');
    this.elBoost = q('boost');
    this.elTimer = q('timer');
    this.elTimerFill = q('timer-fill');
    this.elStatus = q('status');
    this.elLeaderboard = q('leaderboard');
    this.btnDropGold = q('btn-drop-gold');
    this.btnDropMagnet = q('btn-drop-magnet');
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
    grad.addColorStop(0, '#0c0424');
    grad.addColorStop(0.58, '#230a3e');
    grad.addColorStop(1, '#10041e');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);

    // Subtle 3-zone guide dividers (Izquierda / Centro / Derecha)
    g.strokeStyle = 'rgba(0, 240, 255, 0.14)';
    g.setLineDash([6, 8]);
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(width / 3, 28);
    g.lineTo(width / 3, height - 38);
    g.moveTo((width * 2) / 3, 28);
    g.lineTo((width * 2) / 3, height - 38);
    g.stroke();
    g.setLineDash([]);

    // Zone labels at top
    g.textAlign = 'center';
    g.font = '700 11px "Rajdhani", sans-serif';
    g.fillStyle = 'rgba(186, 249, 255, 0.55)';
    g.fillText('⬅ IZQUIERDA', width / 6, 18);
    g.fillText('⬇ CENTRO', width / 2, 18);
    g.fillText('DERECHA ➡', (width * 5) / 6, 18);

    // Leonida neon skyline silhouette at bottom
    const baseY = height - 26;
    g.fillStyle = 'rgba(10, 4, 24, 0.85)';
    for (let x = 0; x < width; x += 42) {
      const bh = 22 + ((x * 17) % 38);
      g.fillRect(x, baseY - bh, 34, bh + 26);
    }
    g.fillStyle = 'rgba(255, 0, 127, 0.45)';
    g.fillRect(0, height - 26, width, 2);

    this._bgCache = bg;
  }

  _syncChatContext() {
    this.updateChatContext({
      chatHint: 'Zona: izquierda, centro, derecha · Tipo: oro, iman, doble, regalo, carbon.',
      keywords: ['izquierda', 'centro', 'derecha', 'oro', 'iman', 'carbon'],
      simPhrases: ['izquierda oro', 'centro regalo', 'derecha iman', 'centro doble', 'izquierda regalo', 'derecha carbon', 'estrella centro']
    });
  }

  _bindEvents() {
    const canvas = this.canvasCtrl.canvas;

    const updatePointer = (clientX) => {
      if (this.phase !== 'playing') return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0) return;
      const nx = (clientX - rect.left) / rect.width;
      this.sledTargetX = Math.max(0.08, Math.min(0.92, nx));
    };

    this.scope.on(canvas, 'mousemove', (e) => updatePointer(e.clientX));
    this.scope.on(canvas, 'touchmove', (e) => {
      if (e.touches && e.touches[0]) updatePointer(e.touches[0].clientX);
    }, { passive: true });

    this.scope.on(window, 'keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') this.keys.left = true;
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') this.keys.right = true;
    });
    this.scope.on(window, 'keyup', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') this.keys.left = false;
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') this.keys.right = false;
    });

    this.scope.on(this.btnDropGold, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      this._spawnDrop({ kind: 'gold', zone: 'random', label: 'ORO', author: 'Streamer', color: '#ffe600' });
    });

    this.scope.on(this.btnDropMagnet, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      this._spawnDrop({ kind: 'boost', zone: 'center', label: 'IMÁN', author: 'Streamer', color: '#00f0ff' });
    });

    this.scope.onChatEvent((payload) => {
      if (this.phase !== 'playing') return;
      this._handleChatDrop(payload);
    });
  }

  _handleChatDrop(payload) {
    let zone = 'hash';
    if (payload.words.some((w) => G06_LEFT_WORDS.has(w))) zone = 'left';
    else if (payload.words.some((w) => G06_RIGHT_WORDS.has(w))) zone = 'right';
    else if (payload.words.some((w) => G06_CENTER_WORDS.has(w))) zone = 'center';

    let kind = 'gift';
    let tag = '🎁 PAQUETE';
    let accent = 'cyan';

    if (payload.words.some((w) => G06_GOLD_WORDS.has(w))) {
      kind = 'gold';
      tag = '👑 ORO +100';
      accent = 'gold';
    } else if (payload.words.some((w) => G06_BOOST_WORDS.has(w))) {
      kind = 'boost';
      tag = '🧲 POWER-UP';
      accent = 'cyan';
    } else if (payload.words.some((w) => G06_COAL_WORDS.has(w))) {
      kind = 'coal';
      tag = '🪨 CARBÓN';
      accent = 'pink';
    }

    this._spawnDrop({
      kind,
      zone,
      label: payload.primaryWord.toUpperCase().slice(0, 10),
      author: payload.displayName,
      color: payload.userColor || '#00f0ff'
    });

    this._awardContributor(payload.displayName, payload.userColor, kind === 'gold' ? 30 : (kind === 'boost' ? 25 : 15));
    this.markChatHit(payload, {
      matchedWords: payload.words.slice(0, 2),
      tag,
      accent
    });
    this._renderLeaderboard();
  }

  _spawnDrop({ kind, zone, label, author, color }) {
    const maxDrops = perfManager.isFluid() ? 16 : 28;
    if (this.drops.length >= maxDrops) this.drops.shift();

    let normX = 0.12 + Math.random() * 0.76;
    if (zone === 'left') normX = 0.09 + Math.random() * 0.21;
    else if (zone === 'center') normX = 0.39 + Math.random() * 0.22;
    else if (zone === 'right') normX = 0.70 + Math.random() * 0.21;
    else if (zone === 'hash' && label) {
      let h = 0;
      for (let i = 0; i < label.length; i++) h = (h * 31 + label.charCodeAt(i)) % 100;
      normX = 0.1 + (h / 100) * 0.8;
    }

    const styles = {
      gift: { icon: '🎁', pts: 35, speed: 150 + Math.random() * 55, stroke: '#ff007f', r: 21 },
      gold: { icon: '👑', pts: 100, speed: 185 + Math.random() * 55, stroke: '#ffe600', r: 23 },
      boost: { icon: '🧲', pts: 45, speed: 165 + Math.random() * 45, stroke: '#00f0ff', r: 22 },
      coal: { icon: '🪨', pts: -40, speed: 195 + Math.random() * 65, stroke: '#ff1e42', r: 20 }
    };
    const st = styles[kind] || styles.gift;

    this.drops.push({
      kind,
      icon: st.icon,
      pts: st.pts,
      stroke: st.stroke,
      r: st.r,
      x: normX,
      y: -20,
      vy: st.speed,
      swayPhase: Math.random() * Math.PI * 2,
      label,
      author,
      color
    });
  }

  _awardContributor(name, color, pts) {
    const key = name.toLowerCase();
    const cur = this.playerScores.get(key) || { name, color: color || '#00f0ff', score: 0 };
    cur.score += pts;
    cur.name = name;
    this.playerScores.set(key, cur);
  }

  _addPopup(text, color, x, y) {
    const maxP = perfManager.isFluid() ? 10 : 20;
    if (this.popups.length >= maxP) this.popups.shift();
    this.popups.push({ text, color, x, y, life: 1.15, maxLife: 1.15 });
  }

  _updateHUD() {
    if (this.elScore) this.elScore.textContent = String(this.score);
    if (this.elCaught) this.elCaught.textContent = String(this.caughtCount);
    if (this.elBoost) {
      const buffs = [];
      if (this.magnetTimer > 0) buffs.push(`🧲${Math.ceil(this.magnetTimer)}s`);
      if (this.doubleTimer > 0) buffs.push(`x2`);
      this.elBoost.textContent = buffs.length ? `x${this.combo} · ${buffs.join(' ')}` : `x${this.combo}`;
    }
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score).slice(0, 4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">🎁 Chat lanzador: escribe zona + regalo...</span>';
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

  _finishGame() {
    this.phase = 'finished';
    const won = this.score >= this.targetScore;
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score)[0];
    const mvp = top ? top.name : 'Chat de #imarixu';

    if (won) {
      if (this.elStatus) this.elStatus.textContent = `🎉 ¡LLUVIA SUPERADA! ${this.score} pts (${this.caughtCount} regalos) · MVP del chat: ${mvp}`;
      this.triggerVictory({ winner: mvp, score: this.score, avgSpeed: '0.8' });
    } else {
      this.audio.playWrong();
      if (this.elStatus) this.elStatus.textContent = `⏰ Tiempo agotado: ${this.score}/${this.targetScore} pts. ¡Pulsa Reiniciar para otra lluvia!`;
    }
  }

  _tickAndRender(dt) {
    this.animTime += dt;
    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    if (this.phase === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      const pct = (this.timeLeft / this.duration) * 100;
      if (this.elTimer) this.elTimer.textContent = `${Math.ceil(this.timeLeft)}s`;
      if (this.elTimerFill) {
        this.elTimerFill.style.width = `${pct}%`;
        this.elTimerFill.classList.toggle('is-urgent', pct < 25);
      }

      if (this.magnetTimer > 0) this.magnetTimer = Math.max(0, this.magnetTimer - dt);
      if (this.doubleTimer > 0) this.doubleTimer = Math.max(0, this.doubleTimer - dt);

      // Keyboard movement
      const keySpeed = 0.88 * dt;
      if (this.keys.left) this.sledTargetX = Math.max(0.08, this.sledTargetX - keySpeed);
      if (this.keys.right) this.sledTargetX = Math.min(0.92, this.sledTargetX + keySpeed);
      this.sledX += (this.sledTargetX - this.sledX) * Math.min(1, dt * 14);

      // Gentle ambient gift trickle so solo testing is also lively
      this.ambientSpawnTimer -= dt;
      if (this.ambientSpawnTimer <= 0 && this.drops.length < 4) {
        this.ambientSpawnTimer = 1.45;
        this._spawnDrop({
          kind: Math.random() < 0.16 ? 'coal' : (Math.random() < 0.2 ? 'gold' : 'gift'),
          zone: 'random',
          label: 'LEONIDA',
          author: 'Santa',
          color: '#00f0ff'
        });
      }

      if (this.timeLeft <= 0) {
        this._finishGame();
      }
      this._updateHUD();
    }

    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    const sledPxX = this.sledX * width;
    const sledPxY = height - 42;
    const catchW = 86;

    // Update & draw drops
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.y += d.vy * dt;
      let px = d.x * width + Math.sin(this.animTime * 2.5 + d.swayPhase) * 8;

      // Magnet pulls non-coal gifts toward sled
      if (this.magnetTimer > 0 && d.kind !== 'coal' && d.y > 40) {
        const dx = sledPxX - px;
        if (Math.abs(dx) < 220) {
          d.x += Math.sign(dx) * Math.min(Math.abs(dx), 260 * dt) / width;
          px = d.x * width;
        }
      }

      // Collision with sled
      if (this.phase === 'playing' && Math.abs(d.y - sledPxY) < 30 && Math.abs(px - sledPxX) < catchW * 0.56) {
        if (d.kind === 'coal') {
          this.score = Math.max(0, this.score + d.pts);
          this.combo = 1;
          this.audio.playWrong();
          this._addPopup('🪨 -40 CARBÓN!', '#ff1e42', px, sledPxY - 26);
        } else {
          const mult = (this.doubleTimer > 0 ? 2 : 1);
          const gained = d.pts * mult;
          this.score += gained;
          this.caughtCount++;
          this.combo = Math.min(5, this.combo + 1);
          if (d.kind === 'boost') {
            this.magnetTimer = 6.0;
            this.doubleTimer = 6.0;
            this.audio.playCorrect();
            this._addPopup('🧲 IMÁN + x2!', '#00f0ff', px, sledPxY - 26);
          } else {
            this.audio.playTone(d.kind === 'gold' ? 920 : 680, 'triangle', 0.08, 0, 0.3);
            this._addPopup(`+${gained} ${d.icon}`, d.stroke, px, sledPxY - 26);
          }
          if (this.score >= this.targetScore) {
            this.drops.splice(i, 1);
            this._finishGame();
            break;
          }
        }
        this.drops.splice(i, 1);
        continue;
      }

      if (d.y > height + 30) {
        this.drops.splice(i, 1);
        continue;
      }

      // Draw drop bubble
      ctx.fillStyle = 'rgba(14, 6, 30, 0.88)';
      ctx.strokeStyle = d.stroke;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(px, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = '20px sans-serif';
      ctx.fillText(d.icon, px, d.y + 1);

      ctx.font = '700 10px "Rajdhani", sans-serif';
      ctx.fillStyle = d.stroke;
      ctx.fillText(d.label, px, d.y - d.r - 8);
    }

    // Draw Sled Catcher
    if (this.magnetTimer > 0) {
      ctx.strokeStyle = 'rgba(0, 240, 255, 0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sledPxX, sledPxY, 54 + Math.sin(this.animTime * 8) * 4, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(255, 0, 127, 0.9)';
    ctx.strokeStyle = '#ffe600';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(sledPxX - catchW * 0.5, sledPxY - 14, catchW, 28, 12);
    ctx.fill();
    ctx.stroke();

    ctx.font = '24px sans-serif';
    ctx.fillText('🛷', sledPxX, sledPxY - 2);

    // Draw popups
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.popups.splice(i, 1);
        continue;
      }
      p.y -= 42 * dt;
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.font = '700 16px "Luckiest Guy", sans-serif';
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y);
    }
    ctx.globalAlpha = 1;
  }

  reset() {
    this._resetState();
    this._updateHUD();
    this._renderLeaderboard();
    if (this.elStatus) {
      this.elStatus.textContent = '🎁 ¡Nueva lluvia de regalos! Escribe izquierda/centro/derecha + oro/iman/regalo/carbon.';
    }
  }
}

gameRegistry.register('game-06', Game06LluviaRegalos, {
  title: 'Lluvia de Regalos',
  subtitle: 'en Leonida',
  icon: '🎁',
  category: 'Arcade Canvas',
  accent: 'gold',
  implemented: true,
  chatMode: 'Las palabras del chat eligen zona y tipo de regalo o bonificación',
  description: 'Atrapa paquetes sobre Vice City mientras el chat decide dónde caen y si son oro, imán o carbón.',
  chatHint: 'Zona: izquierda, centro, derecha · Tipo: oro, iman, doble, regalo, carbon.',
  keywords: ['izquierda', 'centro', 'derecha', 'oro', 'iman', 'carbon'],
  instructions: [
    '<strong>Controla el Trineo:</strong> Muévete con el ratón, pantalla táctil o teclas <strong>← → / A-D</strong> para atrapar paquetes.',
    '<strong>El Chat Controla el Cielo:</strong> Escribir <em>izquierda, centro, derecha</em> marca la zona; <em>oro/vip</em> lanza regalos legendarios (+100), <em>iman/doble</em> lanza Power-Ups y <em>carbon</em> lanza trampas.',
    '<strong>Objetivo:</strong> Supera los <strong>750 puntos</strong> en 60 segundos para desbloquear tu tirada.'
  ]
});
