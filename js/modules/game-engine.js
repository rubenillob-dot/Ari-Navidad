/**
 * Ari-Navidad Core Minigame Engine & Lifecycle Manager
 * ---------------------------------------------------------------------------
 * Guarantees smooth, zero-leak transitions across all 25 minigames:
 * - GameScope tracks & disposes every requestAnimationFrame, timeout, interval,
 *   DOM/window listener, ResizeObserver, and Twitch chat subscription.
 * - BaseMinigame provides the standard HTML5/Canvas/JS contract and HiDPI
 *   canvas helpers for every new minigame.
 * - GameHost mounts/unmounts any minigame inside #view-arcade-host alongside
 *   the reusable LiveChatPanel without ever covering the playable stage.
 */

import { audio } from './audio.js';
import { confetti } from './confetti.js';
import { twitchChat } from './twitch-chat.js';
import { LiveChatPanel } from './live-chat-panel.js';

export class GameScope {
  constructor(label = 'game') {
    this.label = label;
    this.disposed = false;
    this._rafs = new Set();
    this._timeouts = new Set();
    this._intervals = new Set();
    this._listeners = [];
    this._chatUnsubs = [];
    this._observers = [];
    this._cleanups = [];
  }

  /**
   * Starts a leak-safe requestAnimationFrame loop with clamped delta-time (seconds).
   * Returns a stop() function.
   */
  raf(callback) {
    if (this.disposed) return () => {};
    let active = true;
    let rafId = null;
    let lastTime = performance.now();

    const step = (now) => {
      if (!active || this.disposed) return;
      this._rafs.delete(rafId);

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      try {
        callback(dt, now);
      } catch (err) {
        console.error(`[GameScope:${this.label}] rAF error:`, err);
      }

      if (active && !this.disposed) {
        rafId = requestAnimationFrame(step);
        this._rafs.add(rafId);
      }
    };

    rafId = requestAnimationFrame(step);
    this._rafs.add(rafId);

    return () => {
      active = false;
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        this._rafs.delete(rafId);
        rafId = null;
      }
    };
  }

  setTimeout(fn, delayMs) {
    if (this.disposed) return null;
    const id = window.setTimeout(() => {
      this._timeouts.delete(id);
      if (!this.disposed) fn();
    }, delayMs);
    this._timeouts.add(id);
    return id;
  }

  clearTimeout(id) {
    if (id === null || id === undefined) return;
    window.clearTimeout(id);
    this._timeouts.delete(id);
  }

  setInterval(fn, intervalMs) {
    if (this.disposed) return null;
    const id = window.setInterval(() => {
      if (!this.disposed) fn();
    }, intervalMs);
    this._intervals.add(id);
    return id;
  }

  clearInterval(id) {
    if (id === null || id === undefined) return;
    window.clearInterval(id);
    this._intervals.delete(id);
  }

  on(target, event, handler, options) {
    if (this.disposed || !target || !target.addEventListener) return () => {};
    target.addEventListener(event, handler, options);
    const entry = { target, event, handler, options };
    this._listeners.push(entry);
    return () => {
      target.removeEventListener(event, handler, options);
      const idx = this._listeners.indexOf(entry);
      if (idx !== -1) this._listeners.splice(idx, 1);
    };
  }

  observeResize(element, callback) {
    if (this.disposed || !element) return () => {};
    if (typeof ResizeObserver !== 'undefined') {
      const obs = new ResizeObserver((entries) => {
        if (!this.disposed) callback(entries);
      });
      obs.observe(element);
      this._observers.push(obs);
      return () => obs.disconnect();
    }
    return this.on(window, 'resize', () => callback([]));
  }

  onChatEvent(handler) {
    if (this.disposed) return () => {};
    const unsub = twitchChat.onChatEvent((payload) => {
      if (!this.disposed) handler(payload);
    });
    this._chatUnsubs.push(unsub);
    return unsub;
  }

  onChatWord(handler) {
    if (this.disposed) return () => {};
    const unsub = twitchChat.onWord((wordEvent) => {
      if (!this.disposed) handler(wordEvent);
    });
    this._chatUnsubs.push(unsub);
    return unsub;
  }

  onChatExactWord(targetWords, handler) {
    if (this.disposed) return () => {};
    const unsub = twitchChat.onExactWord(targetWords, (matchEvent) => {
      if (!this.disposed) handler(matchEvent);
    });
    this._chatUnsubs.push(unsub);
    return unsub;
  }

  onChatStatus(handler) {
    if (this.disposed) return () => {};
    const unsub = twitchChat.onStatusChange((connected, label, state) => {
      if (!this.disposed) handler(connected, label, state);
    });
    this._chatUnsubs.push(unsub);
    return unsub;
  }

  addCleanup(fn) {
    if (typeof fn === 'function') {
      this._cleanups.push(fn);
    }
  }

  getActiveResourceCounts() {
    return {
      rafs: this._rafs.size,
      timeouts: this._timeouts.size,
      intervals: this._intervals.size,
      listeners: this._listeners.length,
      chatSubs: this._chatUnsubs.length,
      observers: this._observers.length
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;

    this._rafs.forEach((id) => cancelAnimationFrame(id));
    this._rafs.clear();

    this._timeouts.forEach((id) => window.clearTimeout(id));
    this._timeouts.clear();

    this._intervals.forEach((id) => window.clearInterval(id));
    this._intervals.clear();

    this._listeners.forEach(({ target, event, handler, options }) => {
      try { target.removeEventListener(event, handler, options); } catch (_) {}
    });
    this._listeners = [];

    this._chatUnsubs.forEach((unsub) => {
      try { unsub(); } catch (_) {}
    });
    this._chatUnsubs = [];

    this._observers.forEach((obs) => {
      try { obs.disconnect(); } catch (_) {}
    });
    this._observers = [];

    this._cleanups.forEach((fn) => {
      try { fn(); } catch (_) {}
    });
    this._cleanups = [];
  }
}

