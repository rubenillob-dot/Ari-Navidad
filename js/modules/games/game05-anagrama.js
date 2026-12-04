/**
 * Minijuego 05: Twitch Anagrama (Neon Letter Forge en Canvas 60 FPS)
 * ---------------------------------------------------------------------------
 * - Las palabras normales que llegan de #imarixu (sin comandos ! ni /)
 *   van encajando/descifrando piezas y letras de la palabra desordenada
 *   en el tablero Canvas (+15 pts por pieza), o resuelven el anagrama
 *   completo al instante (+100 pts + bonus de velocidad).
 */

import { BaseMinigame } from '../game-engine.js';
import { gameRegistry } from '../game-registry.js';
import { perfManager } from '../performance.js';

const G05_ANAGRAMS = [
  { word: 'RENO', hint: 'Cuadrúpedo volador que tira del trineo de Santa', aliases: ['el reno', 'renos'], sparks: ['reo', 'no', 'reno'] },
  { word: 'NIEVE', hint: 'Manto blanco helado que cae sobre Vice City', aliases: ['la nieve'], sparks: ['ve', 'ven', 'nieve'] },
  { word: 'TRINEO', hint: 'Vehículo mágico rojo que surca el cielo nocturno', aliases: ['el trineo'], sparks: ['tren', 'rio', 'trio', 'trineo'] },
  { word: 'TURRON', hint: 'Dulce clásico navideño de almendra y miel', aliases: ['el turron'], sparks: ['oro', 'ron', 'turron'] },
  { word: 'REGALO', hint: 'Paquete con lazo brillante bajo el árbol', aliases: ['el regalo', 'regalos'], sparks: ['algo', 'lago', 'regalo'] },
  { word: 'CAMPANAS', hint: 'Repican con alegría en los villancicos', aliases: ['campana', 'las campanas'], sparks: ['cama', 'pan', 'casa', 'campanas'] },
  { word: 'ESTRELLA', hint: 'Brilla en lo más alto del árbol de Navidad', aliases: ['la estrella'], sparks: ['tres', 'sal', 'estrella'] },
  { word: 'MUERDAGO', hint: 'Planta bajo la que es tradición darse un beso', aliases: ['el muerdago'], sparks: ['mar', 'dardo', 'muerdago'] },
  { word: 'BASTON', hint: 'Caramelo rayado blanco y rojo con forma curva', aliases: ['el baston'], sparks: ['son', 'bota', 'baston'] },
  { word: 'POLVORON', hint: 'Dulce de canela que se deshace al morderlo', aliases: ['el polvoron'], sparks: ['polvo', 'oro', 'polvoron'] },
  { word: 'CHIMENEA', hint: 'Por donde baja Papá Noel al salón', aliases: ['la chimenea'], sparks: ['cima', 'mina', 'chimenea'] },
  { word: 'ZAMBOMBA', hint: 'Instrumento tradicional navideño de percusión', aliases: ['la zambomba'], sparks: ['bomba', 'amo', 'zambomba'] },
  { word: 'BELEN', hint: 'Portal navideño con el pesebre y pastorcillos', aliases: ['el belen'], sparks: ['lee', 'ben', 'belen'] },
  { word: 'GUIRNALDA', hint: 'Cadena luminosa que decora paredes y árboles', aliases: ['la guirnalda'], sparks: ['guia', 'luna', 'guirnalda'] },
  { word: 'NOCHEBUENA', hint: 'Cena mágica del 24 de diciembre', aliases: ['la nochebuena'], sparks: ['noche', 'buena', 'nochebuena'] },
  { word: 'NOCHEVIEJA', hint: 'Fiesta del 31 de diciembre con las 12 uvas', aliases: ['la nochevieja'], sparks: ['noche', 'vieja', 'nochevieja'] },
  { word: 'MAZAPAN', hint: 'Figurita horneada de almendra molida y azúcar', aliases: ['el mazapan'], sparks: ['pan', 'mapa', 'mazapan'] },
  { word: 'VICECITY', hint: 'Metrópolis de neones, palmeras y fiesta en Leonida', aliases: ['vice city', 'leonida'], sparks: ['vice', 'city', 'vicecity'] },
  { word: 'CHOCOLATE', hint: 'Bebida caliente perfecta junto a la chimenea', aliases: ['el chocolate'], sparks: ['coco', 'cola', 'chocolate'] },
  { word: 'VILLANCICO', hint: 'Canción alegre cantada en familia en Navidad', aliases: ['el villancico'], sparks: ['villa', 'canto', 'villancico'] }
];

