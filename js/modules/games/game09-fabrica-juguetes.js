/**
 * Minijuego 09: Fábrica de Juguetes Caótica (Conveyor Assembly · 60 FPS)
 * ---------------------------------------------------------------------------
 * - Cinta transportadora navideña en Canvas contrarreloj.
 * - Cada pedido exige asignar 3 elementos con palabras normales de #imarixu
 *   (sin comandos ! ni /):
 *   1. PIEZA (oso, robot, tren, cohete, dron, guitarra)
 *   2. COLOR (rojo, cian, oro, rosa, verde, azul)
 *   3. ACABADO (lazo, luz, brillo, turbo, sello, caja)
 * - Cuando el chat escribe cada palabra correcta, el brazo robótico ensambla
 *   la pieza sobre el paquete en movimiento (+30 pts; pedido completo +120 pts +3s).
 */

import { BaseMinigame } from '../game-engine.js';
import { gameRegistry } from '../game-registry.js';
import { perfManager } from '../performance.js';

const G09_PIECES = [
  { key: 'oso', label: 'OSO', icon: '🧸' },
  { key: 'robot', label: 'ROBOT', icon: '🤖' },
  { key: 'tren', label: 'TREN', icon: '🚂' },
  { key: 'cohete', label: 'COHETE', icon: '🚀' },
  { key: 'dron', label: 'DRON', icon: '🛸' },
  { key: 'guitarra', label: 'GUITARRA', icon: '🎸' }
];

const G09_COLORS = [
  { key: 'rojo', label: 'ROJO', hex: '#ff1e42' },
  { key: 'cian', label: 'CIAN', hex: '#00f0ff' },
  { key: 'oro', label: 'ORO', hex: '#ffe600' },
  { key: 'rosa', label: 'ROSA', hex: '#ff007f' },
  { key: 'verde', label: 'VERDE', hex: '#00e676' },
  { key: 'azul', label: 'AZUL', hex: '#3b82f6' }
];

const G09_FINISHES = [
  { key: 'lazo', label: 'LAZO', icon: '🎀' },
  { key: 'luz', label: 'LUZ', icon: '💡' },
  { key: 'brillo', label: 'BRILLO', icon: '✨' },
  { key: 'turbo', label: 'TURBO', icon: '⚡' },
  { key: 'sello', label: 'SELLO', icon: '🏷️' },
  { key: 'caja', label: 'CAJA', icon: '📦' }
];

export class Game09FabricaJuguetes extends BaseMinigame {
  mount() {
    super.mount();
    this.duration = 75;
    this.targetOrders = 8;
    this._resetState();
    this._buildUI();
    this._setupCanvas();
    this._bindEvents();
    this._spawnNextOrder();
    this.startLoop((dt) => this._tickAndRender(dt));
  }

  _resetState() {
    this.phase = 'playing'; // playing | won | lost
    this.timeLeft = this.duration;
    this.delivered = 0;
    this.missed = 0;
    this.score = 0;
    this.beltOffset = 0;
    this.order = null;
    this.crateX = 0.08; // 0..1 across belt
    this.crateSpeed = 0.055; // fraction/sec
    this.laserFlash = 0;
    this.laserColor = '#00f0ff';
    this.popups = [];
    this.playerScores = new Map();
    this.animTime = 0;
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">🏭 REGLAS</span>
          <span>Ensambla <strong>${this.targetOrders} juguetes</strong> antes de que caigan de la cinta: el chat de <strong>#imarixu</strong> escribe la <strong>PIEZA</strong>, el <strong>COLOR</strong> y el <strong>ACABADO</strong> pedidos (+30 cada paso, +120 y +3s al completar).</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">ENTREGADOS</span>
            <span class="chip-val green" data-role="delivered">0 / ${this.targetOrders}</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">PUNTOS</span>
            <span class="chip-val gold" data-role="score">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">FALLIDOS</span>
            <span class="chip-val pink" data-role="missed">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">TIEMPO</span>
            <span class="chip-val cyan" data-role="timer">${this.duration}s</span>
          </div>
        </div>

        <div class="ag-timer-bar"><div class="ag-timer-fill" data-role="timer-fill"></div></div>

        <div class="ag-song-board ag-compact-board">
          <div class="ag-board-meta">
            <span class="ag-pill-pink">📋 PEDIDO EN CINTA</span>
            <div class="ag-order-steps" data-role="order-steps"></div>
          </div>
        </div>

        <div class="ag-canvas-wrap ag-canvas-tall" data-role="canvas-wrap"></div>

        <div class="ag-status-line" data-role="status">🏭 ¡Cinta en marcha! Escribe las 3 palabras del pedido en #imarixu.</div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-cyan" data-role="btn-assist"><span>🦾</span> Ensamblar Paso</button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elDelivered = q('delivered');
    this.elScore = q('score');
    this.elMissed = q('missed');
    this.elTimer = q('timer');
    this.elTimerFill = q('timer-fill');
    this.elOrderSteps = q('order-steps');
    this.elStatus = q('status');
    this.elLeaderboard = q('leaderboard');
    this.btnAssist = q('btn-assist');
  }