/**
 * Standard Base Class for all HTML5/Canvas/JS Minigames (Games 6-25 & Future).
 */
export class BaseMinigame {
  constructor(meta, context) {
    this.meta = meta;
    this.context = context;
    this.container = context.stageContainer;
    this.scope = context.scope;
    this.chat = twitchChat;
    this.chatPanel = context.chatPanel;
    this.audio = audio;
    this.confetti = confetti;
    this.appState = context.appState;
    this.isMounted = false;
  }

  mount() {
    this.isMounted = true;
  }

  reset() {
    // Subclasses implement clean game state reset
  }

  unmount() {
    this.isMounted = false;
    this.scope.dispose();
  }

  /**
   * Creates a crisp HiDPI canvas that adapts cleanly to its wrapper element.
   */
  createResponsiveCanvas(wrapperEl, options = {}) {
    const minHeight = options.minHeight || 420;
    const canvas = document.createElement('canvas');
    canvas.className = options.className || 'arcade-game-canvas';
    wrapperEl.appendChild(canvas);

    const ctx = canvas.getContext('2d');
    const state = { width: 800, height: minHeight, dpr: 1 };

    const syncSize = () => {
      const rect = wrapperEl.getBoundingClientRect();
      const cssW = Math.max(320, Math.floor(rect.width || 800));
      const cssH = Math.max(minHeight, Math.floor(rect.height || minHeight));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      state.width = cssW;
      state.height = cssH;
      state.dpr = dpr;

      canvas.width = Math.floor(cssW * dpr);
      canvas.height = Math.floor(cssH * dpr);
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      if (typeof options.onResize === 'function') {
        options.onResize(state);
      }
    };

    syncSize();
    this.scope.observeResize(wrapperEl, syncSize);

    return {
      canvas,
      ctx,
      syncSize,
      getSize: () => ({ width: state.width, height: state.height, dpr: state.dpr })
    };
  }

  startLoop(tickFn) {
    return this.scope.raf(tickFn);
  }

  markChatHit(payloadOrMsgId, { matchedWords = [], tag = 'EN JUEGO', accent = 'cyan' } = {}) {
    const msgId = typeof payloadOrMsgId === 'string' ? payloadOrMsgId : payloadOrMsgId?.id;
    if (!msgId) return;
    this.chat.markMessageMatched(msgId, { matchedWords, tag, accent });
  }

  updateChatContext(ctx) {
    if (this.chatPanel) {
      this.chatPanel.setGameContext(ctx);
    }
  }

