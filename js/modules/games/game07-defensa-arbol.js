/**
 * Minijuego 07: Defensa del Árbol Neón (Chat Tower Defense · 60 FPS)
 * ---------------------------------------------------------------------------
 * - Un árbol de Navidad neón en el centro de Leonida resiste oleadas de
 *   meteoritos de carbón y drones del Grinch durante 65 segundos.
 * - Cada palabra nueva del chat de #imarixu (sin comandos ! ni /):
 *   * Palabra normal -> dispara un orbe teledirigido con esa palabra (+20 pts;
 *     si es palabra única no repetida aún, hace daño crítico x1.5!).
 *   * escudo / barrera / muro / luz / curar -> crea/recarga el escudo circular
 *     del árbol y restaura vida (+25 pts).
 *   * rayo / hielo / fuego / laser / ventisca -> descarga eléctrica/helada
 *     en área contra varias amenazas (+35 pts).
 */

import { BaseMinigame } from '../game-engine.js';
import { gameRegistry } from '../game-registry.js';
import { perfManager } from '../performance.js';

const G07_SHIELD_WORDS = new Set([
  'escudo', 'barrera', 'muro', 'proteger', 'curar', 'reparar', 'estrella', 'luz', 'vida', 'defensa'
]);

const G07_SUPER_WORDS = new Set([
  'rayo', 'hielo', 'fuego', 'laser', 'ventisca', 'bomba', 'tormenta', 'disparo', 'ataque', 'destruir'
]);

export class Game07DefensaArbol extends BaseMinigame {
  mount() {
    super.mount();
    this.duration = 65;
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
    this.treeHp = 100;
    this.shield = 40; // 0..100
    this.wave = 1;
    this.kills = 0;
    this.score = 0;
    this.usedWords = new Set();
    this.enemies = [];
    this.projectiles = [];
    this.rings = [];
    this.playerScores = new Map();
    this.spawnTimer = 0.8;
    this.animTime = 0;
    this.hitFlash = 0;
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">🎄 REGLAS</span>
          <span>Defiende el Árbol Neón durante <strong>${this.duration}s</strong>: <strong>cualquier palabra nueva</strong> en <strong>#imarixu</strong> dispara un orbe teledirigido, <em>escudo/curar</em> levanta barreras y <em>rayo/hielo/fuego</em> lanza descargas en área.</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">VIDA ÁRBOL</span>
            <span class="chip-val green" data-role="hp">100%</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">ESCUDO NEÓN</span>
            <span class="chip-val cyan" data-role="shield">40%</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">OLEADA / BAJAS</span>
            <span class="chip-val pink" data-role="kills">O1 · 0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">PUNTOS</span>
            <span class="chip-val gold" data-role="score">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">SOBREVIVIR</span>
            <span class="chip-val cyan" data-role="timer">${this.duration}s</span>
          </div>
        </div>

        <div class="ag-timer-bar"><div class="ag-timer-fill" data-role="timer-fill"></div></div>

        <div class="ag-canvas-wrap ag-canvas-tall" data-role="canvas-wrap"></div>

        <div class="ag-status-line" data-role="status">🎄 ¡Oleada 1 en camino! Escribe cualquier palabra en #imarixu para disparar o "escudo", "rayo", "hielo".</div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-pink" data-role="btn-fire"><span>⚡</span> Rayo Neón</button>
            <button type="button" class="fn-btn fn-btn-cyan" data-role="btn-shield"><span>🛡️</span> Cargar Escudo</button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elHp = q('hp');
    this.elShield = q('shield');
    this.elKills = q('kills');
    this.elScore = q('score');
    this.elTimer = q('timer');
    this.elTimerFill = q('timer-fill');
    this.elStatus = q('status');
    this.elLeaderboard = q('leaderboard');
    this.btnFire = q('btn-fire');
    this.btnShield = q('btn-shield');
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

    const grad = g.createRadialGradient(width * 0.5, height * 0.5, 20, width * 0.5, height * 0.5, Math.max(width, height) * 0.65);
    grad.addColorStop(0, '#1e0b3a');
    grad.addColorStop(0.55, '#110626');
    grad.addColorStop(1, '#070211');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);

