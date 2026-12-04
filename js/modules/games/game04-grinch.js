/**
 * Minijuego 04: El Gran Atraco del Grinch (Vault Heist en Canvas 60 FPS)
 * ---------------------------------------------------------------------------
 * - El chat de #imarixu coordina un atraco navideño con palabras normales
 *   (sin comandos ! ni /):
 *   * Palabras de BOTÍN/ABRIR (abrir, caja, botin, llave, oro, tesoro, regalo):
 *     fuerzan las cajas fuertes navideñas antes de que acabe el tiempo.
 *   * Palabras de SIGILO/ALARMA (sigilo, silencio, distraer, humo, apagar,
 *     cortar, sombra, hackear): reducen la alarma láser y desbloquean cierres.
 *   * Palabras de FUGA (turbo, trineo, fuga): aceleran el golpe con bonus.
 */

import { BaseMinigame } from '../game-engine.js';
import { gameRegistry } from '../game-registry.js';
import { perfManager } from '../performance.js';

const G04_LOOT_WORDS = new Set([
  'abrir', 'caja', 'cajas', 'botin', 'regalo', 'regalos', 'oro', 'llave',
  'forzar', 'tesoro', 'cofre', 'saquear', 'robar', 'boveda', 'diamante'
]);

const G04_STEALTH_WORDS = new Set([
  'sigilo', 'silencio', 'distraer', 'humo', 'apagar', 'cortar',
  'sombra', 'esconder', 'calma', 'hackear', 'desactivar', 'alarma', 'laser'
]);

const G04_ESCAPE_WORDS = new Set([
  'trineo', 'turbo', 'correr', 'escape', 'fuga', 'rapido'
]);

const G04_VAULT_TIERS = [
  { name: 'Caja Festiva', icon: '🎁', color: '#00f0ff', loot: 150 },
  { name: 'Bóveda Neón', icon: '💎', color: '#ff007f', loot: 250 },
  { name: 'Cofre Dorado', icon: '👑', color: '#ffe600', loot: 400 }
];

export class Game04AtracoGrinch extends BaseMinigame {
  mount() {
    super.mount();
    this.duration = 75;
    this.targetSafes = 6;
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
    this.alarm = 12; // 0..100
    this.lockdownTimer = 0;
    this.stealthSmokeTimer = 0;
    this.safesOpened = 0;
    this.totalLoot = 0;
    this.activeSafeIdx = 0;
    this.safes = [0, 1, 2].map((slot) => this._makeSafe(slot));
    this.playerScores = new Map();
    this.fx = [];
    this.grinchX = 0.5;
    this.targetGrinchX = 0.22;
    this.animTime = 0;
  }

  _makeSafe(slot) {
    const tier = G04_VAULT_TIERS[Math.min(G04_VAULT_TIERS.length - 1, Math.floor((this.safesOpened + slot) / 2))];
    return {
      slot,
      name: tier.name,
      icon: tier.icon,
      color: tier.color,
      loot: tier.loot,
      progress: 0, // 0..100
      shake: 0,
      flash: 0
    };
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">🚨 REGLAS</span>
          <span>Abre <strong>${this.targetSafes} cajas</strong> antes de que acabe el tiempo: escribe <strong>abrir / caja / llave / botin</strong> para forzar cajas y <strong>sigilo / humo / distraer / apagar</strong> para frenar las alarmas láser.</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">CAJAS ABIERTAS</span>
            <span class="chip-val green" data-role="safes">0 / ${this.targetSafes}</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">ALARMA LÁSER</span>
            <span class="chip-val pink" data-role="alarm">12%</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">BOTÍN TOTAL</span>
            <span class="chip-val gold" data-role="loot">$0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">TIEMPO</span>
            <span class="chip-val cyan" data-role="timer">${this.duration}s</span>
          </div>
        </div>

        <div class="ag-alarm-meter-wrap">
          <span class="ag-meter-label" data-role="alarm-label">🛡️ SIGILO ACTIVO · LÁSERES CONTROLADOS</span>
          <div class="ag-timer-bar ag-alarm-bar"><div class="ag-alarm-fill" data-role="alarm-fill" style="width: 12%"></div></div>
        </div>

        <div class="ag-canvas-wrap ag-canvas-tall" data-role="canvas-wrap"></div>

        <div class="ag-status-line" data-role="status">🥷 ¡Atraco en marcha! Escribe "abrir", "llave" o "sigilo", "humo" en #imarixu.</div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-gold" data-role="btn-crack"><span>🔓</span> Forzar Caja</button>
            <button type="button" class="fn-btn fn-btn-cyan" data-role="btn-smoke"><span>🌫️</span> Humo Sigilo</button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elSafes = q('safes');
    this.elAlarm = q('alarm');
    this.elAlarmLabel = q('alarm-label');
    this.elAlarmFill = q('alarm-fill');
    this.elLoot = q('loot');
    this.elTimer = q('timer');
    this.elStatus = q('status');
    this.elLeaderboard = q('leaderboard');
    this.btnCrack = q('btn-crack');
    this.btnSmoke = q('btn-smoke');
  }