  triggerVictory(winData = {}) {
    if (this.appState) {
      this.appState.spinsAvailable = (this.appState.spinsAvailable || 0) + 1;
      this.appState.hasWonMinigame = true;
    }
    this.confetti.blast(150);
    this.audio.playVictoryFanfare();
    if (typeof this.context.onVictory === 'function') {
      this.context.onVictory({
        gameName: this.meta.title,
        winner: winData.winner || 'Chat de #imarixu',
        score: winData.score ?? 1,
        avgSpeed: winData.avgSpeed ?? '0.8',
        ...winData
      });
    }
  }
}

/**
 * Interactive Neon Canvas Stage used for catalog blueprint slots (Games 6-25)
 * before each individual game module is implemented. Lets the streamer verify
 * 60fps Canvas rendering, live Twitch word ingestion, keyword highlighting,
 * and zero-leak resource disposal immediately.
 */
export class ArchitecturePreviewMinigame extends BaseMinigame {
  mount() {
    super.mount();
    this.particles = [];
    this.wordOrbs = [];
    this.totalWords = 0;
    this.keywordHits = 0;
    this.fps = 60;
    this._fpsFrames = 0;
    this._fpsTimer = 0;
    this.time = 0;

    const keywords = this.meta.keywords || ['nieve', 'regalo', 'turbo', 'navidad'];

    this.container.innerHTML = `
      <div class="arcade-preview-shell">
        <div class="arcade-hud-strip">
          <div class="arcade-hud-chip">
            <span class="chip-label">ESTADO</span>
            <span class="chip-val cyan">MOTOR LISTO · FASE BASE</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">PALABRAS RECIBIDAS</span>
            <span class="chip-val gold" data-role="stat-words">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">PALABRAS CLAVE</span>
            <span class="chip-val pink" data-role="stat-hits">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">RENDIMIENTO</span>
            <span class="chip-val green" data-role="stat-fps">60 FPS</span>
          </div>
        </div>

        <div class="arcade-canvas-stage" data-role="canvas-wrap"></div>

        <div class="arcade-preview-footer">
          <div class="preview-blueprint-note">
            <span class="bp-icon">${this.meta.icon}</span>
            <div>
              <strong>${twitchChat.escapeHtml(this.meta.title)}</strong> — ${twitchChat.escapeHtml(this.meta.description)}
              <div class="bp-sub">
                Mecánica de chat prevista: <span>${twitchChat.escapeHtml(this.meta.chatMode)}</span> · Prueba escribiendo palabras en el panel derecho o activando el Simulador.
              </div>
            </div>
          </div>
          <div class="preview-resource-pill" data-role="resource-pill">rAF: 1 · Subs: 2</div>
        </div>
      </div>
    `;

    this.statWordsEl = this.container.querySelector('[data-role="stat-words"]');
    this.statHitsEl = this.container.querySelector('[data-role="stat-hits"]');
    this.statFpsEl = this.container.querySelector('[data-role="stat-fps"]');
    this.resourcePillEl = this.container.querySelector('[data-role="resource-pill"]');
    const wrap = this.container.querySelector('[data-role="canvas-wrap"]');

    this.canvasCtrl = this.createResponsiveCanvas(wrap, { minHeight: 420 });

    const keywordSet = new Set(keywords.map((w) => this.chat.normalizeWord(w)));

    // Listen to EVERY clean chat message in real time
    this.scope.onChatEvent((payload) => {
      this.totalWords += payload.words.length;
      if (this.statWordsEl) this.statWordsEl.textContent = String(this.totalWords);

      const matched = payload.words.filter((w) => keywordSet.has(w));
      const isKey = matched.length > 0;
      if (isKey) {
        this.keywordHits += matched.length;
        if (this.statHitsEl) this.statHitsEl.textContent = String(this.keywordHits);
        this.markChatHit(payload, {
          matchedWords: matched,
          tag: `✨ ${matched[0].toUpperCase()}`,
          accent: 'gold'
        });
        this.audio.playTone(740, 'triangle', 0.08, 0, 0.25);
      } else {
        this.markChatHit(payload, {
          matchedWords: [payload.primaryWord],
          tag: '💬 EN CANVAS',
          accent: 'cyan'
        });
      }

      this._spawnWordOrb(payload.primaryWord, payload.displayName, payload.userColor, isKey);
    });

    // Update diagnostics pill periodically via tracked timer
    this.scope.setInterval(() => {
      if (!this.resourcePillEl) return;
      const r = this.scope.getActiveResourceCounts();
      this.resourcePillEl.textContent = `rAF: ${r.rafs} · Timers: ${r.intervals + r.timeouts} · ChatSubs: ${r.chatSubs}`;
    }, 500);

    // Start tracked 60fps Canvas loop
    this.startLoop((dt) => this._updateAndDraw(dt));
  }

