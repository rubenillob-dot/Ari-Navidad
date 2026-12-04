/**
 * Minijuego 11: Cadena Navideña (Word-Chaining & Festive Streak · 60 FPS)
 * ---------------------------------------------------------------------------
 * - Mantén viva la cadena navideña antes de que se apague la mecha (12s por eslabón).
 * - Cada palabra normal escrita en #imarixu (sin comandos ! ni /) suma a la racha si:
 *   1. Empieza por la ÚLTIMA LETRA de la palabra actual (Encadenada: +45 pts x combo)
 *   2. Es una palabra de temática navideña/invernal (+30 pts)
 *   3. ¡Cumple AMBAS! -> Súper Enlace Navideño (+90 pts + tiempo extra)
 * - Meta: alcanzar una cadena de 15 eslabones seguidos sin repetir palabras.
 */

import { BaseMinigame } from '../game-engine.js';
import { gameRegistry } from '../game-registry.js';
import { perfManager } from '../performance.js';

const G11_FESTIVE_WORDS = new Set([
  'navidad', 'nieve', 'trineo', 'regalo', 'regalos', 'reno', 'renos', 'rodolfo',
  'santa', 'noel', 'duende', 'duendes', 'elfo', 'elfos', 'grinch', 'estrella',
  'arbol', 'pino', 'abeto', 'luces', 'guirnalda', 'bola', 'bolas', 'campana',
  'campanas', 'turron', 'polvoron', 'mazapan', 'roscon', 'galleta', 'galletas',
  'jengibre', 'chocolate', 'cacao', 'canela', 'chimenea', 'fuego', 'hogar',
  'calcetin', 'bota', 'lazo', 'muerdago', 'acebo', 'belen', 'pesebre', 'portal',
  'reyes', 'magos', 'camello', 'corona', 'oro', 'incienso', 'mirra', 'uvas',
  'nochebuena', 'nochevieja', 'invierno', 'hielo', 'frio', 'bufanda', 'gorro',
  'guantes', 'abrigo', 'muneco', 'frosty', 'villancico', 'zambomba', 'pandereta',
  'fiesta', 'alegria', 'paz', 'amor', 'familia', 'cena', 'brindis', 'sidra',
  'cava', 'carbon', 'leonida', 'vicefest', 'winterfest', 'espiritu', 'magia',
  'angel', 'angeles', 'pastor', 'pastores', 'vela', 'velas', 'copo', 'copos',
  'ventisca', 'polar', 'norte', 'taller', 'juguete', 'juguetes', 'saco', 'carta',
  'deseo', 'deseos', 'ilusion', 'cascabel', 'cascabeles', 'baston', 'caramelo',
  'esfera', 'esferas', 'brillo', 'neon', 'diciembre', 'enero', 'posada', 'pinata'
]);

const G11_SEEDS = ['NAVIDAD', 'ESTRELLA', 'TRINEO', 'REGALO', 'CAMPANA', 'CHIMENEA'];

export class Game11CadenaNavidena extends BaseMinigame {
  mount() {
    super.mount();
    this.targetStreak = 15;
    this.baseFuse = 14;
    this._resetState();
    this._buildUI();
    this._setupCanvas();
    this._bindEvents();
    this._syncChatContext();
    this.startLoop((dt) => this._tickAndRender(dt));
  }

  _resetState() {
    this.phase = 'playing'; // playing | won | lost
    const seed = G11_SEEDS[Math.floor(Math.random() * G11_SEEDS.length)];
    this.currentWord = seed;
    this.usedWords = new Set([seed.toLowerCase()]);
    this.chain = [{ word: seed, author: 'Inicio', color: '#ffe600', superLink: false }];
    this.streak = 0;
    this.score = 0;
    this.fuseMax = this.baseFuse;
    this.fuseLeft = this.baseFuse;
    this.sparks = [];
    this.playerScores = new Map();
    this.animTime = 0;
    this.pulse = 0;
  }

