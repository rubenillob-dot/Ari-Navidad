/**
 * Minijuego 12: Torre de Luces (Chat Stacking & Weight Physics · 60 FPS)
 * ---------------------------------------------------------------------------
 * - Las palabras normales de #imarixu (sin comandos ! ni /) apilan bloques
 *   luminosos de colores hacia el cielo navideño de Leonida:
 *   * Palabras largas (>= 7 letras) -> Bloque XL Estable + Multiplicador (x2..x4)!
 *   * Palabras repetidas            -> Añaden PESO/SOBRECARGA (+22%) y balanceo;
 *     si llega al 100%, los 2 bloques superiores caen!
 *   * Palabras de color (rojo, cian, oro, rosa, verde, azul) -> Armonía +20 pts.
 * - Meta: construir una torre de 18 pisos en 70 segundos.
 */

import { BaseMinigame } from '../game-engine.js';
import { gameRegistry } from '../game-registry.js';

const G12_COLOR_MAP = {
  rojo: '#ff1e42',
  cian: '#00f0ff',
  oro: '#ffe600',
  dorado: '#ffe600',
  rosa: '#ff007f',
  verde: '#00e676',
  azul: '#3b82f6',
  morado: '#a855f7',
  blanco: '#f0f9ff'
};

const G12_NEON_PALETTE = ['#ff007f', '#00f0ff', '#ffe600', '#00e676', '#a855f7', '#ff6600'];

export class Game12TorreLuces extends BaseMinigame {
  mount() {
    super.mount();
    this.duration = 70;
    this.targetFloors = 18;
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
    this.blocks = []; // { word, author, color, w, h, isHeavy, isXL, yOffset, dropAnim }
    this.wordCounts = new Map();
    this.weight = 0; // 0..100 overload risk
    this.multiplier = 1;
    this.score = 0;
    this.cameraY = 0;
    this.swayAngle = 0;
    this.popups = [];
    this.playerScores = new Map();
    this.animTime = 0;
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">🗼 REGLAS</span>
          <span>Apila <strong>${this.targetFloors} pisos</strong> en ${this.duration}s: cada palabra de <strong>#imarixu</strong> añade un bloque de luz; <strong>palabras largas (7+ letras)</strong> suben el <strong>Multiplicador</strong> y estabilizan, pero <strong>palabras repetidas</strong> añaden peso y pueden derrumbar pisos.</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">ALTURA (META ${this.targetFloors})</span>
            <span class="chip-val green" data-role="floors">0 / ${this.targetFloors}</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">MULTIPLICADOR</span>
            <span class="chip-val gold" data-role="mult">x1</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">PESO / RIESGO</span>
            <span class="chip-val pink" data-role="weight">0%</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">PUNTOS</span>
            <span class="chip-val cyan" data-role="score">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">TIEMPO</span>
            <span class="chip-val pink" data-role="timer">${this.duration}s</span>
          </div>
        </div>

        <div class="ag-timer-bar"><div class="ag-alarm-fill" data-role="weight-fill" style="width:0%"></div></div>

        <div class="ag-canvas-wrap ag-canvas-tall" data-role="canvas-wrap"></div>

        <div class="ag-status-line" data-role="status">🗼 ¡Empieza la Torre de Luces! Usa palabras largas y variadas (sin repetir) en #imarixu.</div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-gold" data-role="btn-xl"><span>✨</span> Bloque XL</button>
            <button type="button" class="fn-btn fn-btn-cyan" data-role="btn-stabilize"><span>⚖️</span> Equilibrar</button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elFloors = q('floors');
    this.elMult = q('mult');
    this.elWeight = q('weight');
    this.elWeightFill = q('weight-fill');
    this.elScore = q('score');
    this.elTimer = q('timer');
    this.elStatus = q('status');
    this.elLeaderboard = q('leaderboard');
    this.btnXL = q('btn-xl');
    this.btnStabilize = q('btn-stabilize');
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
    grad.addColorStop(0, '#07061e');
    grad.addColorStop(0.65, '#190b38');
    grad.addColorStop(1, '#0c041c');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);

