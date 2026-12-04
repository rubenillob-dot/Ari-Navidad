/**
 * Minijuego 01: Adivina la Canción Navideña (Chat-Powered Edition)
 * ---------------------------------------------------------------------------
 * Basado en las 20 canciones oficiales de canciones_navidad.txt + Web Audio synth.
 * - El chat de #imarixu escribe palabras normales (sin comandos ! ni /):
 *   * Palabras del título o artista -> desbloquean esas letras (+30 pts).
 *   * Palabras pista temáticas -> revelan una letra oculta (+15 pts).
 *   * Título completo o alias -> acierto instantáneo (+100 pts + bonus rapidez).
 * - Visualizador Canvas 60 FPS (vinilo neón + ecualizador + notas del chat),
 *   marcador en vivo, reglas visibles, reinicio rápido y salida limpia al Lobby.
 */

import { BaseMinigame } from '../game-engine.js';
import { gameRegistry } from '../game-registry.js';
import { perfManager } from '../performance.js';

const G01_SONGS = [
  {
    melodyId: 'jingle_bells',
    title: 'Jingle Bells',
    artist: 'James Pierpont',
    hint: 'Cascabeles y trineo por la nieve',
    aliases: ['jingle bells', 'navidad dulce navidad', 'cascabeles'],
    clues: ['cascabeles', 'trineo', 'nieve', 'campanas', 'caballo', 'navidad']
  },
  {
    melodyId: 'all_i_want',
    title: 'All I Want for Christmas Is You',
    artist: 'Mariah Carey',
    hint: 'El gran himno pop navideño de Mariah Carey',
    aliases: ['all i want for christmas is you', 'all i want for christmas', 'all i want'],
    clues: ['mariah', 'carey', 'regalos', 'pop', 'amor', 'diva', 'navidad']
  },
  {
    melodyId: 'feliz_navidad',
    title: 'Feliz Navidad',
    artist: 'Jose Feliciano',
    hint: 'Clásico bilingüe que desea próspero año y felicidad',
    aliases: ['feliz navidad', 'prospero ano y felicidad'],
    clues: ['feliciano', 'prospero', 'felicidad', 'ano', 'guitarra', 'fiesta']
  },
  {
    melodyId: 'campana',
    title: 'Campana sobre Campana',
    artist: 'Villancico Tradicional',
    hint: 'Asómate a la ventana y verás al Niño en la cuna',
    aliases: ['campana sobre campana', 'campana'],
    clues: ['ventana', 'belen', 'cuna', 'angeles', 'campanas', 'tradicional']
  },
  {
    melodyId: 'noche_de_paz',
    title: 'Noche de Paz',
    artist: 'Franz Xaver Gruber',
    hint: 'La balada más serena de Nochebuena (Silent Night)',
    aliases: ['noche de paz', 'silent night', 'noche de amor'],
    clues: ['paz', 'amor', 'silencio', 'estrellas', 'noche', 'balada', 'nochebuena']
  },
  {
    melodyId: 'peces_rio',
    title: 'Los Peces en el Rio',
    artist: 'Manolo Escobar',
    hint: 'Beben y vuelven a beber para ver a Dios nacer',
    aliases: ['los peces en el rio', 'peces en el rio', 'peces'],
    clues: ['peces', 'agua', 'beber', 'virgen', 'peinando', 'rio', 'manolo']
  },
  {
    melodyId: 'merry_christmas',
    title: 'We Wish You a Merry Christmas',
    artist: 'Tradicional Ingles',
    hint: 'Saludo festivo inglés deseando feliz año nuevo',
    aliases: ['we wish you a merry christmas', 'merry christmas'],
    clues: ['deseo', 'ingles', 'coro', 'ano', 'nuevo', 'saludo', 'pudding']
  },
  {
    melodyId: 'burrito',
    title: 'Mi Burrito Sabanero',
    artist: 'Hugo Blanco / Juanes',
    hint: 'Tuki tuki tuki tuki, voy camino de Belén',
    aliases: ['mi burrito sabanero', 'el burrito de belen', 'burrito sabanero'],
    clues: ['tuki', 'belen', 'camino', 'cuatro', 'lucerito', 'burro', 'juanes']
  },
  {
    melodyId: 'rudolph',
    title: 'Rodolfo el Reno',
    artist: 'Johnny Marks',
    hint: 'El reno de nariz roja brillante que guía el trineo',
    aliases: ['rodolfo el reno', 'rudolph the red nosed reindeer', 'rudolph', 'rodolfo'],
    clues: ['nariz', 'roja', 'reno', 'trineo', 'niebla', 'santa', 'brilla']
  },
  {
    melodyId: 'tamborilero',
    title: 'El Tamborilero',
    artist: 'Raphael',
    hint: 'Rom pom pom pom tocando en el portal',
    aliases: ['el tamborilero', 'tamborilero', 'little drummer boy'],
    clues: ['tambor', 'raphael', 'rom', 'pom', 'portal', 'belen', 'nino']
  },
  {
    melodyId: 'blanca_navidad',
    title: 'Blanca Navidad',
    artist: 'Bing Crosby',
    hint: 'Sueño con una Navidad blanca y nieve alrededor',
    aliases: ['blanca navidad', 'white christmas'],
    clues: ['blanca', 'nieve', 'sueno', 'crosby', 'invierno', 'ilusion', 'white']
  },
  {
    melodyId: 'last_christmas',
    title: 'Last Christmas',
    artist: 'Wham / George Michael',
    hint: 'Te di mi corazón la Navidad pasada',
    aliases: ['last christmas'],
    clues: ['wham', 'george', 'michael', 'corazon', 'heart', 'ochetero', 'amor']
  },
  {
    melodyId: 'santa_claus',
    title: 'Santa Claus Llego a la Ciudad',
    artist: 'Michael Buble / Luis Miguel',
    hint: 'Está haciendo una lista y comprobándola dos veces',
    aliases: ['santa claus llego a la ciudad', 'santa claus is coming to town', 'santa claus'],
    clues: ['santa', 'ciudad', 'lista', 'regalos', 'buble', 'trineo', 'noel']
  },
  {
    melodyId: 'let_it_snow',
    title: 'Let It Snow',
    artist: 'Dean Martin / Frank Sinatra',
    hint: 'Fuera hace tormenta pero junto al fuego se está genial',
    aliases: ['let it snow', 'let it snow let it snow'],
    clues: ['nieve', 'fuego', 'sinatra', 'martin', 'tormenta', 'invierno', 'frio']
  },
  {
    melodyId: 'frosty',
    title: 'Frosty the Snowman',
    artist: 'Gene Autry',
    hint: 'Un muñeco de nieve muy feliz con pipa y nariz de botón',
    aliases: ['frosty the snowman', 'frosty', 'muneco de nieve'],
    clues: ['muneco', 'nieve', 'sombrero', 'pipa', 'hielo', 'nariz', 'magia']
  },
  {
    melodyId: 'burra_belen',
    title: 'Hacia Belen va una Burra',
    artist: 'Villancico Popular',
    hint: 'Rin, rin, yo me remendaba, yo me remendé',
    aliases: ['hacia belen va una burra', 'rin rin', 'burra'],
    clues: ['rin', 'chocolate', 'molinillo', 'belen', 'burra', 'remendaba']
  },
  {
    melodyId: 'chiquirritin',
    title: 'Ay del Chiquirritin',
    artist: 'Villancico Tradicional',
    hint: 'Metidito entre pajas, queridito del alma',
    aliases: ['ay del chiquirritin', 'chiquirritin'],
    clues: ['pajas', 'alma', 'buey', 'mula', 'belen', 'nino', 'andalucia']
  },
  {
    melodyId: 'marimorena',
    title: 'La Marimorena',
    artist: 'Villancico Español',
    hint: 'Ande, ande, ande... que es la Nochebuena',
    aliases: ['la marimorena', 'ande ande ande la marimorena', 'marimorena'],
    clues: ['ande', 'nochebuena', 'portal', 'pastores', 'pandereta', 'fiesta']
  },
  {
    melodyId: 'rockin_tree',
    title: 'Rockin Around the Christmas Tree',
    artist: 'Brenda Lee',
    hint: 'Bailando rock alrededor del árbol navideño',
    aliases: ['rockin around the christmas tree', 'rockin around'],
    clues: ['rock', 'arbol', 'baile', 'brenda', 'fiesta', 'muerdago', 'tree']
  },
  {
    melodyId: 'jingle_bell_rock',
    title: 'Jingle Bell Rock',
    artist: 'Bobby Helms',
    hint: 'El gran cierre rockero con ritmo de cascabeles',
    aliases: ['jingle bell rock'],
    clues: ['rock', 'cascabeles', 'bobby', 'guitarra', 'baile', 'nieve', 'reloj']
  }
];

