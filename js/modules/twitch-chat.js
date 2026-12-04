/**
 * Ari-Navidad Central Twitch Chat & Real-Time Word Engine
 * ---------------------------------------------------------------------------
 * - Native anonymous WebSocket IRC connection to wss://irc-ws.chat.twitch.tv:443
 *   for channel #imarixu (justinfan auth + IRCv3 tags + PING/PONG + backoff).
 * - CRITICAL RULE: Commands starting with "!" or "/" are strictly ignored
 *   by the game engine. Only natural plain-text chat messages are processed.
 * - Cleans, normalizes, and tokenizes words in real time, tracking word
 *   frequencies, last word per user, and recent words stream.
 * - Exposes leak-safe pub/sub events (every subscription returns unsubscribe())
 *   so all 25 minigames and the reusable LiveChatPanel consume live chat cleanly.
 * - Preserves 100% backward compatibility with Minigames 1-5.
 */

import { audio } from './audio.js';
import { perfManager } from './performance.js';

const TWITCH_STOP_WORDS = new Set([
  'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas',
  'de', 'del', 'al', 'a', 'en', 'y', 'o', 'u', 'e', 'ni',
  'que', 'con', 'por', 'para', 'sin', 'sobre', 'entre',
  'es', 'son', 'fue', 'ser', 'esta', 'este', 'esto', 'ese', 'esa',
  'me', 'te', 'se', 'le', 'lo', 'nos', 'os', 'les', 'mi', 'tu', 'su',
  'ya', 'muy', 'mas', 'pero', 'como', 'si', 'no', 'hay', 'yo', 'tu',
  'the', 'and', 'for', 'with', 'this', 'that', 'is', 'are', 'to', 'of', 'in'
]);

const SIM_BOT_NAMES = [
  'LeonidaPro', 'ViceCityElf', 'FortniteKing', 'NavidadGamer',
  'RudolphSpeed', 'TwitchChallenger', 'SantaSniper', 'GrinchHacker',
  'ArixuPrime', 'SubNavideño', 'PolvoronTurbo', 'NeonReindeer',
  'TurronMaster', 'ViceSanta', 'ChispaFestiva', 'EstrellaNeon'
];

const SIM_BOT_COLORS = [
  '#00f0ff', '#ff007f', '#ffd700', '#00e676',
  '#b388ff', '#ff8800', '#26f0ff', '#ff55aa'
];

const DEFAULT_SIM_PHRASES = [
  'vamos con todo chat',
  'nieve en vice city',
  'regalo dorado',
  'arriba trineo',
  'salta ahora',
  'izquierda rapida',
  'derecha turbo',
  'estrella brillante',
  'fuego en la chimenea',
  'turron y polvoron',
  'feliz navidad arixu',
  'campana navideña',
  'turbo reno',
  'hielo y neones'
];