  _getRequiredLetter() {
    return this.currentWord[this.currentWord.length - 1];
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">⛓️ REGLAS</span>
          <span>Alcanza <strong>${this.targetStreak} eslabones</strong> sin que se apague la mecha: escribe en <strong>#imarixu</strong> una palabra que empiece por la <strong>última letra</strong> (+45) o una <strong>palabra navideña</strong> (+30). ¡Ambas a la vez = <strong>+90 Súper Enlace</strong>!</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">RACHA CADENA</span>
            <span class="chip-val green" data-role="streak">0 / ${this.targetStreak}</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">LETRA SIGUIENTE</span>
            <span class="chip-val gold" data-role="letter">${this._getRequiredLetter()}</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">PUNTOS</span>
            <span class="chip-val cyan" data-role="score">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">MECHA</span>
            <span class="chip-val pink" data-role="fuse">${this.baseFuse}s</span>
          </div>
        </div>

        <div class="ag-timer-bar"><div class="ag-timer-fill" data-role="fuse-fill"></div></div>

        <div class="ag-canvas-wrap ag-canvas-tall" data-role="canvas-wrap"></div>

        <div class="ag-status-line" data-role="status">⛓️ Palabra actual: ${this.currentWord} → Escribe algo que empiece por "${this._getRequiredLetter()}" o una palabra navideña.</div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-gold" data-role="btn-rescue"><span>✨</span> Eslabón Salvavidas</button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elStreak = q('streak');
    this.elLetter = q('letter');
    this.elScore = q('score');
    this.elFuse = q('fuse');
    this.elFuseFill = q('fuse-fill');
    this.elStatus = q('status');
    this.elLeaderboard = q('leaderboard');
    this.btnRescue = q('btn-rescue');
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
    const grad = g.createLinearGradient(0, 0, width, height);
    grad.addColorStop(0, '#120528');
    grad.addColorStop(0.5, '#1f093d');
    grad.addColorStop(1, '#080314');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);
    this._bgCache = bg;
  }

  _syncChatContext() {
    const req = this._getRequiredLetter().toLowerCase();
    const suggestions = Array.from(G11_FESTIVE_WORDS)
      .filter((w) => !this.usedWords.has(w) && w.startsWith(req))
      .slice(0, 4);
    const fallback = Array.from(G11_FESTIVE_WORDS)
      .filter((w) => !this.usedWords.has(w))
      .slice(0, 4);
    const kws = suggestions.length >= 2 ? suggestions : [...suggestions, ...fallback].slice(0, 5);

    this.updateChatContext({
      chatHint: `Encadena con "${this._getRequiredLetter()}" (de ${this.currentWord}) o aporta temática navideña.`,
      keywords: kws,
      simPhrases: kws
    });
  }

  _bindEvents() {
    this.scope.on(this.btnRescue, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      const req = this._getRequiredLetter().toLowerCase();
      const pick = Array.from(G11_FESTIVE_WORDS).find((w) => !this.usedWords.has(w) && w.startsWith(req))
        || Array.from(G11_FESTIVE_WORDS).find((w) => !this.usedWords.has(w));
      if (pick) {
        this._acceptWord(pick, 'Streamer', '#ffd700', null);
      }
    });

    this.scope.onChatEvent((payload) => {
      if (this.phase !== 'playing') return;
      const req = this._getRequiredLetter().toLowerCase();

      // Prefer a word in the message that chains by letter OR is festive & unused
      let chosen = null;
      let isChain = false;
      let isFestive = false;

      for (const w of payload.words) {
        if (w.length < 3 || this.usedWords.has(w)) continue;
        const c = w.startsWith(req);
        const f = G11_FESTIVE_WORDS.has(w);
        if (c && f) {
          chosen = w; isChain = true; isFestive = true; break;
        }
        if ((c || f) && !chosen) {
          chosen = w; isChain = c; isFestive = f;
        }
      }

      if (!chosen) return;
      this._acceptWord(chosen, payload.displayName, payload.userColor, payload, isChain, isFestive);
    });
  }

  _acceptWord(word, user, color, payload, forceChain = null, forceFestive = null) {
    const req = this._getRequiredLetter().toLowerCase();
    const isChain = forceChain !== null ? forceChain : word.startsWith(req);
    const isFestive = forceFestive !== null ? forceFestive : G11_FESTIVE_WORDS.has(word);
    const superLink = isChain && isFestive;

    this.usedWords.add(word);
    this.currentWord = word.toUpperCase();
    this.streak++;
    this.pulse = 1.0;

    // Reset fuse (gets tighter slightly as streak climbs)
    this.fuseMax = Math.max(8, this.baseFuse - Math.floor(this.streak / 4));
    this.fuseLeft = this.fuseMax;

    const pts = superLink ? 90 : (isChain ? 45 : 30);
    this.score += pts;
    const key = user.toLowerCase();
    const cur = this.playerScores.get(key) || { name: user, color: color || '#00f0ff', score: 0 };
    cur.score += pts;
    cur.name = user;
    this.playerScores.set(key, cur);

    this.chain.push({
      word: this.currentWord,
      author: user,
      color: superLink ? '#ffe600' : (isChain ? '#00f0ff' : '#ff007f'),
      superLink
    });
    if (this.chain.length > 7) this.chain.shift();

    this.audio.playTone(superLink ? 920 : (isChain ? 740 : 620), 'triangle', 0.09, 0, 0.3);
    this._spawnSparks(superLink ? '#ffe600' : '#00f0ff', superLink ? 18 : 10);

    if (payload) {
      this.markChatHit(payload, {
        matchedWords: [word],
        tag: superLink ? `🌟 SÚPER +${pts}` : (isChain ? `⛓️ CADENA +${pts}` : `🎄 TEMA +${pts}`),
        accent: superLink ? 'gold' : (isChain ? 'cyan' : 'pink')
      });
    }

    if (this.elStatus) {
      this.elStatus.textContent = `${superLink ? '🌟 ¡SÚPER ENLACE!' : '⛓️ ¡Enlazado!'} ${user}: "${this.currentWord}" (+${pts} pts) → Siguiente letra: "${this._getRequiredLetter()}"`;
    }

    this._syncChatContext();
    this._updateHUD();
    this._renderLeaderboard();

    if (this.streak >= this.targetStreak) {
      this._finishGame(true);
    }
  }

  _spawnSparks(color, count) {
    const { width, height } = this.canvasCtrl.getSize();
    const n = Math.max(4, Math.round(count * perfManager.getParticleScale()));
    for (let i = 0; i < n; i++) {
      if (this.sparks.length > 50) this.sparks.shift();
      const ang = Math.random() * Math.PI * 2;
      const spd = 60 + Math.random() * 140;
      this.sparks.push({
        x: width * 0.5,
        y: height * 0.42,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        color,
        life: 0.65,
        maxLife: 0.65
      });
    }
  }

  _updateHUD() {
    if (this.elStreak) this.elStreak.textContent = `${this.streak} / ${this.targetStreak}`;
    if (this.elLetter) this.elLetter.textContent = this._getRequiredLetter();
    if (this.elScore) this.elScore.textContent = String(this.score);
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score).slice(0, 4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">⛓️ Encadenadores: empieza por la letra dorada...</span>';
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
    const mvp = top ? top.name : 'Chat de #imarixu';
    if (won) {
      if (this.elStatus) this.elStatus.textContent = `🏆 ¡CADENA DE ${this.targetStreak} COMPLETADA! Puntos: ${this.score} · MVP: ${mvp}`;
      this.triggerVictory({ winner: mvp, score: this.score, avgSpeed: '0.8' });
    } else {
      this.audio.playWrong();
      if (this.elStatus) this.elStatus.textContent = `💥 ¡Se apagó la mecha en la racha ${this.streak}! Pulsa Reiniciar para intentarlo otra vez.`;
    }
  }

  _tickAndRender(dt) {
    this.animTime += dt;
    if (this.pulse > 0) this.pulse = Math.max(0, this.pulse - dt * 2.5);

    if (this.phase === 'playing') {
      this.fuseLeft = Math.max(0, this.fuseLeft - dt);
      const pct = (this.fuseLeft / this.fuseMax) * 100;
      if (this.elFuse) this.elFuse.textContent = `${this.fuseLeft.toFixed(1)}s`;
      if (this.elFuseFill) {
        this.elFuseFill.style.width = `${pct}%`;
        this.elFuseFill.classList.toggle('is-urgent', pct < 32);
      }
      if (this.fuseLeft <= 0) {
        this._finishGame(false);
      }
    }

    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    // Featured current word pill in center-top
    const cx = width * 0.5;
    const cy = height * 0.36;
    const scale = 1 + this.pulse * 0.08;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 12px "Rajdhani", sans-serif';
    ctx.fillStyle = '#9ddff5';
    ctx.fillText('PALABRA ACTUAL · ENCADENA CON LA ÚLTIMA LETRA', cx, cy - 52);

    const wW = Math.min(width - 48, Math.max(210, this.currentWord.length * 26 + 44)) * scale;
    const wH = 64 * scale;
    ctx.fillStyle = 'rgba(18, 7, 36, 0.92)';
    ctx.strokeStyle = '#ffe600';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(cx - wW * 0.5, cy - wH * 0.5, wW, wH, 16);
    ctx.fill();
    ctx.stroke();

    // Draw word with glowing last letter highlighted in gold
    const lead = this.currentWord.slice(0, -1);
    const last = this.currentWord.slice(-1);
    ctx.font = '700 32px "Luckiest Guy", sans-serif';
    const fullW = ctx.measureText(this.currentWord).width;
    const leadW = ctx.measureText(lead).width;
    const startX = cx - fullW * 0.5;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(lead, startX, cy + 2);
    ctx.fillStyle = '#ffe600';
    ctx.fillText(last, startX + leadW, cy + 2);

    // Draw chain links history along bottom rail
    const railY = height * 0.78;
    const count = this.chain.length;
    const step = Math.min(130, (width - 48) / Math.max(1, count));
    const railStart = cx - ((count - 1) * step) * 0.5;

    ctx.strokeStyle = 'rgba(0, 240, 255, 0.45)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    if (count > 1) {
      ctx.moveTo(railStart, railY);
      ctx.lineTo(railStart + (count - 1) * step, railY);
      ctx.stroke();
    }

    ctx.textAlign = 'center';
    for (let i = 0; i < count; i++) {
      const node = this.chain[i];
      const nx = railStart + i * step;
      const bob = Math.sin(this.animTime * 2.5 + i * 0.8) * 3;
      ctx.fillStyle = 'rgba(14, 6, 30, 0.95)';
      ctx.strokeStyle = node.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(nx - 46, railY - 18 + bob, 92, 36, 10);
      ctx.fill();
      ctx.stroke();

      ctx.font = '700 12px "Rajdhani", sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(node.word.slice(0, 10), nx, railY - 3 + bob);
      ctx.font = '600 10px "Rajdhani", sans-serif';
      ctx.fillStyle = node.color;
      ctx.fillText(node.author.slice(0, 11), nx, railY + 10 + bob);
    }

    // Sparks
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.life -= dt;
      if (s.life <= 0) {
        this.sparks.splice(i, 1);
        continue;
      }
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      ctx.globalAlpha = s.life / s.maxLife;
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(s.x, s.y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  reset() {
    this._resetState();
    this._syncChatContext();
    this._updateHUD();
    this._renderLeaderboard();
    if (this.elStatus) {
      this.elStatus.textContent = `⛓️ Nueva cadena: ${this.currentWord} → Empieza por "${this._getRequiredLetter()}" o aporta palabra navideña.`;
    }
  }
}

gameRegistry.register('game-11', Game11CadenaNavidena, {
  title: 'Cadena Navideña',
  subtitle: 'Racha Chat',
  icon: '⛓️',
  category: 'Palabras & Chat',
  accent: 'cyan',
  implemented: true,
  chatMode: 'Encadena la última letra o aporta palabras navideñas para mantener viva la racha',
  description: 'Cada palabra válida del chat encadena con la última letra o aporta temática festiva antes de que se apague la mecha.',
  chatHint: 'Escribe una palabra que empiece por la última letra dorada o una palabra navideña sin repetir.',
  keywords: ['duende', 'estrella', 'navidad', 'regalo', 'trineo'],
  instructions: [
    '<strong>Encadena o Aporta Temática:</strong> Escribe una palabra que empiece por la <strong>última letra</strong> (+45 pts) o una <strong>palabra navideña</strong> (+30 pts).',
    '<strong>Súper Enlace:</strong> Si cumple ambas condiciones a la vez suma <strong>+90 pts</strong>.',
    '<strong>Meta:</strong> Alcanza <strong>15 eslabones seguidos</strong> sin repetir palabras antes de que se agote la mecha.'
  ]
});
