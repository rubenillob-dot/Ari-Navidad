/**
 * Minijuego 02: Karaoke Navideño Vice City (Chat-Powered Lyric Stage)
 * ---------------------------------------------------------------------------
 * Basado en las 20 canciones navideñas de canciones_navidad.txt.
 * - Las palabras escritas en #imarixu (sin comandos ! ni /) van rellenando
 *   palabras clave de la estrofa, subiendo el Combo y disparando focos/ondas
 *   en el escenario Canvas 60 FPS, hasta completar la palabra final oculta!
 */

import { BaseMinigame } from '../game-engine.js';
import { gameRegistry } from '../game-registry.js';
import { perfManager } from '../performance.js';

const G02_CHEER_WORDS = new Set([
  'fuego', 'temazo', 'bravo', 'cantar', 'ole', 'aplauso', 'bis', 'fiesta', 'vamos', 'genial', 'navidad'
]);

const G02_KARAOKE_TRACKS = [
  {
    song: 'Campana sobre Campana',
    melodyId: 'campana',
    lyric: 'Campana sobre campana, y sobre campana ____',
    fillWords: ['campana', 'sobre'],
    target: 'una',
    aliases: ['una', '1']
  },
  {
    song: 'Feliz Navidad',
    melodyId: 'feliz_navidad',
    lyric: 'Feliz Navidad, próspero año y ____',
    fillWords: ['feliz', 'navidad', 'prospero', 'ano'],
    target: 'felicidad',
    aliases: ['felicidad']
  },
  {
    song: 'Noche de Paz',
    melodyId: 'noche_de_paz',
    lyric: 'Noche de paz, noche de amor, todo duerme en ____',
    fillWords: ['noche', 'paz', 'amor', 'duerme'],
    target: 'derredor',
    aliases: ['derredor', 'alrededor']
  },
  {
    song: 'Los Peces en el Río',
    melodyId: 'peces_rio',
    lyric: 'Pero mira cómo beben los peces en el ____',
    fillWords: ['mira', 'beben', 'peces'],
    target: 'río',
    aliases: ['rio', 'río']
  },
  {
    song: 'We Wish You a Merry Christmas',
    melodyId: 'merry_christmas',
    lyric: 'We wish you a merry Christmas and a happy new ____',
    fillWords: ['wish', 'merry', 'christmas', 'happy', 'new'],
    target: 'year',
    aliases: ['year', 'ano']
  },
  {
    song: 'Mi Burrito Sabanero',
    melodyId: 'burrito',
    lyric: 'Con mi burrito sabanero voy camino de ____',
    fillWords: ['burrito', 'sabanero', 'camino'],
    target: 'Belén',
    aliases: ['belen', 'belén']
  },
  {
    song: 'Rudolph the Red-Nosed Reindeer',
    melodyId: 'rudolph',
    lyric: 'Rudolph the red-nosed reindeer had a very shiny ____',
    fillWords: ['rudolph', 'reindeer', 'shiny'],
    target: 'nose',
    aliases: ['nose', 'nariz']
  },
  {
    song: 'El Tamborilero',
    melodyId: 'tamborilero',
    lyric: 'El camino que lleva a Belén baja hasta el valle que la nieve ____',
    fillWords: ['camino', 'belen', 'valle', 'nieve'],
    target: 'cubrió',
    aliases: ['cubrio', 'cubrió']
  },
  {
    song: 'Blanca Navidad',
    melodyId: 'blanca_navidad',
    lyric: 'Oh, blanca Navidad, sueño y con la nieve alrededor, blanca es mi ____',
    fillWords: ['blanca', 'navidad', 'sueno', 'nieve'],
    target: 'ilusión',
    aliases: ['ilusion', 'ilusión']
  },
  {
    song: 'Silent Night',
    melodyId: 'noche_de_paz',
    lyric: 'Silent night, holy night, all is calm, all is ____',
    fillWords: ['silent', 'night', 'holy', 'calm'],
    target: 'bright',
    aliases: ['bright']
  },
  {
    song: 'Santa Claus Is Coming to Town',
    melodyId: 'santa_claus',
    lyric: 'You better watch out, you better not cry, I am telling you ____',
    fillWords: ['watch', 'out', 'cry', 'santa'],
    target: 'why',
    aliases: ['why']
  },
  {
    song: 'Ay del Chiquirritín',
    melodyId: 'chiquirritin',
    lyric: 'Ay del chiquirritín, metidito entre pajas, queridito del ____',
    fillWords: ['chiquirritin', 'pajas', 'queridito'],
    target: 'alma',
    aliases: ['alma']
  },
  {
    song: 'All I Want for Christmas Is You',
    melodyId: 'all_i_want',
    lyric: 'All I want for Christmas is ____',
    fillWords: ['want', 'christmas', 'all'],
    target: 'you',
    aliases: ['you', 'tu']
  },
  {
    song: 'Jingle Bells',
    melodyId: 'jingle_bells',
    lyric: 'Oh what fun it is to ride in a one-horse open ____',
    fillWords: ['fun', 'ride', 'open', 'jingle'],
    target: 'sleigh',
    aliases: ['sleigh', 'way', 'trineo']
  },
  {
    song: 'Last Christmas',
    melodyId: 'last_christmas',
    lyric: 'Last Christmas I gave you my ____',
    fillWords: ['last', 'christmas', 'gave'],
    target: 'heart',
    aliases: ['heart', 'corazon']
  },
  {
    song: 'La Marimorena',
    melodyId: 'marimorena',
    lyric: 'Ande, ande, ande la Marimorena, ande, ande, ande que es la ____',
    fillWords: ['ande', 'marimorena'],
    target: 'Nochebuena',
    aliases: ['nochebuena']
  },
  {
    song: 'Frosty the Snowman',
    melodyId: 'frosty',
    lyric: 'Frosty the Snowman was a jolly happy ____',
    fillWords: ['frosty', 'snowman', 'jolly', 'happy'],
    target: 'soul',
    aliases: ['soul', 'nose']
  },
  {
    song: 'Let It Snow',
    melodyId: 'let_it_snow',
    lyric: 'Let it snow, let it snow, let it ____',
    fillWords: ['let', 'nieve'],
    target: 'snow',
    aliases: ['snow', 'nieve']
  },
  {
    song: 'Hacia Belén va una Burra',
    melodyId: 'burra_belen',
    lyric: 'Hacia Belén va una burra, rin, rin, yo me remendaba, yo me ____',
    fillWords: ['belen', 'burra', 'rin'],
    target: 'remendé',
    aliases: ['remende', 'remendé']
  },
  {
    song: 'Jingle Bell Rock',
    melodyId: 'jingle_bell_rock',
    lyric: 'Jingle bell, jingle bell, jingle bell ____',
    fillWords: ['jingle', 'bell'],
    target: 'rock',
    aliases: ['rock']
  }
];