export class TwitchChatBridge {
  constructor(options = {}) {
    this.channel = (options.channel || 'imarixu').toLowerCase().replace(/^#/, '');
    this.wsUrl = 'wss://irc-ws.chat.twitch.tv:443';
    this.ws = null;
    this.isConnected = false;
    this.connectionState = 'disconnected'; // connecting | connected | disconnected | reconnecting
    this.statusLabel = 'Desconectado';
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
    this.lastTrafficAt = 0;

    // Cleaning / normalization configuration
    this.config = {
      maxMessageLength: options.maxMessageLength || 160,
      maxWordLength: options.maxWordLength || 28,
      maxWordsPerMessage: options.maxWordsPerMessage || 16,
      maxRecentWords: options.maxRecentWords || 250,
      maxHistory: options.maxHistory || 90
    };

    // Legacy round state (Minigames 1-5 compatibility)
    this.participantesRonda = new Map();
    this.activeAnswer = '';
    this.activeAnswers = [];
    this.roundStartTime = null;
    this.isRoundActive = false;

    // Central Real-Time Word Analytics Store
    this.wordCounts = new Map();       // Map<normalizedWord, number>
    this.lastWordByUser = new Map();   // Map<userKey, { displayName, userColor, word, words, rawText, timestamp }>
    this.recentWords = [];             // Array<{ word, displayName, userKey, userColor, timestamp, messageId }>
    this.activeWatchWords = new Set(); // Normalized words highlighted by active game

    // Chat History & Counter
    this.messageSeq = 0;
    this.messageCount = 0;
    this.messagesHistory = [];

    // Leak-safe subscriber Sets
    this._validAnswerListeners = new Set();
    this._statusListeners = new Set();
    this._messageListeners = new Set();      // Legacy (displayName, text, color, payload)
    this._chatEventListeners = new Set();    // Rich (payload)
    this._wordListeners = new Set();         // Rich ({ word, keyword, count, payload })
    this._highlightListeners = new Set();    // Rich ({ messageId, matchedWords, tag, accent })
    this._simStateListeners = new Set();     // Rich ({ active, intervalMs })

    // Local / Offline Auto-Simulation engine
    this.isSimulating = false;
    this.simTimer = null;
    this.simIntervalMs = 1500;
    this.simContext = {
      words: [],
      phrases: []
    };

    // Legacy DOM elements (Header, Caja Destacada & Live Feed)
    this.currentVoterBox = null;
    this.currentVoterName = null;
    this.voterBoxTimeout = null;
    this.liveFeedList = null;
    this.liveFeedCounter = null;
    this.statusDot = null;
    this.statusText = null;

    this.initDOM();
    this.connect();
  }

  initDOM() {
    this.currentVoterBox = document.getElementById('currentVoterBox');
    this.currentVoterName = document.getElementById('currentVoterName');
    this.liveFeedList = document.getElementById('live-feed-list');
    this.liveFeedCounter = document.getElementById('live-feed-counter');
    this.statusDot = document.getElementById('twitch-ws-dot');
    this.statusText = document.getElementById('twitch-channel-display');
    this.syncStatusUI();
  }

  // =========================================================================
  // WEBSOCKET CONNECTION MANAGEMENT
  // =========================================================================

  connect() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this.setConnectionState('connecting', 'Conectando...');
    const randomJustin = Math.floor(10000 + Math.random() * 90000);
    const nick = `justinfan${randomJustin}`;

    try {
      this.ws = new WebSocket(this.wsUrl);

      this.ws.onopen = () => {
        console.log(`🟣 Twitch WS: Conectado a ${this.wsUrl}. Autenticando como ${nick}...`);
        this.isConnected = true;
        this.reconnectAttempts = 0;

        this.ws.send('CAP REQ :twitch.tv/tags twitch.tv/commands twitch.tv/membership');
        this.ws.send('PASS SCHMOOPIE');
        this.ws.send(`NICK ${nick}`);
        this.ws.send(`JOIN #${this.channel}`);

        this.setConnectionState('connected', `#${this.channel}`);
        this.addLiveChatMessage({
          displayName: 'Twitch IRC',
          text: `Conectado en vivo a #${this.channel}. Escribe palabras normales en el chat para jugar.`,
          isSystem: true
        });
      };

      this.ws.onmessage = (event) => {
        this.handleRawMessage(event.data);
      };

      this.ws.onerror = (err) => {
        console.warn('⚠️ Twitch WS Error:', err);
      };

      this.ws.onclose = () => {
        const wasConnected = this.isConnected;
        this.isConnected = false;
        this.ws = null;
        this.setConnectionState('reconnecting', 'Reconectando...');
        if (wasConnected) {
          this.addLiveChatMessage({
            displayName: 'Twitch IRC',
            text: 'Conexión cerrada. Reintentando conexión o usa Modo Simulación.',
            isSystem: true
          });
        }
        this.scheduleReconnect();
      };
    } catch (e) {
      console.error('Error al instanciar WebSocket de Twitch:', e);
      this.isConnected = false;
      this.setConnectionState('disconnected', 'Offline');
      this.scheduleReconnect();
    }
  }

