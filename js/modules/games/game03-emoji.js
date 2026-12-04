/**
 * Minijuego 03: Winterfest Emoji Enigma (Chat Summoning & Pairing)
 * ---------------------------------------------------------------------------
 * - Cada palabra relevante escrita en #imarixu (sin comandos ! ni /) invoca
 *   un emoji/reliquia en la órbita del Canvas 60 FPS, enlaza pistas con el
 *   enigma central y desbloquea letras de la respuesta (+20 pts).
 * - Escribir la solución exacta resuelve el enigma (+100 pts + bonus rapidez).
 */

import { BaseMinigame } from '../game-engine.js';
import { gameRegistry } from '../game-registry.js';
import { perfManager } from '../performance.js';

const G03_EMOJI_ENIGMAS = [
  {
    category: 'Película Clásica',
    emojis: ['🟢', '🧌', '🎄'],
    solution: 'EL GRINCH',
    aliases: ['el grinch', 'grinch'],
    hint: 'Criatura verde gruñona que roba los regalos en Villa Quién',
    summons: { verde: '🟢', monstruo: '🧌', arbol: '🎄', regalo: '🎁', regalos: '🎁', perro: '🐶', ladron: '🕵️', cueva: '⛰️' }
  },
  {
    category: 'Película Navideña',
    emojis: ['👦', '🏠', '😱'],
    solution: 'SOLO EN CASA',
    aliases: ['solo en casa', 'mi pobre angelito', 'home alone'],
    hint: 'Niño olvidado por su familia que defiende su casa con trampas',
    summons: { nino: '👦', casa: '🏠', trampas: '🪤', ladrones: '🥷', avion: '✈️', kevin: '😱', pizza: '🍕' }
  },
  {
    category: 'Personaje Mágico',
    emojis: ['🦌', '🔴', '❄️'],
    solution: 'RODOLFO EL RENO',
    aliases: ['rodolfo el reno', 'rodolfo', 'rudolph'],
    hint: 'El reno de nariz roja luminosa que guía el trineo',
    summons: { reno: '🦌', nariz: '🔴', roja: '🔴', trineo: '🛷', nieve: '❄️', santa: '🎅', luz: '💡' }
  },
  {
    category: 'Película Animada',
    emojis: ['🚂', '🎟️', '❄️'],
    solution: 'POLAR EXPRESS',
    aliases: ['polar express', 'el expreso polar', 'expreso polar'],
    hint: 'Tren nocturno con billete dorado rumbo al Polo Norte',
    summons: { tren: '🚂', billete: '🎟️', ticket: '🎟️', polo: '🧭', norte: '❄️', chocolate: '☕', campana: '🔔' }
  },
  {
    category: 'Tradición 6 de Enero',
    emojis: ['👑', '👑', '🐪'],
    solution: 'REYES MAGOS',
    aliases: ['los reyes magos', 'reyes magos', 'reyes'],
    hint: 'Melchor, Gaspar y Baltasar llegan guiados por la estrella',
    summons: { corona: '👑', camello: '🐪', camellos: '🐪', oro: '🪙', estrella: '⭐', oriente: '✨', melchor: '👑' }
  },
  {
    category: 'Película de Culto',
    emojis: ['🎃', '💀', '🎅'],
    solution: 'PESADILLA ANTES DE NAVIDAD',
    aliases: ['pesadilla antes de navidad', 'nightmare before christmas', 'jack skellington'],
    hint: 'Jack Skellington intenta celebrar la Navidad en Halloween',
    summons: { calabaza: '🎃', calavera: '💀', jack: '💀', halloween: '🎃', santa: '🎅', fantasma: '👻', tim: '🎬' }
  },
  {
    category: 'Símbolo Invernal',
    emojis: ['❄️', '⛄', '🥕'],
    solution: 'MUNECO DE NIEVE',
    aliases: ['muneco de nieve', 'frosty', 'snowman', 'olaf'],
    hint: 'Tres bolas heladas con sombrero, bufanda y nariz de zanahoria',
    summons: { nieve: '❄️', zanahoria: '🥕', sombrero: '🎩', bufanda: '🧣', hielo: '🧊', frio: '🥶', invierno: '⛄' }
  },
  {
    category: 'Costumbre Nocturna',
    emojis: ['🍪', '🥛', '🎅'],
    solution: 'GALLETAS Y LECHE',
    aliases: ['galletas y leche', 'leche y galletas', 'galletas con leche', 'galletas'],
    hint: 'Merienda clásica junto al árbol para Papá Noel',
    summons: { leche: '🥛', vaso: '🥛', santa: '🎅', chimenea: '🔥', nochebuena: '🌙', horno: '🍪', merienda: '🥛' }
  },
  {
    category: 'Gastronomía Festiva',
    emojis: ['🍯', '🌰', '🍫'],
    solution: 'TURRON',
    aliases: ['turron', 'el turron'],
    hint: 'Dulce navideño de almendras, miel y chocolate',
    summons: { miel: '🍯', almendra: '🌰', almendras: '🌰', chocolate: '🍫', dulce: '🍬', jijona: '🍯', postre: '🍰' }
  },
  {
    category: 'Rito de Nochevieja',
    emojis: ['🍇', '🔔', '🕛'],
    solution: 'DOCE UVAS',
    aliases: ['las 12 uvas', '12 uvas', 'doce uvas', 'las doce uvas', 'uvas'],
    hint: 'Se comen al ritmo de las campanadas a medianoche',
    summons: { reloj: '🕛', campana: '🔔', campanadas: '🔔', medianoche: '🕛', suerte: '🍀', sol: '☀️', fruta: '🍇' }
  },
  {
    category: 'Planta Tradicional',
    emojis: ['🌿', '💋', '❤️'],
    solution: 'MUERDAGO',
    aliases: ['muerdago', 'el muerdago'],
    hint: 'Rama con bayas bajo la cual es tradición darse un beso',
    summons: { planta: '🌿', hoja: '🌿', beso: '💋', amor: '❤️', pareja: '💑', rama: '🌿', puerta: '🚪' }
  },
  {
    category: 'Dulce de Reyes',
    emojis: ['🍩', '👑', '🫘'],
    solution: 'ROSCON DE REYES',
    aliases: ['roscon de reyes', 'roscon', 'el roscon'],
    hint: 'Bollo con fruta escarchada que esconde un haba y una figura',
    summons: { bollo: '🍩', corona: '👑', haba: '🫘', nata: '🍦', figura: '🪆', reyes: '👑', sorpresa: '🎁' }
  },
  {
    category: 'Decoración Clásica',
    emojis: ['🧦', '🍬', '🔥'],
    solution: 'CALCETIN NAVIDENO',
    aliases: ['calcetin navideno', 'calcetin de navidad', 'calcetin', 'bota'],
    hint: 'Colgado en la chimenea para llenarse de caramelos',
    summons: { chimenea: '🔥', caramelo: '🍬', dulces: '🍬', fuego: '🔥', lana: '🧶', rojo: '🔴', regalos: '🎁' }
  },
  {
    category: 'Vehículo Legendario',
    emojis: ['🛷', '🦌', '🌌'],
    solution: 'TRINEO DE SANTA',
    aliases: ['trineo de santa', 'el trineo', 'trineo', 'trineo magico'],
    hint: 'Surca el cielo nocturno cargado con millones de regalos',
    summons: { renos: '🦌', cielo: '🌌', volar: '✨', regalos: '🎁', saco: '🎒', noche: '🌙', santa: '🎅' }
  },
  {
    category: 'Taller Secreto',
    emojis: ['🧝', '🔨', '🎁'],
    solution: 'TALLER DE ELFOS',
    aliases: ['taller de elfos', 'taller de santa', 'elfos', 'duendes'],
    hint: 'Fábrica mágica en el Polo Norte donde se construyen juguetes',
    summons: { martillo: '🔨', juguete: '🧸', juguetes: '🧸', fabrica: '🏭', polo: '❄️', regalos: '🎁', santa: '🎅' }
  }
];