export class Game02KaraokeNavideno extends BaseMinigame {
  mount() {
    super.mount();
    this.totalRounds = 12;
    this.roundDuration = 20;
    this._resetState();
    this._buildUI();
    this._setupCanvas();
    this._bindEvents();
    this._startRound(0);
    this.startLoop((dt) => this._tickAndRender(dt));
  }

  _resetState() {
    this.tracks = [...G02_KARAOKE_TRACKS].sort(() => Math.random() - 0.5).slice(0, this.totalRounds);
    this.roundIdx = 0;
    this.completedRounds = 0;
    this.totalScore = 0;
    this.combo = 1;
    this.hype = 25; // 0..100
    this.timeLeft = this.roundDuration;
    this.phase = 'playing';
    this.litFillWords = new Set();
    this.revealedClimaxLetters = 0;
    this.playerScores = new Map();
    this.stageBeams = [];
    this.floatingWords = [];
    this.stageTime = 0;
    this._nextTimer = null;
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">🎤 REGLAS</span>
          <span>Canta desde <strong>#imarixu</strong>: escribe palabras de la letra para <strong>encender la estrofa y subir Combo</strong> (+25 pts), anima con <em>fuego/temazo/bravo</em> (+10) o completa la <strong>palabra final</strong> (+100 × Combo).</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">ESTROFA</span>
            <span class="chip-val cyan" data-role="round">1 / ${this.totalRounds}</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">COMBO SHOW</span>
            <span class="chip-val pink" data-role="combo">x1</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">HYPE ESCENARIO</span>
            <span class="chip-val green" data-role="hype">25%</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">PUNTUACIÓN</span>
            <span class="chip-val gold" data-role="score">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">TIEMPO</span>
            <span class="chip-val pink" data-role="timer">${this.roundDuration}s</span>
          </div>
        </div>

        <div class="ag-timer-bar"><div class="ag-timer-fill" data-role="timer-fill"></div></div>

        <div class="ag-canvas-wrap ag-canvas-compact" data-role="canvas-wrap"></div>

        <div class="ag-karaoke-stage-card">
          <div class="ag-board-meta">
            <span class="ag-pill-pink" data-role="song-title">🎵 Canción</span>
            <span class="ag-pill-cyan" data-role="chorus-progress">✨ Palabras encendidas: 0</span>
          </div>
          <div class="ag-karaoke-lyric" data-role="lyric-box"></div>
          <div class="ag-status-line" data-role="status">🎤 ¡Canta escribiendo palabras de la letra en #imarixu!</div>
        </div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-pink" data-role="btn-melody"><span>🔊</span> Melodía</button>
            <button type="button" class="fn-btn fn-btn-cyan" data-role="btn-hint"><span>✨</span> Pista Palabra</button>
            <button type="button" class="fn-btn fn-btn-gold" data-role="btn-next"><span>⏭</span> Siguiente</button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elRound = q('round');
    this.elCombo = q('combo');
    this.elHype = q('hype');
    this.elScore = q('score');
    this.elTimer = q('timer');
    this.elTimerFill = q('timer-fill');
    this.elSongTitle = q('song-title');
    this.elChorusProgress = q('chorus-progress');
    this.elLyric = q('lyric-box');
    this.elStatus = q('status');
    this.elLeaderboard = q('leaderboard');
    this.btnMelody = q('btn-melody');
    this.btnHint = q('btn-hint');
    this.btnNext = q('btn-next');
  }