  reconnect() {
    clearTimeout(this.reconnectTimer);
    this.reconnectAttempts = 0;
    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.close();
      } catch (_) {}
      this.ws = null;
    }
    this.isConnected = false;
    this.connect();
  }

  scheduleReconnect() {
    clearTimeout(this.reconnectTimer);
    const delay = Math.min(12000, 1800 * Math.pow(1.45, this.reconnectAttempts++));
    this.reconnectTimer = setTimeout(() => {
      this.connect();
    }, delay);
  }

  setConnectionState(state, label) {
    this.connectionState = state;
    this.statusLabel = label;
    this.isConnected = state === 'connected';
    this.syncStatusUI();
    this._statusListeners.forEach((cb) => {
      try {
        cb(this.isConnected, label, state);
      } catch (err) {
        console.warn('Twitch status listener error:', err);
      }
    });
  }

  updateStatus(connected, label) {
    this.setConnectionState(connected ? 'connected' : 'disconnected', label);
  }

  syncStatusUI() {
    const dotClass = this.connectionState === 'connected'
      ? 'connected'
      : (this.connectionState === 'connecting' || this.connectionState === 'reconnecting'
        ? 'connecting'
        : 'disconnected');

    if (this.statusDot) {
      this.statusDot.className = `twitch-status-dot ${dotClass}`;
    }
    if (this.statusText) {
      this.statusText.textContent = this.statusLabel;
    }

    document.querySelectorAll('.twitch-status-dot[data-sync-twitch="true"], .sidebar-twitch-chat-section .twitch-status-dot').forEach((dot) => {
      dot.className = `twitch-status-dot ${dotClass}`;
    });
  }

  // =========================================================================
  // TEXT CLEANING, COMMAND REJECTION & WORD NORMALIZATION
  // =========================================================================

  escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * CRITICAL RULE: Commands ("!comando" or "/comando") are strictly ignored.
   */
  isCommandMessage(rawText) {
    if (!rawText || typeof rawText !== 'string') return false;
    const trimmed = rawText.trim();
    if (!trimmed) return false;
    if (trimmed.startsWith('!') || trimmed.startsWith('/')) return true;
    // Also strip IRC CTCP ACTION wrapper if present and check its body
    if (trimmed.startsWith('\u0001ACTION ')) {
      const inner = trimmed.slice(8).replace(/\u0001$/, '').trim();
      return inner.startsWith('!') || inner.startsWith('/');
    }
    return false;
  }

  /**
   * Legacy compact normalization (no spaces, no accents, alphanumeric only).
   * Required by Minigames 1-5 answer matching.
   */
  normalizeText(str) {
    if (!str) return '';
    return str
      .toString()
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]/g, '');
  }

  /**
   * Normalizes a single word token (lowercase, accent-free, alphanumeric).
   */
  normalizeWord(str) {
    if (!str) return '';
    return str
      .toString()
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]/g, '');
  }

  /**
   * Normalizes a phrase preserving single spaces between clean words.
   */
  normalizePhrase(str) {
    if (!str) return '';
    return str
      .toString()
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Full cleaning & tokenization pipeline for natural chat messages.
   * Returns null if message is empty, a command (! or /), or invalid.
   */
  cleanAndTokenize(rawText, options = {}) {
    if (!rawText || typeof rawText !== 'string') return null;

    let text = rawText.replace(/[\r\n\t]+/g, ' ').trim();
    if (!text) return null;

    // Strip IRC CTCP ACTION wrapper if any
    if (text.startsWith('\u0001ACTION ')) {
      text = text.slice(8).replace(/\u0001$/, '').trim();
    }

    // CRITICAL RULE: Strictly reject !command and /command messages
    if (this.isCommandMessage(text)) {
      return null;
    }

    const maxLen = options.maxMessageLength || this.config.maxMessageLength;
    const isTooLong = text.length > maxLen;
    const clippedText = isTooLong ? text.slice(0, maxLen).trim() : text;

    const normalizedText = this.normalizePhrase(clippedText);
    if (!normalizedText) return null;

    const rawTokens = normalizedText.split(' ');
    const words = [];
    const keywords = [];

    for (let i = 0; i < rawTokens.length && words.length < this.config.maxWordsPerMessage; i++) {
      const w = rawTokens[i];
      if (!w || w.length > this.config.maxWordLength) continue;
      // Ignore URL-like spam fragments
      if (w.startsWith('http') || w.startsWith('www')) continue;
      words.push(w);
      if (w.length >= 2 && !TWITCH_STOP_WORDS.has(w)) {
        keywords.push(w);
      }
    }

    if (words.length === 0) return null;

    return {
      rawText: clippedText,
      wasClipped: isTooLong,
      normalizedText,
      compactText: words.join(''),
      words,
      keywords,
      primaryWord: keywords[0] || words[0]
    };
  }

  // =========================================================================
  // IRC PARSING & MESSAGE PIPELINE
  // =========================================================================

  handleRawMessage(rawData) {
    if (!rawData) return;
    const lines = rawData.split('\r\n');

    for (const line of lines) {
      if (!line) continue;

      if (line.startsWith('PING')) {
        const pingPayload = line.slice(5) || ':tmi.twitch.tv';
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(`PONG ${pingPayload}`);
        }
        continue;
      }

      if (line.includes('PRIVMSG')) {
        this.parsePrivmsg(line);
      }
    }
  }

  parsePrivmsg(rawLine) {
    const tags = {};
    let line = rawLine;

    if (line.startsWith('@')) {
      const spaceIdx = line.indexOf(' ');
      if (spaceIdx === -1) return;
      const rawTags = line.slice(1, spaceIdx);
      line = line.slice(spaceIdx + 1);

      rawTags.split(';').forEach((tag) => {
        const eqIdx = tag.indexOf('=');
        if (eqIdx !== -1) {
          tags[tag.slice(0, eqIdx)] = tag.slice(eqIdx + 1);
        }
      });
    }

    const privmsgIdx = line.indexOf(' PRIVMSG ');
    if (privmsgIdx === -1) return;

    const prefix = line.slice(0, privmsgIdx);
    const rest = line.slice(privmsgIdx + 9);
    const colonIdx = rest.indexOf(' :');
    if (colonIdx === -1) return;

    const messageText = rest.slice(colonIdx + 2).trim();

    let nick = 'Espectador';
    if (prefix.startsWith(':')) {
      const excl = prefix.indexOf('!');
      nick = excl !== -1 ? prefix.slice(1, excl) : prefix.slice(1);
    }

    const displayName = tags['display-name'] || nick;
    const userColor = tags['color'] || '#00f0ff';
    const badges = tags['badges'] || '';

    this.processIncomingMessage({
      displayName,
      userKey: nick.toLowerCase(),
      text: messageText,
      userColor,
      source: 'twitch',
      isSub: tags['subscriber'] === '1' || badges.includes('subscriber') || badges.includes('founder'),
      isVip: badges.includes('vip/'),
      isMod: tags['mod'] === '1' || badges.includes('moderator/') || badges.includes('broadcaster/')
    });
  }

  /**
   * Unified entry point for ALL chat messages (real Twitch IRC, local input, or simulator).
   */
  processIncomingMessage({
    displayName = 'Espectador',
    userKey = null,
    text = '',
    userColor = '#00f0ff',
    source = 'twitch',
    isSub = false,
    isVip = false,
    isMod = false
  }) {
    const trimmed = (text || '').trim();
    if (!trimmed) return null;

    // CRITICAL RULE: Reject "!command" and "/command" completely before entering the word engine
    if (this.isCommandMessage(trimmed)) {
      return null;
    }

    const cleaned = this.cleanAndTokenize(trimmed);
    if (!cleaned) return null;

    const now = Date.now();
    if (source === 'twitch') {
      this.lastTrafficAt = now;
    }

    const id = `msg_${++this.messageSeq}_${now}`;
    const resolvedUserKey = (userKey || displayName).toLowerCase();

    const payload = {
      id,
      displayName,
      userKey: resolvedUserKey,
      userColor: userColor || '#00f0ff',
      source,
      isSub,
      isVip,
      isMod,
      timestamp: now,
      rawText: cleaned.rawText,
      normalizedText: cleaned.normalizedText,
      compactText: cleaned.compactText,
      words: cleaned.words,
      keywords: cleaned.keywords,
      primaryWord: cleaned.primaryWord,
      matchedWords: []
    };

    // Update word analytics store
    this._recordWordAnalytics(payload);

    // Pre-detect any actively watched words for immediate visual highlight
    if (this.activeWatchWords.size > 0) {
      const watchHits = payload.words.filter((w) => this.activeWatchWords.has(w));
      if (this.activeWatchWords.has(payload.normalizedText)) {
        watchHits.push(payload.normalizedText);
      }
      if (watchHits.length > 0) {
        payload.matchedWords = [...new Set(watchHits)];
      }
    }

    // Legacy round answer validation (Minigames 1-5)
    const isLegacyHit = this.processChatAnswer(displayName, cleaned.rawText, payload.userColor, payload);

    // Record in chat history & legacy DOM containers if not already added by legacy hit
    if (!isLegacyHit) {
      this.addLiveChatMessage({
        id: payload.id,
        displayName: payload.displayName,
        text: payload.rawText,
        userColor: payload.userColor,
        source: payload.source,
        matchedWords: payload.matchedWords,
        payload
      });
    }

    // Emit to legacy onMessage subscribers
    this._messageListeners.forEach((cb) => {
      try {
        cb(payload.displayName, payload.rawText, payload.userColor, payload);
      } catch (err) {
        console.warn('Twitch onMessage listener error:', err);
      }
    });

    // Emit rich structured message event
    this._chatEventListeners.forEach((cb) => {
      try {
        cb(payload);
      } catch (err) {
        console.warn('Twitch onChatEvent listener error:', err);
      }
    });

    // Emit individual normalized word events only when subscribers exist
    if (this._wordListeners.size > 0) {
      for (const word of payload.words) {
        const wordEvent = {
          word,
          isKeyword: payload.keywords.includes(word),
          count: this.wordCounts.get(word) || 1,
          displayName: payload.displayName,
          userKey: payload.userKey,
          userColor: payload.userColor,
          timestamp: payload.timestamp,
          messageId: payload.id,
          source: payload.source,
          payload
        };

        this._wordListeners.forEach((cb) => {
          try {
            cb(wordEvent);
          } catch (err) {
            console.warn('Twitch onWord listener error:', err);
          }
        });
      }
    }

    return payload;
  }

  /**
   * Injects a local test or simulated message through the exact same real-time pipeline.
   */
  injectLocalMessage({ displayName = 'Tú (Streamer)', text = '', userColor = '#ffd700', source = 'local' }) {
    return this.processIncomingMessage({
      displayName,
      text,
      userColor,
      source
    });
  }

  _recordWordAnalytics(payload) {
    for (const word of payload.words) {
      this.wordCounts.set(word, (this.wordCounts.get(word) || 0) + 1);
      this.recentWords.push({
        word,
        displayName: payload.displayName,
        userKey: payload.userKey,
        userColor: payload.userColor,
        timestamp: payload.timestamp,
        messageId: payload.id
      });
    }

    if (this.recentWords.length > this.config.maxRecentWords) {
      this.recentWords.splice(0, this.recentWords.length - this.config.maxRecentWords);
    }

    // Bound lastWordByUser map to avoid unbounded growth in long streams
    if (this.lastWordByUser.has(payload.userKey)) {
      this.lastWordByUser.delete(payload.userKey);
    } else if (this.lastWordByUser.size >= 600) {
      const oldestKey = this.lastWordByUser.keys().next().value;
      if (oldestKey !== undefined) this.lastWordByUser.delete(oldestKey);
    }

    this.lastWordByUser.set(payload.userKey, {
      displayName: payload.displayName,
      userColor: payload.userColor,
      word: payload.primaryWord,
      words: payload.words,
      rawText: payload.rawText,
      timestamp: payload.timestamp,
      messageId: payload.id
    });
  }

  // =========================================================================
  // WORD ANALYTICS & WATCHED KEYWORDS QUERIES
  // =========================================================================

  resetWordStats() {
    this.wordCounts.clear();
    this.lastWordByUser.clear();
    this.recentWords = [];
  }

  setActiveWatchWords(words = []) {
    this.activeWatchWords.clear();
    if (!Array.isArray(words)) return;
    words.forEach((w) => {
      const norm = this.normalizePhrase(w);
      if (norm) this.activeWatchWords.add(norm);
    });
  }

  clearActiveWatchWords() {
    this.activeWatchWords.clear();
  }

  getWordCount(word) {
    const norm = this.normalizeWord(word);
    return norm ? (this.wordCounts.get(norm) || 0) : 0;
  }

  getTopWords(limit = 10) {
    return Array.from(this.wordCounts.entries())
      .map(([word, count]) => ({ word, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limit);
  }

  getLastWordOfUser(username) {
    if (!username) return null;
    return this.lastWordByUser.get(username.toLowerCase()) || null;
  }

  getRecentWords(limit = 30, maxAgeMs = null) {
    const now = Date.now();
    let list = this.recentWords;
    if (maxAgeMs) {
      list = list.filter((item) => now - item.timestamp <= maxAgeMs);
    }
    return list.slice(-limit);
  }

  getRecentMessages(limit = 50) {
    return this.messagesHistory.slice(-limit);
  }

  /**
   * Called by any minigame when a chat message/word triggered a gameplay action.
   * Highlights the matched words in the Live Chat UI with an optional action tag.
   */
  markMessageMatched(messageId, { matchedWords = [], tag = 'EN JUEGO', accent = 'cyan' } = {}) {
    if (!messageId) return;
    const normalizedMatches = (Array.isArray(matchedWords) ? matchedWords : [matchedWords])
      .map((w) => this.normalizeWord(w))
      .filter(Boolean);

    const record = this.messagesHistory.find((m) => m.id === messageId);
    if (record) {
      record.matchedWords = [...new Set([...(record.matchedWords || []), ...normalizedMatches])];
      record.gameTag = tag;
      record.gameAccent = accent;
    }

    // Only touch legacy DOM if a legacy minigame 1-5 view is active
    const activeView = perfManager.activeView;
    if (activeView && activeView.startsWith('minigame')) {
      const idx = activeView.replace('minigame', '');
      const feed = document.getElementById(`m${idx}-twitch-chat-feed`);
      const el = feed ? feed.querySelector(`.twitch-msg-item[data-msg-id="${messageId}"]`) : null;
      if (el) {
        el.classList.add('msg-game-hit', `hit-${accent}`);
        if (tag && !el.querySelector('.twitch-msg-game-tag')) {
          const badge = document.createElement('span');
          badge.className = `twitch-msg-game-tag tag-${accent}`;
          badge.textContent = tag;
          el.appendChild(badge);
        }
      }
    }

    this._highlightListeners.forEach((cb) => {
      try {
        cb({ messageId, matchedWords: normalizedMatches, tag, accent });
      } catch (err) {
        console.warn('Twitch highlight listener error:', err);
      }
    });
  }

  // =========================================================================
  // LIVE FEED RENDERING (LEGACY CONTAINERS + HISTORY)
  // =========================================================================

  /**
   * Formats raw chat text, highlighting any words entering the active game.
   */
  formatHighlightedText(rawText, matchedWords = []) {
    const safeText = this.escapeHtml(rawText);
    if (!matchedWords || matchedWords.length === 0) return safeText;

    const matchSet = new Set(matchedWords.map((w) => this.normalizeWord(w)).filter(Boolean));
    if (matchSet.size === 0) return safeText;

    return safeText.split(/(\s+)/).map((chunk) => {
      if (!chunk.trim()) return chunk;
      const norm = this.normalizeWord(chunk);
      if (norm && matchSet.has(norm)) {
        return `<mark class="chat-word-hit">${chunk}</mark>`;
      }
      return chunk;
    }).join('');
  }

  addLiveChatMessage({
    id = null,
    displayName,
    text,
    userColor = '#00f0ff',
    isCorrect = false,
    speed = null,
    isSystem = false,
    source = 'twitch',
    matchedWords = [],
    gameTag = null,
    gameAccent = 'cyan',
    payload = null
  }) {
    this.messageCount++;
    const now = new Date();
    const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const msgId = id || `sys_${++this.messageSeq}_${Date.now()}`;

    const msgObj = {
      id: msgId,
      displayName,
      text,
      userColor,
      isCorrect,
      speed,
      isSystem,
      source,
      matchedWords: [...matchedWords],
      gameTag,
      gameAccent,
      timeStr,
      timestamp: Date.now(),
      payload
    };

    this.messagesHistory.push(msgObj);
    if (this.messagesHistory.length > this.config.maxHistory) {
      this.messagesHistory.shift();
    }

    // Only enqueue DOM update for the CURRENTLY VISIBLE legacy minigame view (eliminates 5x hidden layout thrashing)
    const activeView = perfManager.activeView;
    if (activeView && activeView.startsWith('minigame')) {
      this._enqueueLegacyDOMMessage(msgObj, activeView);
    }

    return msgObj;
  }

  _enqueueLegacyDOMMessage(msgObj, viewKey) {
    if (!this._legacyQueue) this._legacyQueue = [];
    this._legacyQueue.push({ msgObj, viewKey });
    if (this._legacyFlushScheduled) return;
    this._legacyFlushScheduled = true;

    const flush = () => {
      this._legacyFlushScheduled = false;
      const items = this._legacyQueue.splice(0);
      if (items.length === 0) return;

      const idx = perfManager.activeView.replace('minigame', '');
      const container = document.getElementById(`m${idx}-twitch-chat-feed`);
      const counter = document.getElementById(`m${idx}-msg-counter`);
      if (!container) return;

      const frag = document.createDocumentFragment();
      for (const { msgObj: m } of items) {
        const el = document.createElement('div');
        const hasGameHit = m.matchedWords && m.matchedWords.length > 0;
        el.className = `twitch-msg-item ${m.isCorrect ? 'msg-correct' : ''} ${m.isSystem ? 'msg-system' : ''} ${hasGameHit ? 'msg-game-hit' : ''}`;
        el.dataset.msgId = m.id;

        const safeName = this.escapeHtml(m.displayName);
        const formattedContent = m.isSystem
          ? this.escapeHtml(m.text)
          : this.formatHighlightedText(m.text, m.matchedWords);
        const sourceIcon = m.isCorrect ? '⭐' : (m.isSystem ? '🔔' : (m.source === 'simulation' ? '🤖' : '💬'));

        el.innerHTML = `
          <span class="twitch-msg-time">${m.timeStr}</span>
          <span class="twitch-msg-badge">${sourceIcon}</span>
          <span class="twitch-msg-author" style="color: ${this.escapeHtml(m.userColor)}">${safeName}:</span>
          <span class="twitch-msg-content">${formattedContent}</span>
          ${m.isCorrect && m.speed !== null ? `<span class="twitch-msg-speed">⚡ ${m.speed}s (+1 pto)</span>` : ''}
          ${m.gameTag ? `<span class="twitch-msg-game-tag tag-${m.gameAccent}">${this.escapeHtml(m.gameTag)}</span>` : ''}
        `;
        frag.appendChild(el);
      }

      container.appendChild(frag);
      const maxLegacy = perfManager.isFluid() ? 35 : 55;
      while (container.children.length > maxLegacy) {
        container.removeChild(container.firstChild);
      }
      container.scrollTop = container.scrollHeight;

      if (counter) {
        counter.textContent = `${this.messageCount} msgs`;
      }
    };

    const batchMs = perfManager.getChatBatchIntervalMs();
    if (batchMs > 0) {
      setTimeout(flush, batchMs);
    } else {
      requestAnimationFrame(flush);
    }
  }

  // =========================================================================
  // LOCAL SIMULATION ENGINE (FOR OFFLINE / LOW-TRAFFIC TESTING)
  // =========================================================================

  setSimulationContext({ words = [], phrases = [] } = {}) {
    this.simContext = {
      words: Array.isArray(words) ? words.filter(Boolean) : [],
      phrases: Array.isArray(phrases) ? phrases.filter(Boolean) : []
    };
  }

  clearSimulationContext() {
    this.simContext = { words: [], phrases: [] };
  }

  /**
   * Generates a single realistic simulated viewer message (natural text, zero commands).
   */
  simulateChatMessage(customText = null) {
    const bot = SIM_BOT_NAMES[Math.floor(Math.random() * SIM_BOT_NAMES.length)];
    const color = SIM_BOT_COLORS[Math.floor(Math.random() * SIM_BOT_COLORS.length)];

    let msg = customText;
    if (!msg) {
      const hasGameWords = this.simContext.words.length > 0;
      const hasGamePhrases = this.simContext.phrases.length > 0;

      if (hasGameWords && Math.random() < 0.72) {
        const w = this.simContext.words[Math.floor(Math.random() * this.simContext.words.length)];
        const wrappers = [w, w, `${w} vamos`, `dale ${w}`, `${w}!`];
        msg = wrappers[Math.floor(Math.random() * wrappers.length)];
      } else if (hasGamePhrases && Math.random() < 0.65) {
        msg = this.simContext.phrases[Math.floor(Math.random() * this.simContext.phrases.length)];
      } else {
        msg = DEFAULT_SIM_PHRASES[Math.floor(Math.random() * DEFAULT_SIM_PHRASES.length)];
      }
    }

    return this.processIncomingMessage({
      displayName: bot,
      text: msg,
      userColor: color,
      source: 'simulation'
    });
  }

  simulateBurst(count = 5, spreadMs = 140) {
    for (let i = 0; i < count; i++) {
      setTimeout(() => {
        this.simulateChatMessage();
      }, i * spreadMs);
    }
  }

  startAutoSimulation(options = {}) {
    this.stopAutoSimulation();
    if (options.words || options.phrases) {
      this.setSimulationContext(options);
    }
    this.simIntervalMs = Math.max(400, options.intervalMs || 1400);
    this.isSimulating = true;

    // Emit one immediately so the user sees instant feedback
    this.simulateChatMessage();
    this.simTimer = setInterval(() => {
      this.simulateChatMessage();
    }, this.simIntervalMs);

    this._emitSimState();
  }

  stopAutoSimulation() {
    if (this.simTimer) {
      clearInterval(this.simTimer);
      this.simTimer = null;
    }
    if (this.isSimulating) {
      this.isSimulating = false;
      this._emitSimState();
    }
  }

  toggleAutoSimulation(options = {}) {
    if (this.isSimulating) {
      this.stopAutoSimulation();
    } else {
      this.startAutoSimulation(options);
    }
    return this.isSimulating;
  }

  _emitSimState() {
    this._simStateListeners.forEach((cb) => {
      try {
        cb({ active: this.isSimulating, intervalMs: this.simIntervalMs });
      } catch (err) {
        console.warn('Twitch simState listener error:', err);
      }
    });
  }

  // =========================================================================
  // LEGACY ROUND VALIDATION (MINIGAMES 1-5 COMPATIBILITY)
  // =========================================================================

  startRound(targetAnswer) {
    this.participantesRonda.clear();
    this.roundStartTime = Date.now();
    if (Array.isArray(targetAnswer)) {
      this.activeAnswers = targetAnswer.map((a) => this.normalizeText(a)).filter(Boolean);
    } else {
      const norm = this.normalizeText(targetAnswer);
      this.activeAnswers = norm ? [norm] : [];
    }
    this.activeAnswer = this.activeAnswers[0] || '';
    this.isRoundActive = true;

    if (this.liveFeedList) {
      this.liveFeedList.innerHTML = '';
    }
    if (this.liveFeedCounter) {
      this.liveFeedCounter.textContent = '0';
    }
  }

  endRound() {
    this.isRoundActive = false;
    this.roundStartTime = null;
  }

  processChatAnswer(displayName, text, userColor, payload = null) {
    if (!this.isRoundActive || (!this.activeAnswer && (!this.activeAnswers || this.activeAnswers.length === 0))) {
      return false;
    }

    if (this.isCommandMessage(text)) return false;

    const normalizedGuess = this.normalizeText(text);
    if (!normalizedGuess) return false;

    const isMatch = this.activeAnswers && this.activeAnswers.length > 0
      ? this.activeAnswers.includes(normalizedGuess)
      : normalizedGuess === this.activeAnswer;

    if (isMatch) {
      const userKey = displayName.toLowerCase();
      if (this.participantesRonda.has(userKey)) {
        return true;
      }

      const now = Date.now();
      const elapsedSec = this.roundStartTime
        ? Math.max(0.1, parseFloat(((now - this.roundStartTime) / 1000).toFixed(2)))
        : 1.0;

      const entry = {
        displayName,
        userColor,
        text,
        timestamp: now,
        elapsedSec
      };
      this.participantesRonda.set(userKey, entry);

      this.triggerCajaDestacada(displayName, userColor);
      this.addToLiveFeed(displayName, userColor, text);
      this.addLiveChatMessage({
        id: payload ? payload.id : null,
        displayName,
        text,
        userColor,
        isCorrect: true,
        speed: elapsedSec,
        source: payload ? payload.source : 'twitch',
        matchedWords: payload ? payload.words : [normalizedGuess],
        gameTag: `⚡ ${elapsedSec}s (+1 pto)`,
        gameAccent: 'gold',
        payload
      });

      audio.playTone(880, 'triangle', 0.09, 0, 0.45);

      this._validAnswerListeners.forEach((cb) => {
        try {
          cb(displayName, text, userColor, elapsedSec, payload);
        } catch (err) {
          console.warn('Twitch onValidAnswer listener error:', err);
        }
      });
      return true;
    }
    return false;
  }

  triggerCajaDestacada(displayName, userColor) {
    if (!this.currentVoterBox) {
      this.currentVoterBox = document.getElementById('currentVoterBox');
      this.currentVoterName = document.getElementById('currentVoterName');
    }
    if (!this.currentVoterBox || !this.currentVoterName) return;

    this.currentVoterName.textContent = displayName;
    if (userColor) {
      this.currentVoterName.style.color = userColor;
    }

    this.currentVoterBox.classList.remove('voter-box-show', 'voter-box-popin');
    requestAnimationFrame(() => {
      if (this.currentVoterBox) {
        this.currentVoterBox.classList.add('voter-box-show', 'voter-box-popin');
      }
    });

    clearTimeout(this.voterBoxTimeout);
    this.voterBoxTimeout = setTimeout(() => {
      this.currentVoterBox.classList.remove('voter-box-show', 'voter-box-popin');
    }, 1500);
  }

  addToLiveFeed(displayName, userColor, text) {
    if (!this.liveFeedList) {
      this.liveFeedList = document.getElementById('live-feed-list');
      this.liveFeedCounter = document.getElementById('live-feed-counter');
    }
    if (!this.liveFeedList) return;

    const item = document.createElement('div');
    item.className = 'live-voto-item';
    item.innerHTML = `
      <span class="voto-icon">🎮</span>
      <span class="voto-user" style="color: ${this.escapeHtml(userColor || '#00f0ff')};">${this.escapeHtml(displayName)}</span>
      <span class="voto-badge">+1 pto</span>
    `;

    this.liveFeedList.appendChild(item);
    this.liveFeedList.scrollTop = this.liveFeedList.scrollHeight;

    if (this.liveFeedCounter) {
      this.liveFeedCounter.textContent = `${this.participantesRonda.size}`;
    }
  }

  // =========================================================================
  // LEAK-SAFE EVENT SUBSCRIPTIONS (ALL RETURN UNSUBSCRIBE FUNCTION)
  // =========================================================================

  onValidAnswer(cb) {
    this._validAnswerListeners.add(cb);
    return () => this._validAnswerListeners.delete(cb);
  }

  onMessage(cb) {
    this._messageListeners.add(cb);
    return () => this._messageListeners.delete(cb);
  }

  onChatEvent(cb) {
    this._chatEventListeners.add(cb);
    return () => this._chatEventListeners.delete(cb);
  }

  onWord(cb) {
    this._wordListeners.add(cb);
    return () => this._wordListeners.delete(cb);
  }

  /**
   * Fires only when a user writes one of the exact target words or phrases.
   * Returns unsubscribe().
   */
  onExactWord(targetWords, cb) {
    const normalizedTargets = new Set(
      (Array.isArray(targetWords) ? targetWords : [targetWords])
        .map((w) => this.normalizePhrase(w))
        .filter(Boolean)
    );

    const handler = (payload) => {
      if (normalizedTargets.has(payload.normalizedText)) {
        cb({
          matched: payload.normalizedText,
          count: this.getWordCount(payload.normalizedText),
          payload
        });
        return;
      }

      for (const word of payload.words) {
        if (normalizedTargets.has(word)) {
          cb({
            matched: word,
            count: this.getWordCount(word),
            payload
          });
          return;
        }
      }
    };

    return this.onChatEvent(handler);
  }

  onWordHighlight(cb) {
    this._highlightListeners.add(cb);
    return () => this._highlightListeners.delete(cb);
  }

  onStatusChange(cb) {
    this._statusListeners.add(cb);
    return () => this._statusListeners.delete(cb);
  }

  onSimulationChange(cb) {
    this._simStateListeners.add(cb);
    return () => this._simStateListeners.delete(cb);
  }
}

export const twitchChat = new TwitchChatBridge({ channel: 'imarixu' });