    // Subtle radar defense rings
    g.strokeStyle = 'rgba(0, 240, 255, 0.1)';
    g.lineWidth = 1;
    for (let r = 80; r <= 240; r += 80) {
      g.beginPath();
      g.arc(width * 0.5, height * 0.5, r, 0, Math.PI * 2);
      g.stroke();
    }
    this._bgCache = bg;
  }

  _syncChatContext() {
    this.updateChatContext({
      chatHint: 'Cualquier palabra dispara · Defensas: escudo, curar, luz · Especiales: rayo, hielo, fuego.',
      keywords: ['escudo', 'rayo', 'hielo', 'fuego', 'curar', 'navidad'],
      simPhrases: ['escudo', 'rayo', 'hielo', 'fuego', 'estrella', 'nieve', 'turron', 'regalo', 'curar', 'laser']
    });
  }

  _bindEvents() {
    this.scope.on(this.btnFire, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      this._triggerAreaBlast('Streamer', '#ff007f', 'RAYO', null);
    });

    this.scope.on(this.btnShield, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      this._triggerShieldBoost('Streamer', '#00f0ff', 'ESCUDO', null);
    });

    this.scope.onChatEvent((payload) => {
      if (this.phase !== 'playing') return;
      const shieldW = payload.words.find((w) => G07_SHIELD_WORDS.has(w));
      const superW = payload.words.find((w) => G07_SUPER_WORDS.has(w));

      if (shieldW) {
        this._triggerShieldBoost(payload.displayName, payload.userColor, shieldW.toUpperCase(), payload);
      } else if (superW) {
        this._triggerAreaBlast(payload.displayName, payload.userColor, superW.toUpperCase(), payload);
      } else {
        this._fireWordProjectile(payload);
      }
    });
  }

  _triggerShieldBoost(user, color, word, payload) {
    this.shield = Math.min(100, this.shield + 26);
    this.treeHp = Math.min(100, this.treeHp + 6);
    this.rings.push({ r: 46, maxR: 135, color: '#00f0ff', life: 0.55, maxLife: 0.55 });
    this._award(user, color, 25);
    this.audio.playTone(620, 'sine', 0.09, 0, 0.28);
    if (payload) {
      this.markChatHit(payload, { matchedWords: [word.toLowerCase()], tag: '🛡️ ESCUDO +26%', accent: 'cyan' });
    }
    this._updateHUD();
    this._renderLeaderboard();
  }

  _triggerAreaBlast(user, color, word, payload) {
    this.rings.push({ r: 30, maxR: 250, color: '#ff007f', life: 0.5, maxLife: 0.5 });
    let hitCount = 0;
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      e.hp -= 2;
      e.slowTimer = 2.5;
      if (e.hp <= 0) {
        this.enemies.splice(i, 1);
        this.kills++;
        hitCount++;
      }
    }
    const pts = 35 + hitCount * 15;
    this._award(user, color, pts);
    this.audio.playTone(880, 'triangle', 0.1, 0, 0.32);
    if (payload) {
      this.markChatHit(payload, { matchedWords: [word.toLowerCase()], tag: `⚡ NOVA +${pts}`, accent: 'pink' });
    }
    if (this.elStatus && hitCount > 0) {
      this.elStatus.textContent = `⚡ ¡${user} lanzó ${word} y eliminó ${hitCount} amenazas (+${pts} pts)!`;
    }
    this._updateHUD();
    this._renderLeaderboard();
  }

  _fireWordProjectile(payload) {
    const word = payload.primaryWord;
    const isFresh = !this.usedWords.has(word);
    this.usedWords.add(word);
    if (this.usedWords.size > 400) this.usedWords.clear();

    const { width, height } = this.canvasCtrl.getSize();
    const cx = width * 0.5;
    const cy = height * 0.5;

    // Pick closest enemy
    let target = null;
    let bestD = Infinity;
    for (const e of this.enemies) {
      const d = Math.hypot(e.x - cx, e.y - cy);
      if (d < bestD) {
        bestD = d;
        target = e;
      }
    }

    const angle = target ? Math.atan2(target.y - cy, target.x - cx) : Math.random() * Math.PI * 2;
    const speed = 360;
    this.projectiles.push({
      x: cx,
      y: cy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      damage: isFresh ? 2 : 1,
      word: word.toUpperCase().slice(0, 8),
      color: isFresh ? '#ffe600' : (payload.userColor || '#00f0ff'),
      author: payload.displayName,
      life: 1.6
    });
    if (this.projectiles.length > (perfManager.isFluid() ? 16 : 32)) this.projectiles.shift();

    const pts = isFresh ? 25 : 12;
    this._award(payload.displayName, payload.userColor, pts);
    this.audio.playTone(isFresh ? 780 : 620, 'triangle', 0.06, 0, 0.22);
    this.markChatHit(payload, {
      matchedWords: [word],
      tag: isFresh ? '✨ CRÍTICO +25' : '🎯 DISPARO +12',
      accent: isFresh ? 'gold' : 'cyan'
    });
    this._updateHUD();
    this._renderLeaderboard();
  }

  _spawnEnemy() {
    const { width, height } = this.canvasCtrl.getSize();
    const edge = Math.floor(Math.random() * 4);
    let x = 0;
    let y = 0;
    if (edge === 0) { x = Math.random() * width; y = -20; }
    else if (edge === 1) { x = width + 20; y = Math.random() * height; }
    else if (edge === 2) { x = Math.random() * width; y = height + 20; }
    else { x = -20; y = Math.random() * height; }

    const types = [
      { icon: '🪨', hp: 1, speed: 62 + this.wave * 8, r: 17, color: '#ff5500' },
      { icon: '🛸', hp: 2, speed: 50 + this.wave * 7, r: 20, color: '#ff007f' },
      { icon: '⛄', hp: 3, speed: 38 + this.wave * 5, r: 22, color: '#00f0ff' }
    ];
    const t = types[Math.min(types.length - 1, Math.floor(Math.random() * (this.wave >= 3 ? 3 : 2)))];
    this.enemies.push({ x, y, hp: t.hp, maxHp: t.hp, speed: t.speed, r: t.r, icon: t.icon, color: t.color, slowTimer: 0 });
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
    if (this.elHp) this.elHp.textContent = `${Math.round(this.treeHp)}%`;
    if (this.elShield) this.elShield.textContent = `${Math.round(this.shield)}%`;
    if (this.elKills) this.elKills.textContent = `O${this.wave} · ${this.kills}`;
    if (this.elScore) this.elScore.textContent = String(this.score);
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score).slice(0, 4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">🛡️ Defensores: escribe cualquier palabra para disparar...</span>';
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

  _finishGame(won) {
    this.phase = won ? 'won' : 'lost';
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score)[0];
    const mvp = top ? top.name : 'Guardianes de #imarixu';
    if (won) {
      if (this.elStatus) this.elStatus.textContent = `🎄 ¡ÁRBOL A SALVO! ${this.kills} amenazas destruidas · MVP: ${mvp}`;
      this.triggerVictory({ winner: mvp, score: this.kills, avgSpeed: '0.8' });
    } else {
      this.audio.playWrong();
      if (this.elStatus) this.elStatus.textContent = `💥 ¡El Árbol Neón cayó en la Oleada ${this.wave}! Pulsa Reiniciar para defenderlo de nuevo.`;
    }
  }

  _tickAndRender(dt) {
    this.animTime += dt;
    if (this.hitFlash > 0) this.hitFlash = Math.max(0, this.hitFlash - dt);

    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    const cx = width * 0.5;
    const cy = height * 0.5;

    if (this.phase === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      const elapsed = this.duration - this.timeLeft;
      this.wave = Math.min(5, 1 + Math.floor(elapsed / 13));

      const pct = (this.timeLeft / this.duration) * 100;
      if (this.elTimer) this.elTimer.textContent = `${Math.ceil(this.timeLeft)}s`;
      if (this.elTimerFill) this.elTimerFill.style.width = `${pct}%`;

      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0 && this.enemies.length < (perfManager.isFluid() ? 10 : 16)) {
        this._spawnEnemy();
        this.spawnTimer = Math.max(0.65, 1.85 - this.wave * 0.24);
      }

      // Move projectiles & check hits
      for (let i = this.projectiles.length - 1; i >= 0; i--) {
        const p = this.projectiles[i];
        p.life -= dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (p.life <= 0 || p.x < -30 || p.x > width + 30 || p.y < -30 || p.y > height + 30) {
          this.projectiles.splice(i, 1);
          continue;
        }
        let hit = false;
        for (let j = this.enemies.length - 1; j >= 0; j--) {
          const e = this.enemies[j];
          if (Math.hypot(p.x - e.x, p.y - e.y) < e.r + 12) {
            e.hp -= p.damage;
            hit = true;
            if (e.hp <= 0) {
              this.enemies.splice(j, 1);
              this.kills++;
              this.score += 15;
              this.rings.push({ r: 8, maxR: 38, color: p.color, life: 0.28, maxLife: 0.28, x: e.x, y: e.y });
            }
            break;
          }
        }
        if (hit) this.projectiles.splice(i, 1);
      }

      // Move enemies toward tree
      for (let i = this.enemies.length - 1; i >= 0; i--) {
        const e = this.enemies[i];
        if (e.slowTimer > 0) e.slowTimer = Math.max(0, e.slowTimer - dt);
        const dx = cx - e.x;
        const dy = cy - e.y;
        const dist = Math.max(1, Math.hypot(dx, dy));
        const spd = e.speed * (e.slowTimer > 0 ? 0.45 : 1);
        e.x += (dx / dist) * spd * dt;
        e.y += (dy / dist) * spd * dt;

        const impactRadius = this.shield > 0 ? 56 : 38;
        if (dist < impactRadius) {
          this.enemies.splice(i, 1);
          if (this.shield > 0) {
            this.shield = Math.max(0, this.shield - 18);
            this.audio.playTone(420, 'sine', 0.08, 0, 0.25);
          } else {
            this.treeHp = Math.max(0, this.treeHp - 16);
            this.hitFlash = 0.25;
            this.audio.playWrong();
          }
          if (this.treeHp <= 0) {
            this._finishGame(false);
            break;
          }
        }
      }

      if (this.timeLeft <= 0 && this.phase === 'playing') {
        this._finishGame(true);
      }
      this._updateHUD();
    }

    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    if (this.hitFlash > 0) {
      ctx.fillStyle = `rgba(255, 30, 66, ${this.hitFlash})`;
      ctx.fillRect(0, 0, width, height);
    }

    // Energy rings / blasts
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      if (r.life <= 0) {
        this.rings.splice(i, 1);
        continue;
      }
      const prog = 1 - r.life / r.maxLife;
      const curR = r.r + (r.maxR - r.r) * prog;
      ctx.globalAlpha = r.life / r.maxLife;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(r.x ?? cx, r.y ?? cy, curR, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Rotating Neon Shield around Tree
    if (this.shield > 0) {
      const shieldFrac = this.shield / 100;
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(cx, cy, 56, this.animTime * 1.4, this.animTime * 1.4 + Math.PI * 2 * shieldFrac);
      ctx.stroke();
    }

    // Center Neon Christmas Tree
    ctx.fillStyle = 'rgba(0, 230, 118, 0.16)';
    ctx.beginPath();
    ctx.arc(cx, cy, 42, 0, Math.PI * 2);
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '50px sans-serif';
    ctx.fillText('🎄', cx, cy + 2);

    // Enemies
    for (const e of this.enemies) {
      ctx.fillStyle = 'rgba(18, 6, 30, 0.85)';
      ctx.strokeStyle = e.slowTimer > 0 ? '#00f0ff' : e.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = '20px sans-serif';
      ctx.fillText(e.icon, e.x, e.y + 1);
    }

    // Word Projectiles
    for (const p of this.projectiles) {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = '700 10px "Rajdhani", sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(p.word, p.x, p.y - 12);
    }
  }

  reset() {
    this._resetState();
    this._updateHUD();
    this._renderLeaderboard();
    if (this.elStatus) {
      this.elStatus.textContent = '🎄 ¡Nueva defensa! Escribe cualquier palabra para disparar o "escudo", "rayo", "hielo".';
    }
  }
}