export class Game01AdivinaCancion extends BaseMinigame {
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
    this.deck = [...G01_SONGS].sort(() => Math.random() - 0.5).slice(0, this.totalRounds);
    this.roundIdx = 0;
    this.solvedCount = 0;
    this.teamScore = 0;
    this.timeLeft = this.roundDuration;
    this.phase = 'playing'; // playing | revealed | finished
    this.revealedIndices = new Set();
    this.revealedClues = new Set();
    this.playerScores = new Map();
    this.notesFx = [];
    this.vinylAngle = 0;
    this.eqBars = new Array(16).fill(0.15);
    this.eqEnergy = 0.25;
    this.isMelodyPlaying = false;
    this._nextRoundTimer = null;
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">🎵 REGLAS</span>
          <span>Escucha la melodía y escribe palabras del <strong>título, artista o pistas</strong> en <strong>#imarixu</strong> para desbloquear letras (<strong>+15/+30 pts</strong>) o acertar la canción (<strong>+100 pts</strong>). ¡Sin comandos!</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">CANCIÓN</span>
            <span class="chip-val cyan" data-role="round">1 / ${this.totalRounds}</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">ACERTADAS</span>
            <span class="chip-val green" data-role="solved">0 / ${this.totalRounds}</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">PUNTOS CHAT</span>
            <span class="chip-val gold" data-role="score">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">TIEMPO</span>
            <span class="chip-val pink" data-role="timer">${this.roundDuration}s</span>
          </div>
        </div>