export class Game05TwitchAnagrama extends BaseMinigame {
  mount() {
    super.mount();
    this.totalRounds = 12;
    this.roundDuration = 22;
    this._resetState();
    this._buildUI();
    this._setupCanvas();
    this._bindEvents();
    this._startRound(0);
    this.startLoop((dt) => this._tickAndRender(dt));
  }

  _resetState() {
    this.deck = [...G05_ANAGRAMS].sort(() => Math.random() - 0.5).slice(0, this.totalRounds);
    this.roundIdx = 0;
    this.solvedCount = 0;
    this.forgedPieces = 0;
    this.totalScore = 0;
    this.timeLeft = this.roundDuration;
    this.phase = 'playing';
    this.tiles = []; // { id, char, targetIdx, solved, x, y, tx, ty, color }
    this.beams = [];
    this.playerScores = new Map();
    this.animTime = 0;
    this._nextTimer = null;
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">🔤 REGLAS</span>
          <span>Escribe palabras en <strong>#imarixu</strong> (sin comandos): cualquier palabra con letras compatibles <strong>forja y encaja piezas</strong> del anagrama (<strong>+15 pts/pieza</strong>), y la palabra exacta resuelve la ronda (<strong>+100 pts</strong>).</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">ANAGRAMA</span>
            <span class="chip-val cyan" data-role="round">1 / ${this.totalRounds}</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">RESUELTOS</span>
            <span class="chip-val green" data-role="solved">0 / ${this.totalRounds}</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">PIEZAS FORJADAS</span>
            <span class="chip-val pink" data-role="pieces">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">PUNTOS</span>
            <span class="chip-val gold" data-role="score">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">TIEMPO</span>
            <span class="chip-val pink" data-role="timer">${this.roundDuration}s</span>
          </div>
        </div>

        <div class="ag-timer-bar"><div class="ag-timer-fill" data-role="timer-fill"></div></div>

        <div class="ag-canvas-wrap ag-canvas-tall" data-role="canvas-wrap"></div>

        <div class="ag-song-board ag-compact-board">
          <div class="ag-board-meta">
            <span class="ag-pill-pink" data-role="len-pill">🔤 6 LETRAS</span>
            <span class="ag-pill-gold" data-role="hint-pill">💡 Pista</span>
          </div>
          <div class="ag-status-line" data-role="status">🔤 ¡Escribe palabras en #imarixu para forjar piezas o descifra el anagrama!</div>
        </div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-purple" data-role="btn-shuffle"><span>🔀</span> Mezclar</button>
            <button type="button" class="fn-btn fn-btn-cyan" data-role="btn-forge"><span>✨</span> Forjar Pieza</button>
            <button type="button" class="fn-btn fn-btn-gold" data-role="btn-next"><span>⏭</span> Siguiente</button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elRound = q('round');
    this.elSolved = q('solved');
    this.elPieces = q('pieces');
    this.elScore = q('score');
    this.elTimer = q('timer');
    this.elTimerFill = q('timer-fill');
    this.elLen = q('len-pill');
    this.elHint = q('hint-pill');
    this.elStatus = q('status');
    this.elLeaderboard = q('leaderboard');
    this.btnShuffle = q('btn-shuffle');
    this.btnForge = q('btn-forge');
    this.btnNext = q('btn-next');
  }

  _setupCanvas() {
    const wrap = this.container.querySelector('[data-role="canvas-wrap"]');
    this._bgCache = null;
    this.canvasCtrl = this.createResponsiveCanvas(wrap, {
      minHeight: 270,
      alpha: false,
      onResize: ({ width, height }) => {
        this._bakeBg(width, height);
        this._layoutTiles();
      }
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
    grad.addColorStop(0, '#16062c');
    grad.addColorStop(0.55, '#240b40');
    grad.addColorStop(1, '#090314');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);

    // Subtle divider between Scrambled Pool (top) and Solved Forge (bottom)
    const midY = height * 0.5;
    g.strokeStyle = 'rgba(0, 240, 255, 0.22)';
    g.setLineDash([8, 8]);
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(24, midY);
    g.lineTo(width - 24, midY);
    g.stroke();
    g.setLineDash([]);

    this._bgCache = bg;
  }

  _bindEvents() {
    this.scope.on(this.btnShuffle, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      this._shuffleUnsolvedTiles();
    });

    this.scope.on(this.btnForge, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      const locked = this.tiles.find((t) => !t.solved);
      if (locked) {
        this._snapTile(locked, '#00f0ff');
        this._checkCooperativeComplete();
      }
    });

    this.scope.on(this.btnNext, 'click', () => {
      this.audio.playClick();
      this._advanceRound();
    });