gameRegistry.register('game-07', Game07DefensaArbol, {
  title: 'Defensa del Árbol',
  subtitle: 'Neón',
  icon: '🎄',
  category: 'Acción Chat',
  accent: 'pink',
  implemented: true,
  chatMode: 'Cada palabra nueva dispara orbes y palabras clave activan escudos o descargas',
  description: 'Protege el Árbol Neón de oleadas navideñas: cada palabra nueva dispara proyectiles o levanta escudos.',
  chatHint: 'Cualquier palabra dispara · Defensas: escudo, curar, luz · Especiales: rayo, hielo, fuego.',
  keywords: ['escudo', 'rayo', 'hielo', 'fuego', 'curar', 'navidad'],
  instructions: [
    '<strong>Cada Palabra Dispara:</strong> Cualquier palabra escrita en <strong>#imarixu</strong> lanza un orbe teledirigido (las palabras nuevas hacen daño crítico).',
    '<strong>Escudos y Descargas:</strong> Escribe <em>escudo, curar, barrera</em> para recargar la cúpula neón, o <em>rayo, hielo, fuego</em> para frenar y golpear en área.',
    '<strong>Meta:</strong> Resiste <strong>65 segundos</strong> (5 oleadas) manteniendo con vida el Árbol Neón.'
  ]
});