        <div class="ag-timer-bar"><div class="ag-timer-fill" data-role="timer-fill"></div></div>

        <div class="ag-canvas-wrap ag-canvas-compact" data-role="canvas-wrap"></div>

        <div class="ag-song-board">
          <div class="ag-board-meta">
            <span class="ag-pill-cyan" data-role="artist-pill">🎤 Artista: ???</span>
            <span class="ag-pill-gold" data-role="hint-pill">💡 Pista...</span>
          </div>
          <div class="ag-letter-slots" data-role="letter-slots"></div>
          <div class="ag-status-line" data-role="status">🎶 ¡Escucha y escribe palabras en el chat para revelar la canción!</div>
          <div class="ag-options-grid" data-role="options-grid"></div>
        </div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-pink" data-role="btn-replay"><span>🔊</span> Repetir Melodía</button>
            <button type="button" class="fn-btn fn-btn-cyan" data-role="btn-reveal-letter"><span>💡</span> Revelar Letra</button>
            <button type="button" class="fn-btn fn-btn-gold" data-role="btn-next"><span>⏭</span> Siguiente</button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elRound = q('round');
    this.elSolved = q('solved');
    this.elScore = q('score');
    this.elTimer = q('timer');
    this.elTimerFill = q('timer-fill');
    this.elArtist = q('artist-pill');
    this.elHint = q('hint-pill');
    this.elSlots = q('letter-slots');
    this.elStatus = q('status');
    this.elOptions = q('options-grid');
    this.elLeaderboard = q('leaderboard');
    this.btnReplay = q('btn-replay');
    this.btnReveal = q('btn-reveal-letter');
    this.btnNext = q('btn-next');
  }

  _setupCanvas() {
    const wrap = this.container.querySelector('[data-role="canvas-wrap"]');
    this._bgCache = null;
    this.canvasCtrl = this.createResponsiveCanvas(wrap, {
      minHeight: 190,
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
    grad.addColorStop(0, '#12052b');
    grad.addColorStop(0.5, '#22093f');
    grad.addColorStop(1, '#0a041a');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);

    g.strokeStyle = 'rgba(0, 240, 255, 0.08)';
    g.lineWidth = 1;
    g.beginPath();
    for (let x = 0; x < width; x += 48) {
      g.moveTo(x, 0);
      g.lineTo(x, height);
    }
    for (let y = 0; y < height; y += 36) {
      g.moveTo(0, y);
      g.lineTo(width, y);
    }
    g.stroke();
    this._bgCache = bg;
  }

  _bindEvents() {
    this.scope.on(this.btnReplay, 'click', () => {
      this.audio.playClick();
      this._playCurrentSong();
    });

    this.scope.on(this.btnReveal, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      this._revealRandomLetter('Streamer', '#00f0ff', false);
    });

    this.scope.on(this.btnNext, 'click', () => {
      this.audio.playClick();
      this._advanceRound();
    });

    this.scope.onChatEvent((payload) => {
      if (this.phase !== 'playing') return;
      this._handleChatPayload(payload);
    });
  }

  _startRound(idx) {
    this.scope.clearTimeout(this._nextRoundTimer);
    this.audio.stopMelody();
    if (idx >= this.deck.length) {
      this._finishGame();
      return;
    }

    this.roundIdx = idx;
    this.currentSong = this.deck[idx];
    this.phase = 'playing';
    this.timeLeft = this.roundDuration;
    this.revealedIndices.clear();
    this.revealedClues.clear();

    // Pre-reveal spaces/punctuation and 1 initial anchor letter
    const chars = Array.from(this.currentSong.title);
    const letterPositions = [];
    chars.forEach((ch, i) => {
      if (!/[a-zA-Z0-9áéíóúñÁÉÍÓÚÑ]/.test(ch)) {
        this.revealedIndices.add(i);
      } else {
        letterPositions.push(i);
      }
    });
    if (letterPositions.length > 0) {
      this.revealedIndices.add(letterPositions[0]);
    }

    // Build 4 answer options (1 correct + 3 decoys)
    const decoys = G01_SONGS
      .filter((s) => s.melodyId !== this.currentSong.melodyId)
      .sort(() => Math.random() - 0.5)
      .slice(0, 3);
    this.currentOptions = [this.currentSong, ...decoys].sort(() => Math.random() - 0.5);

    // Sync LiveChatPanel keywords (clues + partial title words, zero commands)
    const titleWords = this.chat.normalizePhrase(this.currentSong.title).split(' ').filter((w) => w.length >= 3);
    const previewWords = [...new Set([...this.currentSong.clues.slice(0, 4), titleWords[0]].filter(Boolean))];
    this.updateChatContext({
      chatHint: `Escribe pistas (${this.currentSong.clues.slice(0, 3).join(', ')}) para abrir letras o el título completo.`,
      keywords: previewWords,
      simPhrases: [
        ...this.currentSong.clues,
        ...titleWords,
        this.currentSong.artist.split(' ')[0],
        this.currentSong.title
      ]
    });

    this._renderRoundUI();
    this._renderLeaderboard();
    this._playCurrentSong();
  }

  _playCurrentSong() {
    if (!this.currentSong) return;
    this.isMelodyPlaying = true;
    this.eqEnergy = 0.9;
    this.audio.playCarolMelody(
      this.currentSong.melodyId,
      () => { this.eqEnergy = 1.0; },
      () => { this.isMelodyPlaying = false; }
    );
  }

  _handleChatPayload(payload) {
    const song = this.currentSong;
    if (!song) return;

    const normFull = payload.normalizedText;
    const compact = payload.compactText;

    // 1. Check exact song title or alias match (or exact option letter A-D)
    const validFulls = [song.title, ...song.aliases].map((a) => this.chat.normalizeText(a));
    const correctOptIdx = this.currentOptions.findIndex((o) => o.melodyId === song.melodyId);
    const correctLetter = ['a', 'b', 'c', 'd'][correctOptIdx];

    if (
      validFulls.includes(compact) ||
      normFull === correctLetter ||
      (compact.length >= 6 && validFulls.some((v) => v.includes(compact) && compact.length >= Math.floor(v.length * 0.72)))
    ) {
      const speedBonus = Math.round(this.timeLeft * 2);
      const pts = 100 + speedBonus;
      this._awardPoints(payload.displayName, payload.userColor, pts);
      this.markChatHit(payload, {
        matchedWords: payload.words.slice(0, 3),
        tag: `🏆 +${pts} PTS`,
        accent: 'gold'
      });
      this._spawnCanvasText(`🏆 ${payload.displayName}: +${pts}`, '#ffe600', true);
      this._solveRound(true, `🎉 ¡${payload.displayName} acertó "${song.title}" (+${pts} pts)!`);
      return;
    }

    // 2. Check if any chat word matches a word inside the song title or artist -> unlock exact word letters
    const titleWords = this.chat.normalizePhrase(song.title).split(' ').filter((w) => w.length >= 2);
    const artistWords = this.chat.normalizePhrase(song.artist).split(' ').filter((w) => w.length >= 3);
    const hitTitleWords = payload.words.filter((w) => titleWords.includes(w) || artistWords.includes(w));

    if (hitTitleWords.length > 0) {
      let unlockedNow = 0;
      const chars = Array.from(song.title);
      const segments = song.title.split(/(\s+)/);
      let cursor = 0;
      segments.forEach((seg) => {
        const normSeg = this.chat.normalizeWord(seg);
        if (normSeg && hitTitleWords.includes(normSeg)) {
          for (let k = 0; k < seg.length; k++) {
            if (!this.revealedIndices.has(cursor + k)) {
              this.revealedIndices.add(cursor + k);
              unlockedNow++;
            }
          }
        }
        cursor += seg.length;
      });

      // If artist matched, reveal artist pill + 2 letters
      if (payload.words.some((w) => artistWords.includes(w))) {
        if (this.elArtist) this.elArtist.textContent = `🎤 Artista: ${song.artist}`;
        unlockedNow += this._revealRandomLetter(payload.displayName, payload.userColor, true) ? 1 : 0;
      }

      if (unlockedNow > 0) {
        const pts = 30;
        this._awardPoints(payload.displayName, payload.userColor, pts);
        this.audio.playTone(660, 'triangle', 0.08, 0, 0.3);
        this.markChatHit(payload, {
          matchedWords: hitTitleWords,
          tag: `🔓 +${pts} PTS`,
          accent: 'cyan'
        });
        this._spawnCanvasText(`🔓 ${hitTitleWords[0].toUpperCase()}`, '#00f0ff', false);
        this._renderSlots();
        this._renderLeaderboard();

        // Check if all letters are now unlocked
        if (this.revealedIndices.size >= chars.length) {
          this._solveRound(true, `✨ ¡El chat desbloqueó toda la canción: "${song.title}"!`);
        }
        return;
      }
    }

    // 3. Check thematic clue words -> unlock 1 random hidden letter
    const clueHits = payload.words.filter((w) => song.clues.includes(w) && !this.revealedClues.has(w));
    if (clueHits.length > 0) {
      clueHits.forEach((w) => this.revealedClues.add(w));
      const revealed = this._revealRandomLetter(payload.displayName, payload.userColor, true);
      if (revealed) {
        const pts = 15;
        this._awardPoints(payload.displayName, payload.userColor, pts);
        this.audio.playTone(540, 'sine', 0.07, 0, 0.25);
        this.markChatHit(payload, {
          matchedWords: clueHits,
          tag: `💡 PISTA +${pts}`,
          accent: 'pink'
        });
        this._spawnCanvasText(`💡 ${clueHits[0].toUpperCase()}`, '#ff007f', false);
        this._renderLeaderboard();
      }
    }
  }

  _revealRandomLetter(author, color, silent = false) {
    if (!this.currentSong) return false;
    const chars = Array.from(this.currentSong.title);
    const hidden = [];
    chars.forEach((ch, i) => {
      if (!this.revealedIndices.has(i) && /[a-zA-Z0-9áéíóúñÁÉÍÓÚÑ]/.test(ch)) {
        hidden.push(i);
      }
    });
    if (hidden.length === 0) return false;
    const pick = hidden[Math.floor(Math.random() * hidden.length)];
    this.revealedIndices.add(pick);
    this._renderSlots();
    if (!silent) {
      this._spawnCanvasText(`💡 LETRA "${chars[pick].toUpperCase()}"`, color || '#00f0ff', false);
    }
    return true;
  }

  _solveRound(wasSolved, message) {
    if (this.phase !== 'playing') return;
    this.phase = 'revealed';
    this.audio.stopMelody();
    this.isMelodyPlaying = false;

    const chars = Array.from(this.currentSong.title);
    chars.forEach((_, i) => this.revealedIndices.add(i));

    if (wasSolved) {
      this.solvedCount++;
      this.audio.playCorrect();
      this.confetti.blast(50);
    } else {
      this.audio.playWrong();
    }

    if (this.elArtist) this.elArtist.textContent = `🎤 Artista: ${this.currentSong.artist}`;
    if (this.elStatus) this.elStatus.textContent = message;
    this._renderSlots(true);
    this._updateHUD();
    this._renderLeaderboard();

    // Highlight correct option button
    this.elOptions.querySelectorAll('button').forEach((btn) => {
      btn.disabled = true;
      if (btn.dataset.melody === this.currentSong.melodyId) {
        btn.classList.add('ag-opt-correct');
      }
    });

    this._nextRoundTimer = this.scope.setTimeout(() => {
      this._advanceRound();
    }, 2800);
  }

  _advanceRound() {
    this.scope.clearTimeout(this._nextRoundTimer);
    if (this.roundIdx + 1 >= this.deck.length) {
      this._finishGame();
    } else {
      this._startRound(this.roundIdx + 1);
    }
  }

  _finishGame() {
    this.phase = 'finished';
    this.audio.stopMelody();
    const top = this._getTopPlayers(1)[0];
    const winnerName = top ? top.name : 'Chat de #imarixu';
    if (this.elStatus) {
      this.elStatus.textContent = `🏁 ¡Fin del reto musical! ${this.solvedCount}/${this.totalRounds} canciones · MVP: ${winnerName} (${this.teamScore} pts)`;
    }
    if (this.solvedCount >= Math.ceil(this.totalRounds * 0.5)) {
      this.triggerVictory({
        winner: winnerName,
        score: this.solvedCount,
        avgSpeed: '1.2'
      });
    }
  }

  _awardPoints(name, color, pts) {
    this.teamScore += pts;
    const key = name.toLowerCase();
    const cur = this.playerScores.get(key) || { name, color: color || '#00f0ff', score: 0 };
    cur.score += pts;
    cur.name = name;
    this.playerScores.set(key, cur);
    this._updateHUD();
  }

  _getTopPlayers(limit = 5) {
    return Array.from(this.playerScores.values())
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  _renderRoundUI() {
    this._updateHUD();
    if (this.elArtist) this.elArtist.textContent = '🎤 Artista: ??? (escríbelo para pista)';
    if (this.elHint) this.elHint.textContent = `💡 ${this.currentSong.hint}`;
    if (this.elStatus) this.elStatus.textContent = '🎶 ¡Escribe pistas o el nombre de la canción en el chat!';
    this._renderSlots(false);

    const letters = ['A', 'B', 'C', 'D'];
    this.elOptions.innerHTML = '';
    this.currentOptions.forEach((opt, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-option-btn';
      btn.dataset.melody = opt.melodyId;
      btn.innerHTML = `<span class="ag-opt-letter">${letters[i]}</span><span>${this.chat.escapeHtml(opt.title)}</span>`;
      btn.onclick = () => {
        if (this.phase !== 'playing') return;
        const ok = opt.melodyId === this.currentSong.melodyId;
        if (ok) {
          this._awardPoints('Tú (Streamer)', '#ffd700', 80);
          this._solveRound(true, `✨ ¡Correcto! Era "${this.currentSong.title}" (+80 pts).`);
        } else {
          btn.classList.add('ag-opt-wrong');
          btn.disabled = true;
          this.audio.playWrong();
        }
      };
      this.elOptions.appendChild(btn);
    });
  }

  _renderSlots(solved = false) {
    if (!this.elSlots || !this.currentSong) return;
    const words = this.currentSong.title.split(' ');
    let cursor = 0;
    const html = words.map((word) => {
      const tiles = Array.from(word).map((ch) => {
        const idx = cursor++;
        const open = solved || this.revealedIndices.has(idx);
        return `<span class="ag-letter-tile ${open ? 'is-open' : ''} ${solved ? 'is-solved' : ''}">${open ? this.chat.escapeHtml(ch.toUpperCase()) : ''}</span>`;
      }).join('');
      cursor++; // space
      return `<span class="ag-word-group">${tiles}</span>`;
    }).join('');
    this.elSlots.innerHTML = html;
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = this._getTopPlayers(4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">🏆 Marcador en vivo: esperando palabras del chat...</span>';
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

  _updateHUD() {
    if (this.elRound) this.elRound.textContent = `${this.roundIdx + 1} / ${this.totalRounds}`;
    if (this.elSolved) this.elSolved.textContent = `${this.solvedCount} / ${this.totalRounds}`;
    if (this.elScore) this.elScore.textContent = String(this.teamScore);
  }

  _spawnCanvasText(text, color, big = false) {
    const { width, height } = this.canvasCtrl.getSize();
    const maxFx = perfManager.isFluid() ? 10 : 22;
    if (this.notesFx.length >= maxFx) this.notesFx.shift();
    this.notesFx.push({
      text,
      color,
      big,
      x: width * (0.28 + Math.random() * 0.55),
      y: height - 24,
      vy: -(48 + Math.random() * 34),
      life: 1.9,
      maxLife: 1.9
    });
    this.eqEnergy = Math.min(1, this.eqEnergy + 0.45);
  }

  _tickAndRender(dt) {
    if (this.phase === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      const pct = (this.timeLeft / this.roundDuration) * 100;
      if (this.elTimer) this.elTimer.textContent = `${Math.ceil(this.timeLeft)}s`;
      if (this.elTimerFill) {
        this.elTimerFill.style.width = `${pct}%`;
        this.elTimerFill.classList.toggle('is-urgent', pct < 28);
      }
      if (this.timeLeft <= 0) {
        this._solveRound(false, `⏰ ¡Tiempo agotado! Era "${this.currentSong.title}".`);
      }
    }

    // Update vinyl & equalizer physics
    const spinSpeed = this.isMelodyPlaying ? 2.8 : (this.phase === 'playing' ? 1.1 : 0.3);
    this.vinylAngle += spinSpeed * dt;
    this.eqEnergy = Math.max(this.isMelodyPlaying ? 0.55 : 0.14, this.eqEnergy - dt * 0.6);

    for (let i = 0; i < this.eqBars.length; i++) {
      const target = Math.max(0.1, this.eqEnergy * (0.35 + 0.65 * Math.abs(Math.sin(this.vinylAngle * 2.5 + i * 0.65))));
      this.eqBars[i] += (target - this.eqBars[i]) * Math.min(1, dt * 10);
    }

    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    // Draw Neon Vinyl on left side
    const vx = Math.min(110, width * 0.16);
    const vy = height * 0.5;
    const vr = Math.min(64, height * 0.36);

    ctx.fillStyle = '#090314';
    ctx.beginPath();
    ctx.arc(vx, vy, vr, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = this.isMelodyPlaying ? '#00f0ff' : '#ff007f';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Grooves
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(vx, vy, vr * 0.72, 0, Math.PI * 2);
    ctx.arc(vx, vy, vr * 0.5, 0, Math.PI * 2);
    ctx.stroke();

    // Rotating neon highlight wedge
    ctx.save();
    ctx.translate(vx, vy);
    ctx.rotate(this.vinylAngle);
    ctx.strokeStyle = '#ffe600';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, vr * 0.84, 0, 0.9);
    ctx.stroke();
    ctx.fillStyle = '#ff007f';
    ctx.beginPath();
    ctx.arc(0, 0, vr * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '20px sans-serif';
    ctx.fillText('🎄', vx, vy + 1);

    // Draw Equalizer Spectrum across right 70%
    const eqStart = vx + vr + 28;
    const eqWidth = Math.max(120, width - eqStart - 24);
    const barGap = 6;
    const barW = Math.max(8, (eqWidth - barGap * (this.eqBars.length - 1)) / this.eqBars.length);
    const maxBarH = height * 0.68;
    const baseLine = height - 24;

    for (let i = 0; i < this.eqBars.length; i++) {
      const h = this.eqBars[i] * maxBarH;
      const bx = eqStart + i * (barW + barGap);
      ctx.fillStyle = i % 3 === 0 ? '#ff007f' : (i % 3 === 1 ? '#00f0ff' : '#ffe600');
      ctx.fillRect(bx, baseLine - h, barW, h);
    }

    // Floating chat feedback notes
    ctx.textAlign = 'center';
    for (let i = this.notesFx.length - 1; i >= 0; i--) {
      const n = this.notesFx[i];
      n.life -= dt;
      if (n.life <= 0) {
        this.notesFx.splice(i, 1);
        continue;
      }
      n.y += n.vy * dt;
      ctx.globalAlpha = Math.max(0, n.life / n.maxLife);
      ctx.font = `700 ${n.big ? 18 : 14}px "Luckiest Guy", sans-serif`;
      ctx.fillStyle = n.color;
      ctx.fillText(n.text, n.x, n.y);
    }
    ctx.globalAlpha = 1;
  }

  reset() {
    this.scope.clearTimeout(this._nextRoundTimer);
    this.audio.stopMelody();
    this._resetState();
    this._startRound(0);
  }
}

gameRegistry.register('game-01', Game01AdivinaCancion, {
  implemented: true,
  description: 'Escucha los 20 clásicos navideños; cada pista o palabra del chat desbloquea letras y suma puntos en vivo.',
  chatHint: 'Escribe palabras del título, artista o pistas temáticas para revelar letras (+15/+30) o acierta (+100).',
  instructions: [
    '<strong>Escucha el Sintetizador:</strong> Suena un clásico de <em>canciones_navidad.txt</em>. Pulsa <strong>Repetir Melodía</strong> cuando quieras.',
    '<strong>Pistas del Chat (#imarixu):</strong> Si alguien escribe una palabra del título, artista o pista temática, se <strong>desbloquean letras</strong> y suma puntos.',
    '<strong>Acierto Total:</strong> Escribir el título completo en el chat o pulsar la opción correcta suma <strong>+100 pts</strong> y corona al MVP.'
  ]
});