  _setupCanvas() {
    const wrap = this.container.querySelector('[data-role="canvas-wrap"]');
    this._bgCache = null;
    this.canvasCtrl = this.createResponsiveCanvas(wrap, {
      minHeight: 280,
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
    grad.addColorStop(0, '#130729');
    grad.addColorStop(0.65, '#1f0c3a');
    grad.addColorStop(1, '#0b0417');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);

    // Overhead robotic gantry rail
    g.fillStyle = '#251a40';
    g.fillRect(0, 26, width, 16);
    g.fillStyle = '#00f0ff';
    g.fillRect(0, 42, width, 3);

    // Conveyor belt bed
    const beltY = height * 0.72;
    g.fillStyle = '#18132c';
    g.fillRect(0, beltY, width, 34);
    g.fillStyle = '#ff007f';
    g.fillRect(0, beltY, width, 3);
    g.fillStyle = '#ffe600';
    g.fillRect(0, beltY + 32, width, 3);

    // Delivery chute on right
    g.fillStyle = 'rgba(0, 230, 118, 0.2)';
    g.fillRect(width - 54, beltY - 88, 54, 88);
    g.strokeStyle = '#00e676';
    g.lineWidth = 2;
    g.strokeRect(width - 54, beltY - 88, 54, 88);

    this._bgCache = bg;
  }

  _bindEvents() {
    this.scope.on(this.btnAssist, 'click', () => {
      if (this.phase !== 'playing' || !this.order) return;
      this.audio.playClick();
      if (!this.order.hasPiece) this._applyStep('piece', 'Streamer', '#00f0ff', null);
      else if (!this.order.hasColor) this._applyStep('color', 'Streamer', '#ffe600', null);
      else if (!this.order.hasFinish) this._applyStep('finish', 'Streamer', '#ff007f', null);
    });

    this.scope.onChatEvent((payload) => {
      if (this.phase !== 'playing' || !this.order) return;
      let matchedAny = false;

      if (!this.order.hasPiece && payload.words.includes(this.order.piece.key)) {
        this._applyStep('piece', payload.displayName, payload.userColor, payload);
        matchedAny = true;
      }
      if (this.order && !this.order.hasColor && payload.words.includes(this.order.color.key)) {
        this._applyStep('color', payload.displayName, payload.userColor, payload);
        matchedAny = true;
      }
      if (this.order && !this.order.hasFinish && payload.words.includes(this.order.finish.key)) {
        this._applyStep('finish', payload.displayName, payload.userColor, payload);
        matchedAny = true;
      }

      if (!matchedAny) {
        // Check if viewer wrote another toy/color word -> fun chaotic sticker +5
        const isFactoryWord = payload.words.some((w) =>
          G09_PIECES.some((p) => p.key === w) ||
          G09_COLORS.some((c) => c.key === w) ||
          G09_FINISHES.some((f) => f.key === w)
        );
        if (isFactoryWord) {
          this._award(payload.displayName, payload.userColor, 5);
          this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: '🎨 CAOS +5', accent: 'pink' });
          this._addPopup(`🎨 ${payload.primaryWord.toUpperCase()}?`, '#ff66b2');
          this._renderLeaderboard();
        }
      }
    });
  }

  _spawnNextOrder() {
    const piece = G09_PIECES[Math.floor(Math.random() * G09_PIECES.length)];
    const color = G09_COLORS[Math.floor(Math.random() * G09_COLORS.length)];
    const finish = G09_FINISHES[Math.floor(Math.random() * G09_FINISHES.length)];

    this.order = {
      piece,
      color,
      finish,
      hasPiece: false,
      hasColor: false,
      hasFinish: false
    };
    this.crateX = 0.08;
    this.crateSpeed = Math.min(0.095, 0.052 + this.delivered * 0.005);

    this.updateChatContext({
      chatHint: `Ensambla este pedido escribiendo: ${piece.key}, ${color.key} y ${finish.key}.`,
      keywords: [piece.key, color.key, finish.key],
      simPhrases: [piece.key, color.key, finish.key, `${piece.key} ${color.key}`, `${color.key} ${finish.key}`]
    });

    this._renderOrderSteps();
    this._updateHUD();
  }

  _applyStep(step, user, userColor, payload) {
    if (!this.order) return;
    let label = '';
    let col = '#00f0ff';

    if (step === 'piece') {
      this.order.hasPiece = true;
      label = `${this.order.piece.icon} ${this.order.piece.label}`;
      col = '#00f0ff';
    } else if (step === 'color') {
      this.order.hasColor = true;
      label = `🎨 ${this.order.color.label}`;
      col = this.order.color.hex;
    } else if (step === 'finish') {
      this.order.hasFinish = true;
      label = `${this.order.finish.icon} ${this.order.finish.label}`;
      col = '#ffe600';
    }

    this.laserFlash = 0.35;
    this.laserColor = col;
    this._award(user, userColor, 30);
    this.audio.playTone(740, 'triangle', 0.08, 0, 0.28);
    this._addPopup(label, col);
    if (payload) {
      this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: `${label} +30`, accent: 'cyan' });
    }

    this._renderOrderSteps();
    this._renderLeaderboard();

    if (this.order.hasPiece && this.order.hasColor && this.order.hasFinish) {
      this.delivered++;
      this.timeLeft = Math.min(this.duration, this.timeLeft + 3);
      this._award(user, userColor, 120);
      this.audio.playCorrect();
      this.confetti.blast(40);
      this._addPopup('📦 ¡ENTREGADO +120!', '#00e676');
      if (this.elStatus) {
        this.elStatus.textContent = `🎉 ¡Pedido #${this.delivered} completado por ${user} (+120 pts · +3s)!`;
      }
      if (this.delivered >= this.targetOrders) {
        this._finishFactory(true);
      } else {
        this._spawnNextOrder();
      }
    }
    this._updateHUD();
  }

  _renderOrderSteps() {
    if (!this.elOrderSteps || !this.order) return;
    const o = this.order;
    this.elOrderSteps.innerHTML = `
      <span class="ag-pill-${o.hasPiece ? 'gold' : 'cyan'}">${o.hasPiece ? '✅' : '1️⃣'} ${o.piece.icon} ${o.piece.label}</span>
      <span class="ag-pill-${o.hasColor ? 'gold' : 'cyan'}">${o.hasColor ? '✅' : '2️⃣'} 🎨 ${o.color.label}</span>
      <span class="ag-pill-${o.hasFinish ? 'gold' : 'cyan'}">${o.hasFinish ? '✅' : '3️⃣'} ${o.finish.icon} ${o.finish.label}</span>
    `;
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
    if (this.popups.length > (perfManager.isFluid() ? 8 : 16)) this.popups.shift();
    this.popups.push({ text, color, x: this.crateX, life: 1.2, maxLife: 1.2 });
  }

  _updateHUD() {
    if (this.elDelivered) this.elDelivered.textContent = `${this.delivered} / ${this.targetOrders}`;
    if (this.elScore) this.elScore.textContent = String(this.score);
    if (this.elMissed) this.elMissed.textContent = String(this.missed);
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score).slice(0, 4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">🧝 Elfos maestros: escribe pieza, color y acabado...</span>';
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

  _finishFactory(won) {
    this.phase = won ? 'won' : 'lost';
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score)[0];
    const mvp = top ? top.name : 'Elfos de #imarixu';
    if (won) {
      if (this.elStatus) this.elStatus.textContent = `🏭 ¡PRODUCCIÓN COMPLETADA! ${this.delivered} juguetes listos · Elfo MVP: ${mvp}`;
      this.triggerVictory({ winner: mvp, score: this.score, avgSpeed: '0.8' });
    } else {
      this.audio.playWrong();
      if (this.elStatus) this.elStatus.textContent = `⏰ Turno finalizado: ${this.delivered}/${this.targetOrders} entregados. Pulsa Reiniciar.`;
    }
  }

  _tickAndRender(dt) {
    this.animTime += dt;
    if (this.laserFlash > 0) this.laserFlash = Math.max(0, this.laserFlash - dt);

    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    const beltY = height * 0.72;

    if (this.phase === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (this.elTimer) this.elTimer.textContent = `${Math.ceil(this.timeLeft)}s`;
      if (this.elTimerFill) {
        const pct = (this.timeLeft / this.duration) * 100;
        this.elTimerFill.style.width = `${pct}%`;
        this.elTimerFill.classList.toggle('is-urgent', pct < 25);
      }

      this.beltOffset = (this.beltOffset + dt * 95) % 36;
      this.crateX += this.crateSpeed * dt;

      if (this.crateX >= 0.89) {
        // Missed incomplete crate!
        this.missed++;
        this.audio.playWrong();
        this._addPopup('❌ INCOMPLETO!', '#ff1e42');
        if (this.elStatus) this.elStatus.textContent = '⚠️ ¡Un juguete cayó sin terminar! Nuevo pedido en la cinta.';
        this._spawnNextOrder();
      }

      if (this.timeLeft <= 0) {
        this._finishFactory(false);
      }
    }

    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    // Moving conveyor rollers
    ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
    for (let x = this.beltOffset - 36; x < width; x += 36) {
      ctx.fillRect(x, beltY + 12, 16, 8);
    }

    // Draw moving toy crate & robotic assembler arm above it
    const cx = this.crateX * width;
    const crateW = 104;
    const crateH = 82;
    const cy = beltY - crateH * 0.5;

    // Overhead arm sliding to follow crate
    ctx.strokeStyle = '#9aa8cc';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(cx, 44);
    ctx.lineTo(cx, cy - crateH * 0.5 - 24);
    ctx.stroke();

    ctx.fillStyle = '#00f0ff';
    ctx.fillRect(cx - 14, cy - crateH * 0.5 - 30, 28, 12);

    // Assembly laser beam when chat assigns a part
    if (this.laserFlash > 0) {
      ctx.globalAlpha = this.laserFlash / 0.35;
      ctx.strokeStyle = this.laserColor;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(cx, cy - crateH * 0.5 - 18);
      ctx.lineTo(cx, cy);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Toy Crate body
    const o = this.order;
    const fillCol = o && o.hasColor ? o.color.hex : '#261a44';
    ctx.fillStyle = fillCol;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(cx - crateW * 0.5, cy - crateH * 0.5, crateW, crateH, 12);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (o) {
      ctx.font = '32px sans-serif';
      ctx.fillText(o.hasPiece ? o.piece.icon : '❓', cx, cy - 4);
      if (o.hasFinish) {
        ctx.font = '22px sans-serif';
        ctx.fillText(o.finish.icon, cx + 34, cy - 28);
      }
      const doneCount = (o.hasPiece ? 1 : 0) + (o.hasColor ? 1 : 0) + (o.hasFinish ? 1 : 0);
      ctx.font = '700 11px "Rajdhani", sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(`${doneCount}/3 LISTO`, cx, cy + 28);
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
      ctx.fillText(p.text, p.x * width, cy - 60 - (1 - p.life / p.maxLife) * 32);
    }
    ctx.globalAlpha = 1;
  }

  reset() {
    this._resetState();
    this._spawnNextOrder();
    this._renderLeaderboard();
    if (this.elStatus) {
      this.elStatus.textContent = '🏭 ¡Nueva jornada en la fábrica! Escribe pieza, color y acabado en #imarixu.';
    }
  }
}

gameRegistry.register('game-09', Game09FabricaJuguetes, {
  title: 'Fábrica de Juguetes',
  subtitle: 'Caótica',
  icon: '🏭',
  category: 'Estrategia',
  accent: 'gold',
  implemented: true,
  chatMode: 'Palabras de pieza, color y acabado ensamblan juguetes en la cinta',
  description: 'Cinta de producción contrarreloj donde el chat asigna piezas, colores y acabados para completar pedidos.',
  chatHint: 'Escribe la PIEZA, COLOR y ACABADO del pedido activo para ensamblar el juguete.',
  keywords: ['oso', 'robot', 'rojo', 'cian', 'lazo', 'brillo'],
  instructions: [
    '<strong>Lee el Pedido en Cinta:</strong> Cada caja pide 3 palabras exactas: una <strong>Pieza</strong>, un <strong>Color</strong> y un <strong>Acabado</strong>.',
    '<strong>Ensamblaje por Chat (#imarixu):</strong> Cada palabra correcta dispara el brazo láser (+30 pts); completar las 3 entrega el juguete (+120 pts y +3s).',
    '<strong>Meta:</strong> Entrega <strong>8 juguetes</strong> antes de que acabe el turno.'
  ]
});