export class Game03WinterfestEmoji extends BaseMinigame {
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
    this.deck = [...G03_EMOJI_ENIGMAS].sort(() => Math.random() - 0.5).slice(0, this.totalRounds);
    this.roundIdx = 0;
    this.solvedCount = 0;
    this.totalScore = 0;
    this.summonsTotal = 0;
    this.timeLeft = this.roundDuration;
    this.phase = 'playing';
    this.revealedLetters = new Set();
    this.summonedRelics = []; // { word, emoji, author, angle, dist, pulse }
    this.summonedWordsSet = new Set();
    this.playerScores = new Map();
    this.lasers = [];
    this.animTime = 0;
    this._nextTimer = null;
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">🔮 REGLAS</span>
          <span>Escribe palabras relacionadas en <strong>#imarixu</strong> para <strong>invocar emojis pista en la órbita</strong> y abrir letras (<strong>+20 pts</strong>), o escribe la solución del enigma (<strong>+100 pts</strong>). ¡Sin comandos!</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">ENIGMA</span>
            <span class="chip-val cyan" data-role="round">1 / ${this.totalRounds}</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">RESUELTOS</span>
            <span class="chip-val green" data-role="solved">0 / ${this.totalRounds}</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">EMOJIS INVOCADOS</span>
            <span class="chip-val pink" data-role="summons">0</span>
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