  reset() {
    this.particles = [];
    this.wordOrbs = [];
    this.totalWords = 0;
    this.keywordHits = 0;
    if (this.statWordsEl) this.statWordsEl.textContent = '0';
    if (this.statHitsEl) this.statHitsEl.textContent = '0';
    this.chat.resetWordStats();
  }

  _spawnWordOrb(word, author, color, isKey) {
    const { width, height } = this.canvasCtrl.getSize();
    const x = 90 + Math.random() * Math.max(80, width - 180);
    const y = height - 44;

    this.wordOrbs.push({
      word: word.toUpperCase(),
      author,
      color: isKey ? '#ffe600' : (color || '#00f0ff'),
      isKey,
      x,
      y,
      vx: (Math.random() - 0.5) * 48,
      vy: -(75 + Math.random() * 55),
      alpha: 1,
      scale: isKey ? 1.18 : 1,
      life: 3.4
    });

    const burstCount = isKey ? 22 : 10;
    for (let i = 0; i < burstCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 40 + Math.random() * (isKey ? 150 : 90);
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        r: isKey ? 2.5 + Math.random() * 3 : 1.5 + Math.random() * 2,
        color: isKey ? (i % 2 === 0 ? '#ffe600' : '#ff007f') : '#00f0ff',
        life: 0.7 + Math.random() * 0.5,
        maxLife: 1.2
      });
    }

    if (this.wordOrbs.length > 32) {
      this.wordOrbs.shift();
    }
  }

  _updateAndDraw(dt) {
    this.time += dt;
    this._fpsFrames++;
    this._fpsTimer += dt;
    if (this._fpsTimer >= 0.5) {
      this.fps = Math.round(this._fpsFrames / this._fpsTimer);
      this._fpsFrames = 0;
      this._fpsTimer = 0;
      if (this.statFpsEl) this.statFpsEl.textContent = `${this.fps} FPS`;
    }

    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();

    // Vicefest Neon Winter Gradient Background
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, '#0e0524');
    grad.addColorStop(0.55, '#1b0938');
    grad.addColorStop(1, '#090314');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // Subtle synthwave perspective horizon grid
    const horizonY = height * 0.68;
    ctx.save();
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.14)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const y = horizonY + t * t * (height - horizonY);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
    const cols = 12;
    for (let i = -cols; i <= cols; i++) {
      const topX = width / 2 + i * 32;
      const botX = width / 2 + i * 110;
      ctx.beginPath();
      ctx.moveTo(topX, horizonY);
      ctx.lineTo(botX, height);
      ctx.stroke();
    }
    ctx.restore();

    // Central glowing emblem for this game blueprint
    const centerY = height * 0.36 + Math.sin(this.time * 2.2) * 6;
    ctx.save();
    const radial = ctx.createRadialGradient(width / 2, centerY, 10, width / 2, centerY, 125);
    radial.addColorStop(0, 'rgba(255, 0, 127, 0.28)');
    radial.addColorStop(0.6, 'rgba(0, 240, 255, 0.1)');
    radial.addColorStop(1, 'transparent');
    ctx.fillStyle = radial;
    ctx.beginPath();
    ctx.arc(width / 2, centerY, 125, 0, Math.PI * 2);
    ctx.fill();

    ctx.textAlign = 'center';
    ctx.font = '56px sans-serif';
    ctx.fillText(this.meta.icon || '🎮', width / 2, centerY + 12);

    ctx.font = '700 22px "Luckiest Guy", sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(255, 0, 127, 0.75)';
    ctx.shadowBlur = 14;
    ctx.fillText(`JUEGO #${String(this.meta.number).padStart(2, '0')} · ${this.meta.title.toUpperCase()}`, width / 2, centerY + 56);

    ctx.shadowBlur = 0;
    ctx.font = '600 13px "Montserrat", sans-serif';
    ctx.fillStyle = '#bfefff';
    ctx.fillText('Escribe palabras normales en el Chat en Vivo o activa el Simulador para probar el flujo en tiempo real', width / 2, centerY + 80);
    ctx.restore();

    // Particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 120 * dt;
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Floating Word Orbs from Twitch chat
    for (let i = this.wordOrbs.length - 1; i >= 0; i--) {
      const o = this.wordOrbs[i];
      o.life -= dt;
      if (o.life <= 0) {
        this.wordOrbs.splice(i, 1);
        continue;
      }
      o.x += o.vx * dt;
      o.y += o.vy * dt;
      o.vy *= 0.985;
      o.alpha = Math.min(1, o.life / 0.8);

      ctx.save();
      ctx.globalAlpha = o.alpha;
      ctx.font = `700 ${o.isKey ? 20 : 16}px "Luckiest Guy", sans-serif`;
      const textW = ctx.measureText(o.word).width;
      const padX = 14;
      const boxW = Math.max(76, textW + padX * 2);
      const boxH = o.isKey ? 36 : 30;

      ctx.fillStyle = o.isKey ? 'rgba(255, 0, 127, 0.85)' : 'rgba(12, 6, 28, 0.86)';
      ctx.strokeStyle = o.color;
      ctx.lineWidth = o.isKey ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.roundRect(o.x - boxW / 2, o.y - boxH / 2, boxW, boxH, 10);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(o.word, o.x, o.y + 1);

      ctx.font = '700 11px "Rajdhani", sans-serif';
      ctx.fillStyle = o.color;
      ctx.fillText(o.author, o.x, o.y - boxH / 2 - 9);
      ctx.restore();
    }
  }
}