    // Subtle stars
    g.fillStyle = 'rgba(255, 255, 255, 0.5)';
    for (let i = 0; i < 35; i++) {
      const sx = ((i * 97) % width);
      const sy = ((i * 53) % (height * 0.7));
      g.fillRect(sx, sy, 2, 2);
    }
    this._bgCache = bg;
  }

  _syncChatContext() {
    this.updateChatContext({
      chatHint: 'Palabras largas (7+ letras) = Multiplicador x2-x4 · Colores = brillo extra · ¡Evita repetir!',
      keywords: ['guirnalda', 'estrella', 'nochebuena', 'cian', 'oro', 'rosa'],
      simPhrases: ['guirnalda', 'nochebuena', 'villancico', 'chocolate', 'estrella oro', 'trineo cian', 'campana rosa', 'polvoron']
    });
  }

  _bindEvents() {
    this.scope.on(this.btnXL, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      const words = ['guirnalda', 'estrella', 'nochebuena', 'villancico', 'chocolate', 'chimenea'];
      const pick = words[Math.floor(Math.random() * words.length)] + String(this.blocks.length + 1);
      this._stackWord(pick, 'Streamer', '#ffe600', null, null);
    });

    this.scope.on(this.btnStabilize, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      this.weight = Math.max(0, this.weight - 24);
      this._updateHUD();
    });

    this.scope.onChatEvent((payload) => {
      if (this.phase !== 'playing') return;
      const colorKey = payload.words.find((w) => Object.prototype.hasOwnProperty.call(G12_COLOR_MAP, w));
      const longest = [...payload.words].sort((a, b) => b.length - a.length)[0] || payload.primaryWord;
      this._stackWord(longest, payload.displayName, payload.userColor, colorKey, payload);
    });
  }

  _stackWord(word, user, userColor, colorKey, payload) {
    const prevCount = this.wordCounts.get(word) || 0;
    this.wordCounts.set(word, prevCount + 1);

    const isRepeated = prevCount > 0;
    const isXL = word.length >= 7 && !isRepeated;
    const color = colorKey ? G12_COLOR_MAP[colorKey] : G12_NEON_PALETTE[this.blocks.length % G12_NEON_PALETTE.length];

    let tag = '🧱 BLOQUE';
    let accent = 'cyan';
    let pts = 25;

    if (isRepeated) {
      this.weight = Math.min(100, this.weight + 24);
      this.multiplier = Math.max(1, this.multiplier - 1);
      pts = 10;
      tag = '⚖️ PESADO +24%';
      accent = 'pink';
      this.audio.playTone(320, 'sawtooth', 0.09, 0, 0.22);
    } else if (isXL) {
      this.multiplier = Math.min(4, this.multiplier + 1);
      this.weight = Math.max(0, this.weight - 14);
      pts = 40 * this.multiplier;
      tag = `✨ XL x${this.multiplier} +${pts}`;
      accent = 'gold';
      this.audio.playTone(860, 'triangle', 0.09, 0, 0.3);
    } else {
      this.weight = Math.max(0, this.weight - 6);
      pts = (colorKey ? 35 : 25) * this.multiplier;
      tag = colorKey ? `💡 COLOR +${pts}` : `🧱 +${pts}`;
      accent = 'cyan';
      this.audio.playTone(640 + Math.min(300, this.blocks.length * 14), 'triangle', 0.07, 0, 0.25);
    }

    const blockW = isXL ? 185 : (isRepeated ? 115 : Math.min(168, 96 + word.length * 9));
    this.blocks.push({
      word: word.toUpperCase().slice(0, 12),
      author: user,
      color,
      w: blockW,
      h: 26,
      isHeavy: isRepeated,
      isXL,
      dropAnim: 1.0
    });

    this._award(user, userColor, pts);
    if (payload) {
      this.markChatHit(payload, { matchedWords: [word], tag, accent });
    }
    this._addPopup(tag, color);

    // Check weight collapse!
    if (this.weight >= 100 && this.blocks.length >= 2) {
      this.blocks.splice(-2, 2);
      this.weight = 35;
      this.multiplier = 1;
      this.audio.playWrong();
      this._addPopup('💥 ¡SOBREPESO! -2 PISOS', '#ff1e42');
      if (this.elStatus) {
        this.elStatus.textContent = '💥 ¡Demasiadas palabras repetidas! Cayeron 2 pisos. ¡Usad palabras nuevas y largas!';
      }
    } else if (this.elStatus) {
      this.elStatus.textContent = `🗼 Piso ${this.blocks.length}/${this.targetFloors}: "${word.toUpperCase()}" por ${user} (${tag})`;
    }

    this._updateHUD();
    this._renderLeaderboard();

    if (this.blocks.length >= this.targetFloors) {
      this._finishTower(true);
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

  _addPopup(text, color) {
    if (this.popups.length > 10) this.popups.shift();
    this.popups.push({ text, color, life: 1.1, maxLife: 1.1 });
  }

  _updateHUD() {
    if (this.elFloors) this.elFloors.textContent = `${this.blocks.length} / ${this.targetFloors}`;
    if (this.elMult) this.elMult.textContent = `x${this.multiplier}`;
    if (this.elWeight) this.elWeight.textContent = `${Math.round(this.weight)}%`;
    if (this.elScore) this.elScore.textContent = String(this.score);
    if (this.elWeightFill) {
      this.elWeightFill.style.width = `${this.weight}%`;
      this.elWeightFill.classList.toggle('is-danger', this.weight >= 65);
    }
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score).slice(0, 4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">🗼 Arquitectos: escribe palabras largas para multiplicar...</span>';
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

  _finishTower(won) {
    this.phase = won ? 'won' : 'lost';
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score)[0];
    const mvp = top ? top.name : 'Arquitectos de #imarixu';
    if (won) {
      if (this.elStatus) this.elStatus.textContent = `🌟 ¡TORRE DE ${this.targetFloors} PISOS CORONADA! Puntos: ${this.score} · MVP: ${mvp}`;
      this.triggerVictory({ winner: mvp, score: this.score, avgSpeed: '0.8' });
    } else {
      this.audio.playWrong();
      if (this.elStatus) this.elStatus.textContent = `⏰ Tiempo agotado en ${this.blocks.length}/${this.targetFloors} pisos. Pulsa Reiniciar.`;
    }
  }

  _tickAndRender(dt) {
    this.animTime += dt;
    if (this.phase === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (this.elTimer) this.elTimer.textContent = `${Math.ceil(this.timeLeft)}s`;
      if (this.timeLeft <= 0) this._finishTower(false);
    }

    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    const floorH = 28;
    const towerHeight = this.blocks.length * floorH;
    const targetCam = Math.max(0, towerHeight - (height - 120));
    this.cameraY += (targetCam - this.cameraY) * Math.min(1, dt * 6);

    const baseY = height - 28 + this.cameraY;
    const cx = width * 0.5;
    const swayAmp = (this.weight / 100) * 18 + Math.min(8, this.blocks.length * 0.4);
    this.swayAngle = Math.sin(this.animTime * (1.8 + this.weight * 0.02)) * swayAmp;

    // Ground neon pedestal
    ctx.fillStyle = '#25154a';
    ctx.fillRect(cx - 120, baseY, 240, 18);
    ctx.fillStyle = '#00f0ff';
    ctx.fillRect(cx - 120, baseY, 240, 3);

    // Draw stacked light blocks
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i];
      if (b.dropAnim > 0) b.dropAnim = Math.max(0, b.dropAnim - dt * 5);
      const ratio = (i + 1) / Math.max(1, this.blocks.length);
      const bx = cx + this.swayAngle * ratio * ratio;
      const by = baseY - (i + 1) * floorH - b.dropAnim * 48;

      if (by > height + 40 || by < -40) continue;

      ctx.fillStyle = b.isHeavy ? 'rgba(255, 30, 66, 0.32)' : 'rgba(18, 9, 36, 0.92)';
      ctx.strokeStyle = b.color;
      ctx.lineWidth = b.isXL ? 3 : 2;
      ctx.beginPath();
      ctx.roundRect(bx - b.w * 0.5, by, b.w, b.h, 7);
      ctx.fill();
      ctx.stroke();

      // Side fairy light bulbs on each block
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.arc(bx - b.w * 0.5 + 9, by + b.h * 0.5, 4, 0, Math.PI * 2);
      ctx.arc(bx + b.w * 0.5 - 9, by + b.h * 0.5, 4, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = '700 12px "Rajdhani", sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(b.word, bx, by + b.h * 0.5 + 1);
    }

    // Star crown at target height line
    const targetY = baseY - this.targetFloors * floorH;
    if (targetY > 10 && targetY < height - 10) {
      ctx.strokeStyle = 'rgba(255, 230, 0, 0.55)';
      ctx.setLineDash([8, 6]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(40, targetY);
      ctx.lineTo(width - 40, targetY);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = '700 12px "Rajdhani", sans-serif';
      ctx.fillStyle = '#ffe600';
      ctx.fillText(`⭐ META: ${this.targetFloors} PISOS`, cx, targetY - 12);
    }

    // Popups
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.popups.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = p.life / p.maxLife;
      ctx.font = '700 16px "Luckiest Guy", sans-serif';
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, cx, 42 + (1 - p.life / p.maxLife) * -18);
    }
    ctx.globalAlpha = 1;
  }

  reset() {
    this._resetState();
    this._updateHUD();
    this._renderLeaderboard();
    if (this.elStatus) {
      this.elStatus.textContent = '🗼 ¡Torre reiniciada! Escribe palabras largas y variadas en #imarixu.';
    }
  }
}

gameRegistry.register('game-12', Game12TorreLuces, {
  title: 'Torre de Luces',
  subtitle: 'Neón',
  icon: '🗼',
  category: 'Arcade Canvas',
  accent: 'gold',
  implemented: true,
  chatMode: 'Palabras apilan bloques luminosos; largas multiplican y repetidas suman peso',
  description: 'Apila bloques de luces navideñas hasta el cielo: palabras largas dan multiplicador y las repetidas añaden peso.',
  chatHint: 'Palabras largas (7+ letras) = Multiplicador x2-x4 · Colores = brillo extra · ¡Evita repetir!',
  keywords: ['guirnalda', 'estrella', 'nochebuena', 'cian', 'oro', 'rosa'],
  instructions: [
    '<strong>Apila 18 Pisos:</strong> Cada palabra normal escrita en <strong>#imarixu</strong> añade un bloque iluminado a la torre.',
    '<strong>Largas vs Repetidas:</strong> Palabras largas (7+ letras) suben el <strong>Multiplicador</strong> y equilibran; palabras repetidas aumentan el peso y pueden derrumbar pisos.',
    '<strong>Colores Neón:</strong> Mencionar <em>rojo, cian, oro, rosa, verde, azul</em> da brillo y puntos extra.'
  ]
});
