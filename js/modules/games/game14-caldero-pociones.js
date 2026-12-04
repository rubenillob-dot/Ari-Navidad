/**
 * Minijuego 14: Caldero de Pociones Festivas (Chat Alchemy · 60 FPS)
 * ---------------------------------------------------------------------------
 * - Un caldero burbujeante en Canvas cuyo color, efectos mágicos y puntuación
 *   cambian en tiempo real según los ingredientes que escribe #imarixu
 *   (sin comandos ! ni /):
 *   * DULCE (azucar, miel, canela, cacao, jengibre, turron) -> Dorado cálido
 *   * HIELO (nieve, hielo, menta, cristal, escarcha)        -> Cian ártico
 *   * FUEGO (fuego, chispa, ponche, brasa, picante)         -> Magenta ardiente
 *   * MAGIA (estrella, oro, magia, luz, brillo, muerdago)   -> Violeta neón
 *   * CAOS  (carbon, grinch, ajo, sapo)                     -> Humo verde travieso!
 * - Meta: embotellar 6 Pociones Festivas en 75 segundos.
 */

import { BaseMinigame } from '../game-engine.js';
import { gameRegistry } from '../game-registry.js';
import { perfManager } from '../performance.js';

const G14_ELEMENTS = {
  dulce: {
    label: 'DULCE', icon: '🍯', rgb: [255, 188, 0],
    words: new Set(['azucar', 'miel', 'canela', 'cacao', 'chocolate', 'jengibre', 'turron', 'galleta', 'vainilla', 'dulce', 'caramelo'])
  },
  hielo: {
    label: 'HIELO', icon: '❄️', rgb: [0, 240, 255],
    words: new Set(['nieve', 'hielo', 'menta', 'cristal', 'escarcha', 'invierno', 'frio', 'polar', 'copo'])
  },
  fuego: {
    label: 'FUEGO', icon: '🔥', rgb: [255, 30, 127],
    words: new Set(['fuego', 'chispa', 'ponche', 'brasa', 'picante', 'calor', 'llama', 'sidra', 'vino', 'especias'])
  },
  magia: {
    label: 'MAGIA', icon: '✨', rgb: [168, 70, 255],
    words: new Set(['estrella', 'oro', 'magia', 'luz', 'brillo', 'muerdago', 'hada', 'neon', 'polvo', 'suerte', 'deseo'])
  }
};

const G14_CHAOS_WORDS = new Set(['carbon', 'grinch', 'ajo', 'cebolla', 'sapo', 'veneno', 'calcetin']);

const G14_RECIPES = [
  { name: 'Elixir Solar de Vicefest', needs: ['dulce', 'fuego', 'magia'] },
  { name: 'Poción de Ventisca Cian', needs: ['hielo', 'magia', 'hielo'] },
  { name: 'Brebaje de Jengibre Ardiente', needs: ['dulce', 'fuego', 'dulce'] },
  { name: 'Néctar de Estrella Polar', needs: ['hielo', 'dulce', 'magia'] },
  { name: 'Ponche Neón de Nochebuena', needs: ['fuego', 'magia', 'fuego'] },
  { name: 'Fórmula Secreta de Santa', needs: ['dulce', 'hielo', 'fuego'] }
];

export class Game14CalderoPociones extends BaseMinigame {
  mount() {
    super.mount();
    this.duration = 75;
    this.targetPotions = 6;
    this._resetState();
    this._buildUI();
    this._setupCanvas();
    this._bindEvents();
    this._startNextRecipe();
    this.startLoop((dt) => this._tickAndRender(dt));
  }