    this.scope.onChatEvent((payload) => {
      if (this.phase !== 'playing') return;
      this._handleChatWord(payload);
    });
  }

  _startRound(idx) {
    this.scope.clearTimeout(this._nextTimer);
    if (idx >= this.deck.length) {
      this._finishGame();
      return;
    }

    this.roundIdx = idx;
    this.currentItem = this.deck[idx];
    this.phase = 'playing';
    this.timeLeft = this.roundDuration;
    this.beams = [];

    const chars = Array.from(this.currentItem.word);
    const shuffledOrder = chars.map((_, i) => i);
    // Guarantee scrambled order differs from solved order
    for (let attempt = 0; attempt < 6; attempt++) {
      shuffledOrder.sort(() => Math.random() - 0.5);
      if (shuffledOrder.some((v, i) => v !== i)) break;
    }

    this.tiles = chars.map((char, targetIdx) => ({
      char,
      targetIdx,
      poolSlot: shuffledOrder.indexOf(targetIdx),
      solved: false,
      x: 100,
      y: 60,
      tx: 100,
      ty: 60,
      flash: 0
    }));

    this._layoutTiles(true);

    this.updateChatContext({
      chatHint: `Escribe palabras con estas letras (${this.currentItem.sparks.slice(0, 2).join(', ')}) para encajar piezas o resuelve el anagrama.`,
      keywords: this.currentItem.sparks.slice(0, 3),
      simPhrases: [...this.currentItem.sparks, this.currentItem.word.toLowerCase()]
    });

    if (this.elLen) this.elLen.textContent = `🔤 ${chars.length} LETRAS`;
    if (this.elHint) this.elHint.textContent = `💡 ${this.currentItem.hint}`;
    if (this.elStatus) this.elStatus.textContent = '🔤 ¡Escribe palabras en el chat para encajar letras o descifra la palabra completa!';
    this._updateHUD();
    this._renderLeaderboard();
  }

  _layoutTiles(snapInstant = false) {
    if (!this.canvasCtrl || this.tiles.length === 0) return;
    const { width, height } = this.canvasCtrl.getSize();
    const n = this.tiles.length;
    const maxTileW = Math.min(54, Math.floor((width - 56) / Math.max(4, n) - 8));
    this.tileSize = Math.max(32, maxTileW);
    const gap = 8;
    const totalW = n * this.tileSize + (n - 1) * gap;
    const startX = (width - totalW) * 0.5 + this.tileSize * 0.5;
    const poolY = height * 0.27;
    const forgeY = height * 0.74;

    this.forgeSlots = [];
    for (let i = 0; i < n; i++) {
      this.forgeSlots.push({ x: startX + i * (this.tileSize + gap), y: forgeY });
    }

    this.tiles.forEach((t) => {
      if (t.solved) {
        t.tx = startX + t.targetIdx * (this.tileSize + gap);
        t.ty = forgeY;
      } else {
        t.tx = startX + t.poolSlot * (this.tileSize + gap);
        t.ty = poolY;
      }
      if (snapInstant) {
        t.x = t.tx;
        t.y = t.ty;
      }
    });
  }

  _shuffleUnsolvedTiles() {
    const unsolved = this.tiles.filter((t) => !t.solved);
    const slots = unsolved.map((t) => t.poolSlot).sort(() => Math.random() - 0.5);
    unsolved.forEach((t, i) => { t.poolSlot = slots[i]; });
    this._layoutTiles(false);
  }

  _handleChatWord(payload) {
    const item = this.currentItem;
    if (!item) return;

    const targetNorm = this.chat.normalizeText(item.word);
    const validAnswers = [targetNorm, ...(item.aliases || []).map((a) => this.chat.normalizeText(a))];

    // 1. Exact solved anagram!
    if (validAnswers.includes(payload.compactText) || payload.words.some((w) => validAnswers.includes(w))) {
      const bonus = Math.round(this.timeLeft * 2);
      const pts = 100 + bonus;
      this.tiles.forEach((t) => {
        if (!t.solved) this._snapTile(t, '#ffe600');
      });
      this._awardPoints(payload.displayName, payload.userColor, pts);
      this.markChatHit(payload, {
        matchedWords: payload.words.slice(0, 2),
        tag: `⚡ RESUELTO +${pts}`,
        accent: 'gold'
      });
      this._completeRound(true, `⚡ ¡${payload.displayName} descifró "${item.word}" (+${pts} pts)!`);
      return;
    }

    // 2. Progressive piece forging: match letters from chat word into unsolved slots (max 2 per message)
    const candidate = payload.primaryWord.toUpperCase();
    if (candidate.length < 2) return;

    const forgedNow = [];
    const availableChars = Array.from(candidate);

    // First pass: exact positional matches with unsolved slots
    for (let i = 0; i < this.tiles.length && forgedNow.length < 2; i++) {
      const t = this.tiles[i];
      if (!t.solved && candidate[i] === t.char) {
        this._snapTile(t, '#00f0ff');
        forgedNow.push(t.char);
        const removeIdx = availableChars.indexOf(t.char);
        if (removeIdx !== -1) availableChars.splice(removeIdx, 1);
      }
    }

    // Second pass: shared letter pieces (requires at least 2 letters matching the word to avoid random noise)
    if (forgedNow.length === 0) {
      const unsolved = this.tiles.filter((t) => !t.solved);
      const matchedTiles = [];
      const tempChars = [...availableChars];
      for (const t of unsolved) {
        const idx = tempChars.indexOf(t.char);
        if (idx !== -1) {
          matchedTiles.push(t);
          tempChars.splice(idx, 1);
        }
      }
      if (matchedTiles.length >= 2) {
        const pickCount = Math.min(2, matchedTiles.length);
        for (let k = 0; k < pickCount; k++) {
          this._snapTile(matchedTiles[k], '#ff007f');
          forgedNow.push(matchedTiles[k].char);
        }
      }
    }

    if (forgedNow.length > 0) {
      const pts = forgedNow.length * 15;
      this._awardPoints(payload.displayName, payload.userColor, pts);
      this.audio.playTone(700 + forgedNow.length * 90, 'triangle', 0.08, 0, 0.28);
      this.markChatHit(payload, {
        matchedWords: [payload.primaryWord],
        tag: `🔤 +${forgedNow.length} PIEZA${forgedNow.length > 1 ? 'S' : ''}`,
        accent: 'cyan'
      });
      if (this.elStatus) {
        this.elStatus.textContent = `✨ ${payload.displayName} forjó [${forgedNow.join(', ')}] usando "${payload.primaryWord}" (+${pts} pts)!`;
      }
      this._updateHUD();
      this._renderLeaderboard();
      this._checkCooperativeComplete();
    }
  }

  _snapTile(tile, beamColor) {
    const startX = tile.x;
    const startY = tile.y;
    tile.solved = true;
    tile.flash = 0.5;
    this.forgedPieces++;
    this._layoutTiles(false);
    this.beams.push({
      x1: startX,
      y1: startY,
      x2: tile.tx,
      y2: tile.ty,
      color: beamColor,
      life: 0.45,
      maxLife: 0.45
    });
    if (this.beams.length > (perfManager.isFluid() ? 6 : 16)) this.beams.shift();
  }

  _checkCooperativeComplete() {
    if (this.phase !== 'playing') return;
    if (this.tiles.every((t) => t.solved)) {
      this._completeRound(true, `🎉 ¡El chat forjó todas las piezas de "${this.currentItem.word}"!`);
    }
  }

  _completeRound(solved, msg) {
    if (this.phase !== 'playing') return;
    this.phase = 'revealed';
    this.tiles.forEach((t) => { t.solved = true; });
    this._layoutTiles(false);

    if (solved) {
      this.solvedCount++;
      this.audio.playCorrect();
      this.confetti.blast(55);
    } else {
      this.audio.playWrong();
    }

    if (this.elStatus) this.elStatus.textContent = msg;
    this._updateHUD();
    this._renderLeaderboard();

    this._nextTimer = this.scope.setTimeout(() => this._advanceRound(), 2500);
  }

  _advanceRound() {
    this.scope.clearTimeout(this._nextTimer);
    if (this.roundIdx + 1 >= this.deck.length) {
      this._finishGame();
    } else {
      this._startRound(this.roundIdx + 1);
    }
  }

  _finishGame() {
    this.phase = 'finished';
    const top = this._getTopPlayers(1)[0];
    const mvp = top ? top.name : 'Chat de #imarixu';
    if (this.elStatus) {
      this.elStatus.textContent = `🔤 ¡Showdown finalizado! ${this.solvedCount}/${this.totalRounds} anagramas · MVP: ${mvp} (${this.totalScore} pts)`;
    }
    if (this.solvedCount >= Math.ceil(this.totalRounds * 0.45)) {
      this.triggerVictory({ winner: mvp, score: this.solvedCount, avgSpeed: '0.9' });
    }
  }

  _awardPoints(name, color, pts) {
    this.totalScore += pts;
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
    if (this.elRound) this.elRound.textContent = `${this.roundIdx + 1} / ${this.totalRounds}`;
    if (this.elSolved) this.elSolved.textContent = `${this.solvedCount} / ${this.totalRounds}`;
    if (this.elPieces) this.elPieces.textContent = String(this.forgedPieces);
    if (this.elScore) this.elScore.textContent = String(this.totalScore);
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = this._getTopPlayers(4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">🔤 Marcador: ¡escribe palabras para encajar piezas!</span>';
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

  _tickAndRender(dt) {
    this.animTime += dt;
    if (this.phase === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      const pct = (this.timeLeft / this.roundDuration) * 100;
      if (this.elTimer) this.elTimer.textContent = `${Math.ceil(this.timeLeft)}s`;
      if (this.elTimerFill) {
        this.elTimerFill.style.width = `${pct}%`;
        this.elTimerFill.classList.toggle('is-urgent', pct < 28);
      }
      if (this.timeLeft <= 0) {
        this._completeRound(false, `⏰ ¡Tiempo agotado! La palabra era "${this.currentItem.word}".`);
      }
    }

    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    // Section captions on Canvas
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 11px "Rajdhani", sans-serif';
    ctx.fillStyle = '#9db4db';
    ctx.fillText('LETRAS DESORDENADAS', width * 0.5, 22);
    ctx.fillStyle = '#ffe600';
    ctx.fillText('FORJA DE SOLUCIÓN (EL CHAT ENCAJA PIEZAS)', width * 0.5, height * 0.5 + 18);

    const s = this.tileSize || 46;
    const half = s * 0.5;

    // Draw empty target forge slots
    if (this.forgeSlots) {
      for (let i = 0; i < this.forgeSlots.length; i++) {
        const slot = this.forgeSlots[i];
        ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
        ctx.strokeStyle = 'rgba(0, 240, 255, 0.35)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(slot.x - half, slot.y - half, s, s, 10);
        ctx.fill();
        ctx.stroke();
      }
    }

    // Draw neon forging beams
    for (let i = this.beams.length - 1; i >= 0; i--) {
      const b = this.beams[i];
      b.life -= dt;
      if (b.life <= 0) {
        this.beams.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = b.life / b.maxLife;
      ctx.strokeStyle = b.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(b.x1, b.y1);
      ctx.lineTo(b.x2, b.y2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Interpolate and draw animated neon letter tiles
    const lerp = Math.min(1, dt * 11);
    ctx.font = `700 ${Math.round(s * 0.54)}px "Luckiest Guy", sans-serif`;
    for (let i = 0; i < this.tiles.length; i++) {
      const t = this.tiles[i];
      t.x += (t.tx - t.x) * lerp;
      t.y += (t.ty - t.y) * lerp;
      if (t.flash > 0) t.flash = Math.max(0, t.flash - dt);

      const bob = t.solved ? 0 : Math.sin(this.animTime * 3 + i * 0.7) * 3.5;
      const drawY = t.y + bob;

      ctx.fillStyle = t.solved
        ? (t.flash > 0 ? 'rgba(255, 230, 0, 0.9)' : 'rgba(0, 230, 118, 0.28)')
        : 'rgba(255, 0, 127, 0.28)';
      ctx.strokeStyle = t.solved ? '#00e676' : '#ffe600';
      ctx.lineWidth = t.solved ? 2.6 : 2.2;
      ctx.beginPath();
      ctx.roundRect(t.x - half, drawY - half, s, s, 10);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.fillText(t.char, t.x, drawY + 2);
    }
  }

  reset() {
    this.scope.clearTimeout(this._nextTimer);
    this._resetState();
    this._startRound(0);
  }
}

gameRegistry.register('game-05', Game05TwitchAnagrama, {
  implemented: true,
  description: 'Las palabras del chat forjan y encajan letras en el tablero Canvas hasta descifrar el anagrama navideño.',
  chatHint: 'Escribe palabras con las letras del tablero para encajar piezas (+15/pieza) o resuelve el anagrama (+100).',
  instructions: [
    '<strong>Forja Piezas con Palabras:</strong> Cualquier palabra normal de <strong>#imarixu</strong> que comparta letras con la solución encaja piezas en la forja Canvas (+15 pts/pieza).',
    '<strong>Descifra el Anagrama:</strong> Escribir la palabra exacta encaja todas las piezas de golpe y otorga <strong>+100 pts + bonus rapidez</strong>.',
    '<strong>Controles Rápidos:</strong> Usa <em>Mezclar</em>, <em>Forjar Pieza</em>, <em>Reiniciar</em> o vuelve al Lobby en un clic.'
  ]
});