  _setupCanvas() {
    const wrap = this.container.querySelector('[data-role="canvas-wrap"]');
    this._bgCache = null;
    this.canvasCtrl = this.createResponsiveCanvas(wrap, {
      minHeight: 300,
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
    grad.addColorStop(0, '#0d0720');
    grad.addColorStop(0.65, '#190c30');
    grad.addColorStop(1, '#080412');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);

    // Vault floor metal grid
    const floorY = height * 0.72;
    g.fillStyle = 'rgba(0, 240, 255, 0.06)';
    g.fillRect(0, floorY, width, height - floorY);
    g.strokeStyle = 'rgba(255, 0, 127, 0.28)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(0, floorY);
    g.lineTo(width, floorY);
    g.stroke();

    // Vault wall security stripes
    g.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    g.lineWidth = 1;
    g.beginPath();
    for (let x = 32; x < width; x += 64) {
      g.moveTo(x, 0);
      g.lineTo(x, floorY);
    }
    g.stroke();
    this._bgCache = bg;
  }

  _syncChatContext() {
    this.updateChatContext({
      chatHint: 'Botín: abrir, caja, llave, oro · Sigilo/Alarmas: sigilo, humo, distraer, apagar.',
      keywords: ['abrir', 'llave', 'botin', 'sigilo', 'humo', 'distraer'],
      simPhrases: ['abrir caja', 'sigilo', 'llave oro', 'humo distraer', 'apagar alarma', 'botin regalo', 'turbo trineo']
    });
  }

  _bindEvents() {
    this.scope.on(this.btnCrack, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      this._applyLootAction('Tú (Streamer)', '#ffd700', 'abrir', null);
    });

    this.scope.on(this.btnSmoke, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      this._applyStealthAction('Tú (Streamer)', '#00f0ff', 'humo', null);
    });