        <div class="ag-canvas-wrap" data-role="canvas-wrap"></div>

        <div class="ag-song-board">
          <div class="ag-board-meta">
            <span class="ag-pill-cyan" data-role="category-pill">🔮 Categoría</span>
            <span class="ag-pill-gold" data-role="hint-pill">💡 Pista</span>
          </div>
          <div class="ag-letter-slots" data-role="letter-slots"></div>
          <div class="ag-status-line" data-role="status">🔮 ¡Escribe palabras asociadas para invocar reliquias o resuelve el enigma!</div>
        </div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-cyan" data-role="btn-summon-hint"><span>✨</span> Invocar Pista</button>
            <button type="button" class="fn-btn fn-btn-gold" data-role="btn-next"><span>⏭</span> Siguiente</button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elRound = q('round');
    this.elSolved = q('solved');
    this.elSummons = q('summons');
    this.elScore = q('score');
    this.elTimer = q('timer');
    this.elTimerFill = q('timer-fill');
    this.elCategory = q('category-pill');
    this.elHint = q('hint-pill');
    this.elSlots = q('letter-slots');
    this.elStatus = q('status');
    this.elLeaderboard = q('leaderboard');
    this.btnHint = q('btn-summon-hint');
    this.btnNext = q('btn-next');
  }

  _setupCanvas() {
    const wrap = this.container.querySelector('[data-role="canvas-wrap"]');
    this._bgCache = null;
    this.canvasCtrl = this.createResponsiveCanvas(wrap, {
      minHeight: 230,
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
    grad.addColorStop(0, '#0a1430');
    grad.addColorStop(0.55, '#15103a');
    grad.addColorStop(1, '#090314');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);

    const cx = width * 0.5;
    const cy = height * 0.5;
    const rad = g.createRadialGradient(cx, cy, 12, cx, cy, Math.min(width, height) * 0.48);
    rad.addColorStop(0, 'rgba(0, 240, 255, 0.22)');
    rad.addColorStop(0.6, 'rgba(255, 0, 127, 0.08)');
    rad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    g.fillStyle = rad;
    g.beginPath();
    g.arc(cx, cy, Math.min(width, height) * 0.48, 0, Math.PI * 2);
    g.fill();

    // Static arcane orbital rings
    g.strokeStyle = 'rgba(0, 240, 255, 0.16)';
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(cx, cy, Math.min(width, height) * 0.37, 0, Math.PI * 2);
    g.stroke();

    this._bgCache = bg;
  }

  _bindEvents() {
    this.scope.on(this.btnHint, 'click', () => {
      if (this.phase !== 'playing' || !this.currentEnigma) return;
      this.audio.playClick();
      const keys = Object.keys(this.currentEnigma.summons).filter((k) => !this.summonedWordsSet.has(k));
      if (keys.length > 0) {
        this._summonRelic(keys[0], this.currentEnigma.summons[keys[0]], 'Streamer');
      } else {
        this._unlockRandomLetter();
      }
    });

    this.scope.on(this.btnNext, 'click', () => {
      this.audio.playClick();
      this._advanceRound();
    });

    this.scope.onChatEvent((payload) => {
      if (this.phase !== 'playing') return;
      this._handleChat(payload);
    });
  }

  _startRound(idx) {
    this.scope.clearTimeout(this._nextTimer);
    if (idx >= this.deck.length) {
      this._finishGame();
      return;
    }

    this.roundIdx = idx;
    this.currentEnigma = this.deck[idx];
    this.phase = 'playing';
    this.timeLeft = this.roundDuration;
    this.revealedLetters.clear();
    this.summonedRelics = [];
    this.summonedWordsSet.clear();
    this.lasers = [];

    // Open spaces & first letter
    const chars = Array.from(this.currentEnigma.solution);
    chars.forEach((ch, i) => {
      if (ch === ' ' || i === 0) this.revealedLetters.add(i);
    });

    const summonKeys = Object.keys(this.currentEnigma.summons);
    this.updateChatContext({
      chatHint: `Invoca pistas (${summonKeys.slice(0, 4).join(', ')}) o escribe la respuesta del enigma.`,
      keywords: summonKeys.slice(0, 5),
      simPhrases: [...summonKeys, this.currentEnigma.aliases[0]]
    });

    if (this.elCategory) this.elCategory.textContent = `🔮 ${this.currentEnigma.category}`;
    if (this.elHint) this.elHint.textContent = `💡 ${this.currentEnigma.hint}`;
    if (this.elStatus) this.elStatus.textContent = '🔮 ¡Escribe palabras clave para invocar emojis en la órbita y descifrar el enigma!';
    this._renderSlots(false);
    this._updateHUD();
    this._renderLeaderboard();
  }

  _handleChat(payload) {
    const enigma = this.currentEnigma;
    if (!enigma) return;

    const validAnswers = [enigma.solution, ...enigma.aliases].map((a) => this.chat.normalizeText(a));
    if (
      validAnswers.includes(payload.compactText) ||
      payload.words.some((w) => validAnswers.includes(w))
    ) {
      const bonus = Math.round(this.timeLeft * 2);
      const pts = 100 + bonus;
      this._awardPoints(payload.displayName, payload.userColor, pts);
      this.markChatHit(payload, {
        matchedWords: payload.words.slice(0, 3),
        tag: `🏆 ENIGMA +${pts}`,
        accent: 'gold'
      });
      this._solveRound(true, `🎉 ¡${payload.displayName} descifró "${enigma.solution}" (+${pts} pts)!`);
      return;
    }

    // Check summonable association words!
    const matchedKeys = payload.words.filter((w) => Object.prototype.hasOwnProperty.call(enigma.summons, w));
    if (matchedKeys.length > 0) {
      let summonedAny = false;
      matchedKeys.forEach((k) => {
        if (!this.summonedWordsSet.has(k)) {
          this._summonRelic(k, enigma.summons[k], payload.displayName);
          summonedAny = true;
        }
      });

      const pts = summonedAny ? 20 : 8;
      this._awardPoints(payload.displayName, payload.userColor, pts);
      this.audio.playTone(760, 'triangle', 0.08, 0, 0.3);
      this.markChatHit(payload, {
        matchedWords: matchedKeys,
        tag: `${enigma.summons[matchedKeys[0]]} +${pts}`,
        accent: 'cyan'
      });
      this._updateHUD();
      this._renderLeaderboard();

      // If all letters were unlocked by relics, solve cooperatively
      if (this.revealedLetters.size >= enigma.solution.length) {
        this._solveRound(true, `✨ ¡El chat invocó todas las pistas y reveló "${enigma.solution}"!`);
      }
      return;
    }

    // Check partial match with solution words -> unlock that word
    const solWords = this.chat.normalizePhrase(enigma.solution).split(' ').filter((w) => w.length >= 3);
    const wordHit = payload.words.find((w) => solWords.includes(w));
    if (wordHit) {
      const unlocked = this._unlockWordInSolution(wordHit);
      if (unlocked > 0) {
        this._awardPoints(payload.displayName, payload.userColor, 30);
        this.audio.playTone(680, 'triangle', 0.08, 0, 0.3);
        this.markChatHit(payload, {
          matchedWords: [wordHit],
          tag: '🔓 PALABRA +30',
          accent: 'pink'
        });
        this._renderSlots(false);
        this._updateHUD();
        this._renderLeaderboard();
        if (this.revealedLetters.size >= enigma.solution.length) {
          this._solveRound(true, `✨ ¡El chat completó "${enigma.solution}"!`);
        }
      }
    }
  }

  _summonRelic(word, emoji, author) {
    this.summonedWordsSet.add(word);
    this.summonsTotal++;
    const idx = this.summonedRelics.length;
    const angle = (idx / 7) * Math.PI * 2;
    this.summonedRelics.push({
      word: word.toUpperCase(),
      emoji,
      author,
      angle,
      scale: 0.1
    });
    if (this.summonedRelics.length > (perfManager.isFluid() ? 6 : 10)) {
      this.summonedRelics.shift();
    }
    this.lasers.push({ angle, life: 0.6, maxLife: 0.6 });
    this._unlockRandomLetter();
  }

  _unlockRandomLetter() {
    if (!this.currentEnigma) return;
    const chars = Array.from(this.currentEnigma.solution);
    const hidden = [];
    chars.forEach((ch, i) => {
      if (ch !== ' ' && !this.revealedLetters.has(i)) hidden.push(i);
    });
    if (hidden.length > 0) {
      const pick = hidden[Math.floor(Math.random() * hidden.length)];
      this.revealedLetters.add(pick);
      this._renderSlots(false);
    }
  }

  _unlockWordInSolution(targetWord) {
    if (!this.currentEnigma) return 0;
    let count = 0;
    let cursor = 0;
    this.currentEnigma.solution.split(/(\s+)/).forEach((seg) => {
      if (this.chat.normalizeWord(seg) === targetWord) {
        for (let k = 0; k < seg.length; k++) {
          if (!this.revealedLetters.has(cursor + k)) {
            this.revealedLetters.add(cursor + k);
            count++;
          }
        }
      }
      cursor += seg.length;
    });
    return count;
  }

  _solveRound(solved, msg) {
    if (this.phase !== 'playing') return;
    this.phase = 'revealed';
    Array.from(this.currentEnigma.solution).forEach((_, i) => this.revealedLetters.add(i));

    if (solved) {
      this.solvedCount++;
      this.audio.playCorrect();
      this.confetti.blast(55);
    } else {
      this.audio.playWrong();
    }

    if (this.elStatus) this.elStatus.textContent = msg;
    this._renderSlots(true);
    this._updateHUD();
    this._renderLeaderboard();

    this._nextTimer = this.scope.setTimeout(() => this._advanceRound(), 2600);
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
    const winnerName = top ? top.name : 'Chat de #imarixu';
    if (this.elStatus) {
      this.elStatus.textContent = `🔮 ¡Fin de Winterfest Emoji! ${this.solvedCount}/${this.totalRounds} enigmas · MVP: ${winnerName}`;
    }
    if (this.solvedCount >= Math.ceil(this.totalRounds * 0.45)) {
      this.triggerVictory({ winner: winnerName, score: this.solvedCount, avgSpeed: '1.0' });
    }
  }

  _renderSlots(solved = false) {
    if (!this.elSlots || !this.currentEnigma) return;
    let cursor = 0;
    this.elSlots.innerHTML = this.currentEnigma.solution.split(' ').map((word) => {
      const tiles = Array.from(word).map((ch) => {
        const idx = cursor++;
        const open = solved || this.revealedLetters.has(idx);
        return `<span class="ag-letter-tile ${open ? 'is-open' : ''} ${solved ? 'is-solved' : ''}">${open ? this.chat.escapeHtml(ch) : ''}</span>`;
      }).join('');
      cursor++;
      return `<span class="ag-word-group">${tiles}</span>`;
    }).join('');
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
    if (this.elSummons) this.elSummons.textContent = String(this.summonsTotal);
    if (this.elScore) this.elScore.textContent = String(this.totalScore);
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = this._getTopPlayers(4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">🔮 Marcador: ¡escribe palabras para invocar emojis!</span>';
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
        this._solveRound(false, `⏰ ¡Tiempo agotado! El enigma era "${this.currentEnigma.solution}".`);
      }
    }

    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;
    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    const cx = width * 0.5;
    const cy = height * 0.5;
    const orbitRx = Math.min(width * 0.36, 220);
    const orbitRy = Math.min(height * 0.37, 86);

    // Draw summon pairing lasers
    for (let i = this.lasers.length - 1; i >= 0; i--) {
      const l = this.lasers[i];
      l.life -= dt;
      if (l.life <= 0) {
        this.lasers.splice(i, 1);
        continue;
      }
      const rx = cx + Math.cos(l.angle + this.animTime * 0.65) * orbitRx;
      const ry = cy + Math.sin(l.angle + this.animTime * 0.65) * orbitRy;
      ctx.globalAlpha = l.life / l.maxLife;
      ctx.strokeStyle = '#ffe600';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.lineTo(cx, cy);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Draw central core emojis of the enigma
    if (this.currentEnigma) {
      const list = this.currentEnigma.emojis;
      const spacing = 62;
      const startX = cx - ((list.length - 1) * spacing) * 0.5;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '46px sans-serif';
      list.forEach((em, idx) => {
        const bob = Math.sin(this.animTime * 2.6 + idx * 1.1) * 5;
        ctx.fillText(em, startX + idx * spacing, cy + bob);
      });
    }

    // Draw summoned chat relic emojis orbiting around the enigma
    for (let i = 0; i < this.summonedRelics.length; i++) {
      const r = this.summonedRelics[i];
      r.scale = Math.min(1, r.scale + dt * 4.5);
      const a = r.angle + this.animTime * 0.65;
      const rx = cx + Math.cos(a) * orbitRx;
      const ry = cy + Math.sin(a) * orbitRy;

      ctx.fillStyle = 'rgba(18, 9, 38, 0.88)';
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(rx, ry, 22 * r.scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `${Math.round(22 * r.scale)}px sans-serif`;
      ctx.fillText(r.emoji, rx, ry + 1);

      ctx.font = '700 10px "Rajdhani", sans-serif';
      ctx.fillStyle = '#ffe600';
      ctx.fillText(r.word, rx, ry + 30);
    }
  }

  reset() {
    this.scope.clearTimeout(this._nextTimer);
    this._resetState();
    this._startRound(0);
  }
}

gameRegistry.register('game-03', Game03WinterfestEmoji, {
  implemented: true,
  description: 'Cada palabra relevante del chat invoca emojis pista en órbita, desbloquea letras y ayuda a descifrar el enigma.',
  chatHint: 'Escribe palabras relacionadas para invocar emojis pista (+20) o acierta la solución del enigma (+100).',
  instructions: [
    '<strong>Invoca Reliquias con el Chat:</strong> Cada palabra relacionada que escriba <strong>#imarixu</strong> invoca un emoji en la órbita del Canvas y abre una letra (+20 pts).',
    '<strong>Resuelve el Enigma:</strong> Quien escriba la película, personaje o tradición exacta suma <strong>+100 pts + bonus de velocidad</strong>.',
    '<strong>Sin Comandos:</strong> Solo palabras normales en el chat para competir por el Top 4 en directo.'
  ]
});