/**
 * Unified Host View Controller for Games 6-25 inside #view-arcade-host.
 * Ensures clean mount/unmount transitions with zero memory or rAF leaks.
 */
export class GameHost {
  constructor(options = {}) {
    this.appState = options.appState || {};
    this.onVictory = options.onVictory || null;
    this.currentMeta = null;
    this.currentInstance = null;
    this.currentScope = null;
    this.currentChatPanel = null;

    this.hostViewEl = null;
    this.tagEl = null;
    this.titleEl = null;
    this.instructionsBodyEl = null;
    this.instructionsPillEl = null;
    this.instructionsCardEl = null;
    this.stageMountEl = null;
    this.chatMountEl = null;
    this.layoutEl = null;
    this.btnResetEl = null;
    this.btnToggleInstructionsEl = null;
  }

  initDOM() {
    this.hostViewEl = document.getElementById('view-arcade-host');
    this.tagEl = document.getElementById('arcade-host-tag');
    this.titleEl = document.getElementById('arcade-host-title');
    this.instructionsCardEl = document.getElementById('arcade-instructions-card');
    this.instructionsBodyEl = document.getElementById('arcade-instructions-body');
    this.instructionsPillEl = document.getElementById('arcade-instructions-pill');
    this.stageMountEl = document.getElementById('arcade-game-mount');
    this.chatMountEl = document.getElementById('arcade-live-chat-mount');
    this.layoutEl = document.getElementById('arcade-stage-layout');
    this.btnResetEl = document.getElementById('arcade-btn-reset');
    this.btnToggleInstructionsEl = document.getElementById('arcade-btn-instructions');

    if (this.btnResetEl) {
      this.btnResetEl.onclick = (e) => {
        e.preventDefault();
        audio.playClick();
        if (this.currentInstance && typeof this.currentInstance.reset === 'function') {
          this.currentInstance.reset();
        }
      };
    }

    const toggleInstructions = (e) => {
      if (e) e.preventDefault();
      if (!this.instructionsBodyEl) return;
      audio.playClick();
      const collapsed = this.instructionsBodyEl.classList.toggle('collapsed');
      if (this.instructionsPillEl) {
        this.instructionsPillEl.textContent = collapsed ? 'Ver Instrucciones ▼' : 'Ocultar ▲';
      }
    };

    if (this.btnToggleInstructionsEl) {
      this.btnToggleInstructionsEl.onclick = toggleInstructions;
    }
    const header = this.instructionsCardEl?.querySelector('.instructions-header');
    if (header) {
      header.onclick = toggleInstructions;
    }
  }