    this.scope.onChatEvent((payload) => {
      if (this.phase !== 'playing') return;
      const stealthWord = payload.words.find((w) => G04_STEALTH_WORDS.has(w));
      const lootWord = payload.words.find((w) => G04_LOOT_WORDS.has(w));
      const escapeWord = payload.words.find((w) => G04_ESCAPE_WORDS.has(w));

      if (stealthWord) {
        this._applyStealthAction(payload.displayName, payload.userColor, stealthWord, payload);
      } else if (lootWord) {
        this._applyLootAction(payload.displayName, payload.userColor, lootWord, payload);
      } else if (escapeWord) {
        this._applyEscapeBoost(payload.displayName, payload.userColor, escapeWord, payload);
      }
    });
  }

  _applyStealthAction(user, color, word, payload) {
    this.alarm = Math.max(0, this.alarm - 18);
    this.stealthSmokeTimer = Math.min(6, this.stealthSmokeTimer + 3.2);
    if (this.lockdownTimer > 0) {
      this.lockdownTimer = 0;
      if (this.elStatus) this.elStatus.textContent = `🥷 ¡${user} desactivó el bloqueo con "${word}"! ¡Seguid abriendo cajas!`;
    } else if (this.elStatus) {
      this.elStatus.textContent = `🌫️ ${user} distrajo las alarmas con "${word}" (-18% alerta · Humo activo).`;
    }

    const pts = 25;
    this._awardPoints(user, color, pts);
    this.audio.playTone(520, 'sine', 0.09, 0, 0.28);
    if (payload) {
      this.markChatHit(payload, { matchedWords: [word], tag: '🥷 SIGILO -18%', accent: 'cyan' });
    }
    this._spawnFx(`🌫️ ${word.toUpperCase()}`, '#00f0ff', 0.5);
    this._updateHUD();
    this._renderLeaderboard();
  }

  _applyLootAction(user, color, word, payload) {
    if (this.lockdownTimer > 0) {
      this._spawnFx('🚨 BLOQUEO: USA SIGILO', '#ff1e42', 0.5);
      if (payload) {
        this.markChatHit(payload, { matchedWords: [word], tag: '🚨 ALARMA', accent: 'pink' });
      }
      return;
    }

    const safe = this.safes[this.activeSafeIdx];
    const power = this.stealthSmokeTimer > 0 ? 28 : 22;
    safe.progress = Math.min(100, safe.progress + power);
    safe.shake = 0.25;
    safe.flash = 0.3;
    this.targetGrinchX = 0.22 + this.activeSafeIdx * 0.28;

    // Opening generates alarm noise unless covered by stealth smoke
    if (this.stealthSmokeTimer <= 0) {
      this.alarm = Math.min(100, this.alarm + 6);
    }

    if (safe.progress >= 100) {
      this.safesOpened++;
      const jackpot = safe.loot;
      this.totalLoot += jackpot;
      this._awardPoints(user, color, 120);
      this.audio.playCorrect();
      this.confetti.blast(45);
      if (payload) {
        this.markChatHit(payload, { matchedWords: [word], tag: `💰 +$${jackpot}`, accent: 'gold' });
      }
      this._spawnFx(`💰 ${safe.icon} +$${jackpot}!`, '#ffe600', this.targetGrinchX);
      if (this.elStatus) {
        this.elStatus.textContent = `💎 ¡${user} abrió ${safe.name} (+$${jackpot})! Lleváis ${this.safesOpened}/${this.targetSafes} cajas.`;
      }

      // Replace safe with new vault & move target to next slot
      this.safes[this.activeSafeIdx] = this._makeSafe(this.activeSafeIdx);
      this.activeSafeIdx = (this.activeSafeIdx + 1) % this.safes.length;

      if (this.safesOpened >= this.targetSafes) {
        this._finishHeist(true);
      }
    } else {
      this._awardPoints(user, color, 20);
      this.audio.playTone(760, 'triangle', 0.07, 0, 0.25);
      if (payload) {
        this.markChatHit(payload, { matchedWords: [word], tag: `🔓 ${Math.round(safe.progress)}%`, accent: 'gold' });
      }
      this._spawnFx(`🔓 +${power}%`, safe.color, this.targetGrinchX);
    }

    if (this.alarm >= 100) {
      this._triggerLockdown();
    }

    this._updateHUD();
    this._renderLeaderboard();
  }

  _applyEscapeBoost(user, color, word, payload) {
    if (this.lockdownTimer > 0) return;
    const safe = this.safes[this.activeSafeIdx];
    safe.progress = Math.min(99, safe.progress + 14);
    safe.flash = 0.25;
    this.timeLeft = Math.min(this.duration, this.timeLeft + 1.5);
    this._awardPoints(user, color, 15);
    this.audio.playTone(880, 'triangle', 0.07, 0, 0.22);
    if (payload) {
      this.markChatHit(payload, { matchedWords: [word], tag: '⚡ TURBO +1.5s', accent: 'pink' });
    }
    this._spawnFx(`⚡ ${word.toUpperCase()}`, '#ff007f', 0.22 + this.activeSafeIdx * 0.28);
    this._updateHUD();
    this._renderLeaderboard();
  }

  _triggerLockdown() {
    this.lockdownTimer = 5.5;
    this.alarm = 100;
    this.audio.playWrong();
    if (this.elStatus) {
      this.elStatus.textContent = '🚨 ¡ALARMA DISPARADA! Escribid "sigilo", "humo" o "apagar" en #imarixu para cortar el bloqueo.';
    }
  }

  _finishHeist(won) {
    if (this.phase !== 'playing') return;
    this.phase = won ? 'won' : 'lost';
    const top = this._getTopPlayers(1)[0];
    const mvp = top ? top.name : 'Banda de #imarixu';

    if (won) {
      if (this.elStatus) {
        this.elStatus.textContent = `👑 ¡ATRACO COMPLETADO! ${this.safesOpened} cajas saqueadas ($${this.totalLoot}) · MVP: ${mvp}`;
      }
      this.triggerVictory({ winner: mvp, score: this.safesOpened, avgSpeed: '0.9' });
    } else {
      this.audio.playWrong();
      if (this.elStatus) {
        this.elStatus.textContent = `⏰ ¡Llegó la policía de Leonida! Abristeis ${this.safesOpened}/${this.targetSafes} cajas ($${this.totalLoot}). Pulsa Reiniciar.`;
      }
    }
  }

  _awardPoints(name, color, pts) {
    const key = name.toLowerCase();
    const cur = this.playerScores.get(key) || { name, color: color || '#00f0ff', score: 0 };
    cur.score += pts;
    cur.name = name;
    this.playerScores.set(key, cur);
  }

  _getTopPlayers(limit = 4) {
    return Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score).slice(0, limit);
  }

  _updateHUD() {
    if (this.elSafes) this.elSafes.textContent = `${this.safesOpened} / ${this.targetSafes}`;
    if (this.elAlarm) this.elAlarm.textContent = `${Math.round(this.alarm)}%`;
    if (this.elLoot) this.elLoot.textContent = `$${this.totalLoot}`;
    if (this.elAlarmFill) {
      this.elAlarmFill.style.width = `${Math.min(100, Math.max(0, this.alarm))}%`;
      this.elAlarmFill.classList.toggle('is-danger', this.alarm >= 70);
    }
    if (this.elAlarmLabel) {
      if (this.lockdownTimer > 0) {
        this.elAlarmLabel.textContent = `🚨 BLOQUEO ACTIVO (${this.lockdownTimer.toFixed(1)}s) — ¡ESCRIBE SIGILO / HUMO!`;
      } else if (this.stealthSmokeTimer > 0) {
        this.elAlarmLabel.textContent = `🌫️ CORTINA DE HUMO (${this.stealthSmokeTimer.toFixed(1)}s) — ¡SIN RUIDO DE ALARMA!`;
      } else {
        this.elAlarmLabel.textContent = this.alarm >= 70
          ? '⚠️ ALERTA ALTA — ¡DISTRÁELOS CON SIGILO / APAGAR!'
          : '🛡️ SIGILO CONTROLADO · LÁSERES EN PATRULLA';
      }
    }
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = this._getTopPlayers(4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">🥷 Banda en vivo: escribe abrir, llave o sigilo...</span>';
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

  _spawnFx(text, color, normX) {
    const maxFx = perfManager.isFluid() ? 10 : 24;
    if (this.fx.length >= maxFx) this.fx.shift();
    this.fx.push({
      text,
      color,
      normX,
      yOffset: 0,
      life: 1.5,
      maxLife: 1.5
    });
  }

  _tickAndRender(dt) {
    this.animTime += dt;

    if (this.phase === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (this.elTimer) this.elTimer.textContent = `${Math.ceil(this.timeLeft)}s`;

      if (this.stealthSmokeTimer > 0) {
        this.stealthSmokeTimer = Math.max(0, this.stealthSmokeTimer - dt);
      } else if (this.lockdownTimer <= 0) {
        // Gentle passive laser sweep tension
        this.alarm = Math.min(100, this.alarm + dt * 2.1);
        if (this.alarm >= 100) this._triggerLockdown();
      }

      if (this.lockdownTimer > 0) {
        this.lockdownTimer = Math.max(0, this.lockdownTimer - dt);
        if (this.lockdownTimer === 0) {
          this.alarm = 55;
        }
      }

      if (this.timeLeft <= 0) {
        this._finishHeist(false);
      }

      this._updateHUD();
    }

    this.grinchX += (this.targetGrinchX - this.grinchX) * Math.min(1, dt * 6);

    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    const floorY = height * 0.72;

    // 1. Security Laser Beams (dimmed during Stealth Smoke, red pulsing during Lockdown)
    const laserAlpha = this.stealthSmokeTimer > 0 ? 0.14 : (this.lockdownTimer > 0 ? 0.85 : 0.45);
    const sweepSpeed = 1.2 + (this.alarm / 100) * 2.2;
    ctx.lineWidth = this.lockdownTimer > 0 ? 3.5 : 2;
    for (let i = 0; i < 2; i++) {
      const originX = i === 0 ? 26 : width - 26;
      const targetX = width * (0.5 + Math.sin(this.animTime * sweepSpeed + i * 2.4) * 0.44);
      ctx.strokeStyle = i === 0 ? `rgba(255, 30, 66, ${laserAlpha})` : `rgba(0, 170, 255, ${laserAlpha})`;
      ctx.beginPath();
      ctx.moveTo(originX, 14);
      ctx.lineTo(targetX, floorY + 20);
      ctx.stroke();
    }

    // Stealth smoke haze overlay
    if (this.stealthSmokeTimer > 0) {
      ctx.fillStyle = 'rgba(0, 240, 255, 0.08)';
      ctx.fillRect(0, 0, width, height);
    }

    // 2. Draw 3 Christmas Vault Safes
    for (let i = 0; i < this.safes.length; i++) {
      const s = this.safes[i];
      if (s.shake > 0) s.shake = Math.max(0, s.shake - dt);
      if (s.flash > 0) s.flash = Math.max(0, s.flash - dt);

      const isTarget = i === this.activeSafeIdx;
      const sx = width * (0.22 + i * 0.28) + (s.shake > 0 ? Math.sin(this.animTime * 50) * 4 : 0);
      const sy = floorY - 56;
      const boxW = Math.min(132, width * 0.22);
      const boxH = 92;

      // Safe chassis
      ctx.fillStyle = s.flash > 0 ? 'rgba(255, 230, 0, 0.28)' : 'rgba(18, 9, 36, 0.94)';
      ctx.strokeStyle = isTarget ? s.color : 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = isTarget ? 3.2 : 1.5;
      ctx.beginPath();
      ctx.roundRect(sx - boxW * 0.5, sy - boxH * 0.5, boxW, boxH, 14);
      ctx.fill();
      ctx.stroke();

      // Active target marker
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (isTarget) {
        ctx.font = '700 11px "Rajdhani", sans-serif';
        ctx.fillStyle = '#ffe600';
        ctx.fillText('▼ OBJETIVO ACTIVO ▼', sx, sy - boxH * 0.5 - 12);
      }

      // Safe icon & progress arc
      ctx.font = '32px sans-serif';
      ctx.fillText(s.icon, sx, sy - 6);

      // Lock progress bar inside safe
      const barW = boxW - 24;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
      ctx.fillRect(sx - barW * 0.5, sy + 24, barW, 10);
      ctx.fillStyle = s.color;
      ctx.fillRect(sx - barW * 0.5, sy + 24, barW * (s.progress / 100), 10);

      ctx.font = '700 11px "Rajdhani", sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(`${s.name} · ${Math.round(s.progress)}%`, sx, sy + boxH * 0.5 + 14);
    }

    // 3. Sneaky Grinch Character moving to active safe
    const gx = width * this.grinchX;
    const gy = floorY + 34 + Math.sin(this.animTime * 6) * 3;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '34px sans-serif';
    ctx.fillText(this.stealthSmokeTimer > 0 ? '🥷' : '🧌', gx, gy);

    // 4. Floating chat action FX
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i];
      f.life -= dt;
      if (f.life <= 0) {
        this.fx.splice(i, 1);
        continue;
      }
      f.yOffset += dt * 46;
      ctx.globalAlpha = Math.max(0, f.life / f.maxLife);
      ctx.font = '700 16px "Luckiest Guy", sans-serif';
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, width * f.normX, floorY - 88 - f.yOffset);
    }
    ctx.globalAlpha = 1;
  }

  reset() {
    this._resetState();
    this._updateHUD();
    this._renderLeaderboard();
    if (this.elStatus) {
      this.elStatus.textContent = '🥷 ¡Nuevo atraco! Escribe "abrir", "llave" o "sigilo", "humo" en #imarixu.';
    }
  }
}

gameRegistry.register('game-04', Game04AtracoGrinch, {
  implemented: true,
  description: 'Atraco cooperativo en bóveda Canvas: el chat escribe palabras de botín para abrir cajas y sigilo para frenar alarmas.',
  chatHint: 'Abrir cajas: abrir, caja, llave, oro · Alarmas: sigilo, humo, distraer, apagar.',
  keywords: ['abrir', 'llave', 'botin', 'sigilo', 'humo', 'distraer'],
  instructions: [
    '<strong>Abre 6 Cajas antes del tiempo límite:</strong> Escribe <em>abrir, caja, llave, botin, oro</em> en <strong>#imarixu</strong> para forzar la bóveda activa.',
    '<strong>Controla la Alarma Láser:</strong> Si la alerta sube, escribe <em>sigilo, humo, silencio, distraer, apagar</em> para enfriar los láseres y crear cortina de humo.',
    '<strong>Sin Comandos:</strong> Todo funciona con palabras normales del chat y marcador de banda en directo.'
  ]
});