  _resetState() {
    this.phase = 'playing'; // playing | won | lost
    this.timeLeft = this.duration;
    this.brewed = 0;
    this.score = 0;
    this.liquidRgb = [0, 210, 255];
    this.targetRgb = [0, 210, 255];
    this.chaosSmoke = 0;
    this.bubbles = [];
    this.splashes = [];
    this.playerScores = new Map();
    this.animTime = 0;
    this.recipe = null;
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">🧪 REGLAS</span>
          <span>Prepara <strong>${this.targetPotions} pociones</strong> en ${this.duration}s: cada palabra de <strong>#imarixu</strong> lanza un ingrediente (<em>miel/cacao</em>=Dulce, <em>nieve/menta</em>=Hielo, <em>fuego/ponche</em>=Fuego, <em>estrella/magia</em>=Magia) que cambia color y efecto.</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">POCIONES LISTAS</span>
            <span class="chip-val green" data-role="brewed">0 / ${this.targetPotions}</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">EFECTO ACTIVO</span>
            <span class="chip-val cyan" data-role="effect">ESTABLE</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">PUNTOS</span>
            <span class="chip-val gold" data-role="score">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">TIEMPO</span>
            <span class="chip-val pink" data-role="timer">${this.duration}s</span>
          </div>
        </div>

        <div class="ag-timer-bar"><div class="ag-timer-fill" data-role="timer-fill"></div></div>

        <div class="ag-song-board ag-compact-board">
          <div class="ag-board-meta">
            <span class="ag-pill-pink" data-role="recipe-name">🧪 Receta</span>
            <div class="ag-order-steps" data-role="recipe-slots"></div>
          </div>
        </div>

        <div class="ag-canvas-wrap ag-canvas-tall" data-role="canvas-wrap"></div>

        <div class="ag-status-line" data-role="status">🧪 ¡El caldero hierve! Escribe ingredientes en #imarixu para completar la receta.</div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-gold" data-role="btn-add-ing"><span>✨</span> Añadir Ingrediente</button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elBrewed = q('brewed');
    this.elEffect = q('effect');
    this.elScore = q('score');
    this.elTimer = q('timer');
    this.elTimerFill = q('timer-fill');
    this.elRecipeName = q('recipe-name');
    this.elRecipeSlots = q('recipe-slots');
    this.elStatus = q('status');
    this.elLeaderboard = q('leaderboard');
    this.btnAdd = q('btn-add-ing');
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
    grad.addColorStop(0, '#100424');
    grad.addColorStop(0.6, '#1f083c');
    grad.addColorStop(1, '#080212');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);
    this._bgCache = bg;
  }

  _startNextRecipe() {
    const template = G14_RECIPES[this.brewed % G14_RECIPES.length];
    this.recipe = {
      name: template.name,
      slots: template.needs.map((elKey) => ({ elKey, filled: false }))
    };

    const sampleKeywords = [];
    const sampleMap = { dulce: ['miel', 'cacao'], hielo: ['nieve', 'menta'], fuego: ['fuego', 'ponche'], magia: ['estrella', 'magia'] };
    template.needs.forEach((k) => {
      sampleMap[k].forEach((w) => { if (!sampleKeywords.includes(w)) sampleKeywords.push(w); });
    });

    this.updateChatContext({
      chatHint: `Receta "${template.name}": añade ${template.needs.map((k) => G14_ELEMENTS[k].label).join(' + ')}.`,
      keywords: sampleKeywords.slice(0, 6),
      simPhrases: [...sampleKeywords, 'canela', 'hielo', 'brillo', 'chispa']
    });

    if (this.elRecipeName) this.elRecipeName.textContent = `🧪 ${template.name}`;
    this._renderRecipeSlots();
    this._updateHUD();
  }

  _bindEvents() {
    this.scope.on(this.btnAdd, 'click', () => {
      if (this.phase !== 'playing' || !this.recipe) return;
      this.audio.playClick();
      const nextSlot = this.recipe.slots.find((s) => !s.filled);
      if (nextSlot) {
        this._tossIngredient(nextSlot.elKey, G14_ELEMENTS[nextSlot.elKey].label.toLowerCase(), 'Streamer', '#ffd700', null);
      }
    });

    this.scope.onChatEvent((payload) => {
      if (this.phase !== 'playing' || !this.recipe) return;

      // Check chaos word
      const chaosW = payload.words.find((w) => G14_CHAOS_WORDS.has(w));
      if (chaosW) {
        this.chaosSmoke = 2.6;
        this.targetRgb = [60, 230, 80];
        this.score = Math.max(0, this.score - 10);
        this.audio.playWrong();
        this.markChatHit(payload, { matchedWords: [chaosW], tag: '☠️ CAOS VERDE', accent: 'pink' });
        this._addSplash(`☠️ ${chaosW.toUpperCase()}!`, '#00e676');
        if (this.elEffect) this.elEffect.textContent = 'HUMO TÓXICO';
        if (this.elStatus) this.elStatus.textContent = `🧌 ¡${payload.displayName} echó "${chaosW}" al caldero! Humo verde travieso.`;
        this._updateHUD();
        return;
      }

      // Check known element ingredients
      let foundEl = null;
      let matchedWord = payload.primaryWord;
      for (const [elKey, def] of Object.entries(G14_ELEMENTS)) {
        const hit = payload.words.find((w) => def.words.has(w));
        if (hit) {
          foundEl = elKey;
          matchedWord = hit;
          break;
        }
      }

      if (foundEl) {
        this._tossIngredient(foundEl, matchedWord, payload.displayName, payload.userColor, payload);
      } else {
        // Any normal word acts as wildcard aroma (+15 pts & shifts tint)
        this._award(payload.displayName, payload.userColor, 15);
        this.targetRgb = [
          120 + (payload.primaryWord.charCodeAt(0) * 19) % 135,
          100 + (payload.primaryWord.length * 29) % 150,
          200
        ];
        this.audio.playTone(580, 'sine', 0.06, 0, 0.2);
        this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: '🌿 AROMA +15', accent: 'cyan' });
        this._addSplash(`🌿 ${payload.primaryWord.toUpperCase()}`, '#00f0ff');
        this._updateHUD();
        this._renderLeaderboard();
      }
    });
  }

  _tossIngredient(elKey, word, user, userColor, payload) {
    const def = G14_ELEMENTS[elKey];
    this.targetRgb = [...def.rgb];
    const colorHex = `rgb(${def.rgb.join(',')})`;

    const slot = this.recipe.slots.find((s) => !s.filled && s.elKey === elKey);
    const pts = slot ? 35 : 15;
    if (slot) slot.filled = true;

    this._award(user, userColor, pts);
    this.audio.playTone(slot ? 800 : 620, 'triangle', 0.08, 0, 0.28);
    this._addSplash(`${def.icon} ${word.toUpperCase()}`, colorHex);

    if (this.elEffect) this.elEffect.textContent = `${def.icon} ${def.label}`;
    if (payload) {
      this.markChatHit(payload, {
        matchedWords: [word],
        tag: slot ? `${def.icon} RECETA +${pts}` : `${def.icon} EXTRA +${pts}`,
        accent: slot ? 'gold' : 'cyan'
      });
    }

    this._renderRecipeSlots();
    this._renderLeaderboard();

    if (this.recipe.slots.every((s) => s.filled)) {
      this.brewed++;
      this.timeLeft = Math.min(this.duration, this.timeLeft + 4);
      this._award(user, userColor, 130);
      this.audio.playCorrect();
      this.confetti.blast(45);
      this._addSplash(`🧪 ¡${this.recipe.name.toUpperCase()}! +130`, '#ffe600');
      if (this.elStatus) {
        this.elStatus.textContent = `✨ ¡${user} completó "${this.recipe.name}" (+130 pts · +4s)!`;
      }
      if (this.brewed >= this.targetPotions) {
        this._finishAlchemy(true);
      } else {
        this._startNextRecipe();
      }
    } else if (this.elStatus) {
      this.elStatus.textContent = `🧪 ${user} añadió ${def.icon} ${word.toUpperCase()} (${slot ? '¡Ingrediente exacto!' : 'toque extra'}).`;
    }
    this._updateHUD();
  }

  _renderRecipeSlots() {
    if (!this.elRecipeSlots || !this.recipe) return;
    this.elRecipeSlots.innerHTML = this.recipe.slots.map((s) => {
      const def = G14_ELEMENTS[s.elKey];
      return `<span class="ag-pill-${s.filled ? 'gold' : 'cyan'}">${s.filled ? '✅' : def.icon} ${def.label}</span>`;
    }).join('');
  }

  _award(name, color, pts) {
    this.score += pts;
    const key = name.toLowerCase();
    const cur = this.playerScores.get(key) || { name, color: color || '#00f0ff', score: 0 };
    cur.score += pts;
    cur.name = name;
    this.playerScores.set(key, cur);
  }

  _addSplash(text, color) {
    if (this.splashes.length > (perfManager.isFluid() ? 8 : 16)) this.splashes.shift();
    this.splashes.push({ text, color, life: 1.3, maxLife: 1.3 });
  }

  _updateHUD() {
    if (this.elBrewed) this.elBrewed.textContent = `${this.brewed} / ${this.targetPotions}`;
    if (this.elScore) this.elScore.textContent = String(this.score);
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score).slice(0, 4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">🧪 Alquimistas: escribe ingredientes para el caldero...</span>';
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

  _finishAlchemy(won) {
    this.phase = won ? 'won' : 'lost';
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score)[0];
    const mvp = top ? top.name : 'Alquimistas de #imarixu';
    if (won) {
      if (this.elStatus) this.elStatus.textContent = `🏆 ¡${this.targetPotions} POCIONES FESTIVAS LISTAS! Puntos: ${this.score} · Maestro: ${mvp}`;
      this.triggerVictory({ winner: mvp, score: this.score, avgSpeed: '0.8' });
    } else {
      this.audio.playWrong();
      if (this.elStatus) this.elStatus.textContent = `⏰ Tiempo agotado: ${this.brewed}/${this.targetPotions} pociones. Pulsa Reiniciar.`;
    }
  }

  _tickAndRender(dt) {
    this.animTime += dt;
    if (this.chaosSmoke > 0) this.chaosSmoke = Math.max(0, this.chaosSmoke - dt);

    if (this.phase === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (this.elTimer) this.elTimer.textContent = `${Math.ceil(this.timeLeft)}s`;
      if (this.elTimerFill) {
        const pct = (this.timeLeft / this.duration) * 100;
        this.elTimerFill.style.width = `${pct}%`;
        this.elTimerFill.classList.toggle('is-urgent', pct < 25);
      }
      if (this.timeLeft <= 0) this._finishAlchemy(false);
    }

    // Smooth liquid color blend
    for (let i = 0; i < 3; i++) {
      this.liquidRgb[i] += (this.targetRgb[i] - this.liquidRgb[i]) * Math.min(1, dt * 4);
    }
    const liqCol = `rgb(${Math.round(this.liquidRgb[0])}, ${Math.round(this.liquidRgb[1])}, ${Math.round(this.liquidRgb[2])})`;

    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    const cx = width * 0.5;
    const cy = height * 0.62;
    const maxB = perfManager.isFluid() ? 10 : 22;
    if (this.bubbles.length < maxB && Math.random() < 0.35) {
      this.bubbles.push({
        x: cx + (Math.random() - 0.5) * 120,
        y: cy - 30,
        r: 4 + Math.random() * 8,
        vy: 38 + Math.random() * 44,
        life: 1.4,
        maxLife: 1.4
      });
    }

    // Rising magic bubbles & smoke
    for (let i = this.bubbles.length - 1; i >= 0; i--) {
      const b = this.bubbles[i];
      b.life -= dt;
      b.y -= b.vy * dt;
      if (b.life <= 0) {
        this.bubbles.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = (b.life / b.maxLife) * 0.75;
      ctx.strokeStyle = liqCol;
      ctx.fillStyle = liqCol;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(b.x + Math.sin(this.animTime * 4 + i) * 6, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Cauldron glowing liquid pool
    ctx.fillStyle = liqCol;
    ctx.beginPath();
    ctx.ellipse(cx, cy - 32, 82, 22, 0, 0, Math.PI * 2);
    ctx.fill();

    // Cauldron body
    ctx.fillStyle = '#18112b';
    ctx.strokeStyle = liqCol;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy + 6, 86, 0.08 * Math.PI, 0.92 * Math.PI);
    ctx.lineTo(cx - 82, cy - 30);
    ctx.lineTo(cx + 82, cy - 30);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Cauldron rim
    ctx.strokeStyle = '#ffe600';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(cx, cy - 32, 86, 22, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Progress label on cauldron belly
    if (this.recipe) {
      const done = this.recipe.slots.filter((s) => s.filled).length;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '700 18px "Luckiest Guy", sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(`${done} / ${this.recipe.slots.length} ESENCIAS`, cx, cy + 28);
    }

    // Splashes
    ctx.textAlign = 'center';
    for (let i = this.splashes.length - 1; i >= 0; i--) {
      const sp = this.splashes[i];
      sp.life -= dt;
      if (sp.life <= 0) {
        this.splashes.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = sp.life / sp.maxLife;
      ctx.font = '700 17px "Luckiest Guy", sans-serif';
      ctx.fillStyle = sp.color;
      ctx.fillText(sp.text, cx, cy - 72 - (1 - sp.life / sp.maxLife) * 44);
    }
    ctx.globalAlpha = 1;
  }

  reset() {
    this._resetState();
    this._startNextRecipe();
    this._renderLeaderboard();
    if (this.elStatus) {
      this.elStatus.textContent = '🧪 ¡Caldero limpio! Escribe ingredientes en #imarixu para preparar pociones.';
    }
  }
}

gameRegistry.register('game-14', Game14CalderoPociones, {
  title: 'Caldero de Pociones',
  subtitle: 'Festivas',
  icon: '🧪',
  category: 'Festivo',
  accent: 'pink',
  implemented: true,
  chatMode: 'Las palabras del chat actúan como ingredientes que alteran color, efecto y puntuación',
  description: 'Lanza ingredientes desde el chat al caldero burbujeante para cambiar color, efecto y embotellar 6 pociones.',
  chatHint: 'Ingredientes: miel/cacao (Dulce), nieve/menta (Hielo), fuego/ponche (Fuego), estrella/magia (Magia).',
  keywords: ['miel', 'nieve', 'fuego', 'estrella', 'cacao', 'magia'],
  instructions: [
    '<strong>Lanza Ingredientes por Chat:</strong> Palabras como <em>miel, cacao, canela</em> (Dulce), <em>nieve, menta</em> (Hielo), <em>fuego, ponche</em> (Fuego) o <em>estrella, magia</em> (Magia) transforman el caldero.',
    '<strong>Evita el Caos:</strong> Echar <em>carbon, grinch, ajo</em> libera humo verde travieso.',
    '<strong>Meta:</strong> Embotella <strong>6 Pociones Festivas</strong> en 75 segundos.'
  ]
});