  /**
   * Atomically tears down the active minigame, its GameScope (rAFs, timers, listeners),
   * its LiveChatPanel, and resets active audio/chat round state.
   */
  unmountCurrent() {
    if (this.currentInstance) {
      try {
        this.currentInstance.unmount();
      } catch (err) {
        console.warn('[GameHost] Error during game unmount:', err);
      }
      this.currentInstance = null;
    }

    if (this.currentScope) {
      this.currentScope.dispose();
      this.currentScope = null;
    }

    if (this.currentChatPanel) {
      this.currentChatPanel.destroy();
      this.currentChatPanel = null;
    }

    twitchChat.stopAutoSimulation();
    twitchChat.endRound();
    twitchChat.clearActiveWatchWords();
    audio.stopMelody();

    if (this.stageMountEl) {
      this.stageMountEl.innerHTML = '';
    }
    if (this.chatMountEl) {
      this.chatMountEl.innerHTML = '';
    }
    if (this.layoutEl) {
      this.layoutEl.classList.remove('chat-collapsed');
    }

    this.currentMeta = null;
  }

  /**
   * Mounts a catalog game cleanly inside #view-arcade-host.
   */
  mountGame(meta, GameClass = null) {
    if (!this.hostViewEl) this.initDOM();
    if (!this.stageMountEl || !this.chatMountEl) return;

    // 1. Deterministic teardown of any previous game first
    this.unmountCurrent();
    twitchChat.resetWordStats();

    this.currentMeta = meta;

    // 2. Update host view header & instructions
    if (this.tagEl) {
      this.tagEl.textContent = `${meta.icon} MINIJUEGO ${String(meta.number).padStart(2, '0')} / 25 • ${meta.category.toUpperCase()}`;
    }
    if (this.titleEl) {
      this.titleEl.innerHTML = `${twitchChat.escapeHtml(meta.title)} <span class="highlight-${meta.accent || 'cyan'}">${twitchChat.escapeHtml(meta.subtitle || 'Vicefest')}</span>`;
    }
    if (this.instructionsBodyEl) {
      const steps = meta.instructions && meta.instructions.length > 0
        ? meta.instructions
        : [
            `<strong>Participa por Chat:</strong> Escribe palabras normales en <strong>#${twitchChat.channel}</strong> (sin comandos ! ni /).`,
            `<strong>Palabras Clave:</strong> ${meta.keywords && meta.keywords.length ? meta.keywords.map((w) => `<em>${twitchChat.escapeHtml(w)}</em>`).join(', ') : 'Cualquier palabra navideña'}.`,
            `<strong>Modo Prueba:</strong> Si el chat está offline o tranquilo, activa el botón <em>Simulador</em> en el panel de Chat en Vivo.`
          ];

      this.instructionsBodyEl.innerHTML = steps.map((html, idx) => `
        <div class="instruction-step">
          <span class="step-badge">${idx + 1}</span>
          <div>${html}</div>
        </div>
      `).join('');
      this.instructionsBodyEl.classList.add('collapsed');
      if (this.instructionsPillEl) {
        this.instructionsPillEl.textContent = 'Ver Instrucciones ▼';
      }
    }

    // 3. Mount reusable LiveChatPanel on the side dock (never covering game stage)
    this.currentChatPanel = new LiveChatPanel(this.chatMountEl, {
      gameTitle: meta.title,
      chatHint: meta.chatHint || `Escribe palabras normales: ${(meta.keywords || []).slice(0, 4).join(', ')}`,
      keywords: meta.keywords || [],
      simPhrases: meta.simPhrases || [],
      onCollapseChange: (collapsed) => {
        if (this.layoutEl) {
          this.layoutEl.classList.toggle('chat-collapsed', collapsed);
        }
      }
    }).mount();

    // 4. Create isolated GameScope and instantiate game class (or interactive preview stage)
    this.currentScope = new GameScope(meta.id);
    const ResolvedClass = GameClass || ArchitecturePreviewMinigame;
    const context = {
      stageContainer: this.stageMountEl,
      scope: this.currentScope,
      chatPanel: this.currentChatPanel,
      appState: this.appState,
      onVictory: this.onVictory
    };

    this.currentInstance = new ResolvedClass(meta, context);
    this.currentInstance.mount();
  }
}