  _setupCanvas() {
    const wrap = this.container.querySelector('[data-role="canvas-wrap"]');
    this._bgCache = null;
    this.canvasCtrl = this.createResponsiveCanvas(wrap, {
      minHeight: 195,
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
    grad.addColorStop(0, '#14042c');
    grad.addColorStop(0.65, '#250a44');
    grad.addColorStop(1, '#090315');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);

    // Stage floor reflection line
    g.fillStyle = 'rgba(255, 0, 127, 0.14)';
    g.fillRect(0, height - 30, width, 30);
    g.fillStyle = 'rgba(0, 240, 255, 0.35)';
    g.fillRect(0, height - 30, width, 2);
    this._bgCache = bg;
  }

  _bindEvents() {
    this.scope.on(this.btnMelody, 'click', () => {
      this.audio.playClick();
      if (this.currentTrack) {
        this.audio.playCarolMelody(this.currentTrack.melodyId);
      }
    });

    this.scope.on(this.btnHint, 'click', () => {
      if (this.phase !== 'playing' || !this.currentTrack) return;
      this.audio.playClick();
      this.revealedClimaxLetters = Math.min(this.currentTrack.target.length - 1, this.revealedClimaxLetters + 1);
      this._renderLyric(false);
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
    this.audio.stopMelody();
    if (idx >= this.tracks.length) {
      this._finishGame();
      return;
    }

    this.roundIdx = idx;
    this.currentTrack = this.tracks[idx];
    this.phase = 'playing';
    this.timeLeft = this.roundDuration;
    this.litFillWords.clear();
    this.revealedClimaxLetters = 1;

    const previewKeywords = [
      ...this.currentTrack.fillWords.slice(0, 3),
      'temazo',
      'fuego'
    ];
    this.updateChatContext({
      chatHint: `Canta "${this.currentTrack.song}": escribe palabras de la estrofa o la palabra oculta final.`,
      keywords: previewKeywords,
      simPhrases: [
        ...this.currentTrack.fillWords,
        this.currentTrack.target,
        'temazo',
        'fuego',
        'bravo'
      ]
    });

    if (this.elSongTitle) this.elSongTitle.textContent = `🎵 ${this.currentTrack.song}`;
    if (this.elStatus) this.elStatus.textContent = '🎤 ¡Enciende las palabras del verso y clava la palabra final!';
    this._renderLyric(false);
    this._updateHUD();
    this._renderLeaderboard();
    this.audio.playCarolMelody(this.currentTrack.melodyId);
  }

  _handleChatWord(payload) {
    const track = this.currentTrack;
    if (!track) return;

    const validTargets = [track.target, ...(track.aliases || [])].map((t) => this.chat.normalizeWord(t));

    // 1. Check climax missing word match!
    const climaxHit = payload.words.find((w) => validTargets.includes(w)) || (validTargets.includes(payload.compactText) ? payload.compactText : null);
    if (climaxHit) {
      const pts = 100 * this.combo;
      this.hype = Math.min(100, this.hype + 22);
      this.combo = Math.min(5, this.combo + 1);
      this._awardPoints(payload.displayName, payload.userColor, pts);
      this.markChatHit(payload, {
        matchedWords: [climaxHit],
        tag: `🎤 CLÍMAX +${pts}`,
        accent: 'gold'
      });
      this._spawnStageBurst(`🎤 ${track.target.toUpperCase()}!`, '#ffe600', true);
      this._completeRound(true, `🌟 ¡${payload.displayName} clavó "${track.target.toUpperCase()}" (+${pts} pts · Combo x${this.combo})!`);
      return;
    }

    // 2. Check interactive lyric fill words!
    const matchedFill = payload.words.filter((w) => track.fillWords.includes(w));
    if (matchedFill.length > 0) {
      let newlyLit = 0;
      matchedFill.forEach((w) => {
        if (!this.litFillWords.has(w)) {
          this.litFillWords.add(w);
          newlyLit++;
        }
      });

      const pts = newlyLit > 0 ? 25 * newlyLit : 10;
      if (newlyLit > 0) {
        this.combo = Math.min(5, this.combo + 1);
        this.hype = Math.min(100, this.hype + 14);
        // Unlock a bonus letter on the climax word when all fill words are lit!
        if (this.litFillWords.size >= track.fillWords.length) {
          this.revealedClimaxLetters = Math.min(track.target.length - 1, this.revealedClimaxLetters + 1);
        }
      } else {
        this.hype = Math.min(100, this.hype + 5);
      }

      this._awardPoints(payload.displayName, payload.userColor, pts);
      this.audio.playTone(720, 'triangle', 0.08, 0, 0.3);
      this.markChatHit(payload, {
        matchedWords: matchedFill,
        tag: `🎶 CORO +${pts}`,
        accent: 'cyan'
      });
      this._spawnStageBurst(`🎶 ${matchedFill[0].toUpperCase()}`, '#00f0ff', false);
      this._renderLyric(false);
      this._updateHUD();
      this._renderLeaderboard();
      return;
    }

    // 3. Cheer / Hype words boost stage visuals & score
    const cheerHit = payload.words.find((w) => G02_CHEER_WORDS.has(w));
    if (cheerHit) {
      const pts = 10;
      this.hype = Math.min(100, this.hype + 8);
      this._awardPoints(payload.displayName, payload.userColor, pts);
      this.audio.playTone(580, 'sine', 0.06, 0, 0.2);
      this.markChatHit(payload, {
        matchedWords: [cheerHit],
        tag: `🔥 HYPE +${pts}`,
        accent: 'pink'
      });
      this._spawnStageBurst(`🔥 ${cheerHit.toUpperCase()}`, '#ff007f', false);
      this._updateHUD();
      this._renderLeaderboard();
    }
  }

  _completeRound(solved, statusMsg) {
    if (this.phase !== 'playing') return;
    this.phase = 'revealed';
    this.audio.stopMelody();

    if (solved) {
      this.completedRounds++;
      this.audio.playCorrect();
      this.confetti.blast(55);
    } else {
      this.combo = 1;
      this.audio.playWrong();
    }

    if (this.elStatus) this.elStatus.textContent = statusMsg;
    this._renderLyric(true);
    this._updateHUD();
    this._renderLeaderboard();

    this._nextTimer = this.scope.setTimeout(() => {
      this._advanceRound();
    }, 2600);
  }

  _advanceRound() {
    this.scope.clearTimeout(this._nextTimer);
    if (this.roundIdx + 1 >= this.tracks.length) {
      this._finishGame();
    } else {
      this._startRound(this.roundIdx + 1);
    }
  }

  _finishGame() {
    this.phase = 'finished';
    this.audio.stopMelody();
    const top = this._getTopPlayers(1)[0];
    const winnerName = top ? top.name : 'Coro de #imarixu';
    if (this.elStatus) {
      this.elStatus.textContent = `🎤 ¡Show completado! ${this.completedRounds}/${this.totalRounds} estrofas · Estrella: ${winnerName} (${this.totalScore} pts)`;
    }
    if (this.completedRounds >= Math.ceil(this.totalRounds * 0.45)) {
      this.triggerVictory({
        winner: winnerName,
        score: this.completedRounds,
        avgSpeed: '1.1'
      });
    }
  }

  _renderLyric(revealed) {
    if (!this.elLyric || !this.currentTrack) return;
    const track = this.currentTrack;

    const climaxDisplay = revealed
      ? `<span class="ag-karaoke-blank is-solved">${this.chat.escapeHtml(track.target.toUpperCase())}</span>`
      : (() => {
          const chars = Array.from(track.target).map((ch, i) => (i < this.revealedClimaxLetters ? ch.toUpperCase() : '_'));
          return `<span class="ag-karaoke-blank">${this.chat.escapeHtml(chars.join(' '))}</span>`;
        })();

    const parts = track.lyric.split(/(\s+)/).map((tok) => {
      if (tok === '____') return climaxDisplay;
      if (!tok.trim()) return tok;
      const norm = this.chat.normalizeWord(tok);
      if (track.fillWords.includes(norm)) {
        const isLit = revealed || this.litFillWords.has(norm);
        return `<span class="ag-karaoke-word ${isLit ? 'is-lit' : 'is-dim'}">${this.chat.escapeHtml(tok)}</span>`;
      }
      return this.chat.escapeHtml(tok);
    }).join('');

    this.elLyric.innerHTML = `"${parts}"`;
    if (this.elChorusProgress) {
      this.elChorusProgress.textContent = `✨ Coro encendido: ${this.litFillWords.size} / ${track.fillWords.length}`;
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
    if (this.elCombo) this.elCombo.textContent = `x${this.combo}`;
    if (this.elHype) this.elHype.textContent = `${Math.round(this.hype)}%`;
    if (this.elScore) this.elScore.textContent = String(this.totalScore);
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = this._getTopPlayers(4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">🎤 Marcador: ¡escribe palabras de la letra para subir al escenario!</span>';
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

  _spawnStageBurst(label, color, big) {
    const { width, height } = this.canvasCtrl.getSize();
    const maxW = perfManager.isFluid() ? 10 : 22;
    if (this.floatingWords.length >= maxW) this.floatingWords.shift();
    this.floatingWords.push({
      label,
      color,
      big,
      x: width * (0.2 + Math.random() * 0.6),
      y: height - 34,
      vy: -(55 + Math.random() * 45),
      life: 1.7,
      maxLife: 1.7
    });

    this.stageBeams.push({
      x: width * (0.15 + Math.random() * 0.7),
      color,
      life: 0.65,
      maxLife: 0.65
    });
    if (this.stageBeams.length > 8) this.stageBeams.shift();
  }

  _tickAndRender(dt) {
    this.stageTime += dt;
    this.hype = Math.max(15, this.hype - dt * 2.4);

    if (this.phase === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      const pct = (this.timeLeft / this.roundDuration) * 100;
      if (this.elTimer) this.elTimer.textContent = `${Math.ceil(this.timeLeft)}s`;
      if (this.elTimerFill) {
        this.elTimerFill.style.width = `${pct}%`;
        this.elTimerFill.classList.toggle('is-urgent', pct < 28);
      }
      if (this.timeLeft <= 0) {
        this._completeRound(false, `⏰ ¡Fin de estrofa! La palabra era "${this.currentTrack.target.toUpperCase()}".`);
      }
    }

    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    // Sweeping Vicefest stage spotlights
    const beamColors = ['rgba(255,0,127,0.16)', 'rgba(0,240,255,0.16)', 'rgba(255,230,0,0.13)'];
    for (let i = 0; i < 3; i++) {
      const topX = width * (0.2 + i * 0.3);
      const sway = Math.sin(this.stageTime * (1.2 + i * 0.35) + i * 2) * (width * 0.16);
      ctx.fillStyle = beamColors[i];
      ctx.beginPath();
      ctx.moveTo(topX, 0);
      ctx.lineTo(topX + sway - 55, height - 30);
      ctx.lineTo(topX + sway + 55, height - 30);
      ctx.closePath();
      ctx.fill();
    }

    // Chat-triggered burst spotlight flashes
    for (let i = this.stageBeams.length - 1; i >= 0; i--) {
      const b = this.stageBeams[i];
      b.life -= dt;
      if (b.life <= 0) {
        this.stageBeams.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = (b.life / b.maxLife) * 0.32;
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.moveTo(b.x, 0);
      ctx.lineTo(b.x - 75, height - 30);
      ctx.lineTo(b.x + 75, height - 30);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Reactive Hype Wave across stage
    const amp = 12 + (this.hype / 100) * 34;
    ctx.strokeStyle = this.combo >= 3 ? '#ffe600' : '#00f0ff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    const midY = height * 0.52;
    for (let x = 0; x <= width; x += 14) {
      const y = midY + Math.sin(x * 0.025 + this.stageTime * 5.5) * amp * Math.sin((x / width) * Math.PI);
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Floating sung words
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = this.floatingWords.length - 1; i >= 0; i--) {
      const fw = this.floatingWords[i];
      fw.life -= dt;
      if (fw.life <= 0) {
        this.floatingWords.splice(i, 1);
        continue;
      }
      fw.y += fw.vy * dt;
      ctx.globalAlpha = Math.max(0, fw.life / fw.maxLife);
      ctx.font = `700 ${fw.big ? 22 : 15}px "Luckiest Guy", sans-serif`;
      ctx.fillStyle = fw.color;
      ctx.fillText(fw.label, fw.x, fw.y);
    }
    ctx.globalAlpha = 1;
  }

  reset() {
    this.scope.clearTimeout(this._nextTimer);
    this.audio.stopMelody();
    this._resetState();
    this._startRound(0);
  }
}

gameRegistry.register('game-02', Game02KaraokeNavideno, {
  implemented: true,
  description: 'Las palabras del chat encienden la letra en vivo, suben el Combo del escenario y completan el estribillo.',
  chatHint: 'Escribe palabras de la estrofa para subir Combo (+25), anima con fuego/temazo (+10) o completa la palabra final (+100).',
  instructions: [
    '<strong>Ilumina la Estrofa:</strong> Cada palabra resaltada que escriba el chat enciende el karaoke y sube el <strong>Combo (hasta x5)</strong>.',
    '<strong>Anima el Show:</strong> Palabras como <em>temazo, fuego, bravo, fiesta</em> disparan focos y llenan el medidor de Hype.',
    '<strong>Palabra Final:</strong> Quien escriba la palabra oculta del cierre gana <strong>+100 × Combo</strong> y avanza a la siguiente canción.'
  ]
});
