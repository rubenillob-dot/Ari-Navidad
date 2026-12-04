/**
 * Ari-Navidad Reusable Live Chat UI Component (LiveChatPanel - 60 FPS Optimized)
 * ---------------------------------------------------------------------------
 * Adaptive side/dock Twitch live chat panel mounted inside minigames without
 * ever covering the playable game canvas/stage.
 *
 * Performance & Festive FX:
 * - Batched DOM insertion via DocumentFragment (rAF coalesced in Alta mode,
 *   95ms interval in Fluida mode) -> zero layout thrashing under chat bursts.
 * - Zero forced synchronous reflows (uses twin A/B GPU keyframes + cooldowns).
 * - Dedicated .lcp-neon-rim overlay (avoids .has-snow-cap::before/::after
 *   collision) flashing cyan/gold/pink when chat words enter the game.
 * - Cached keyword chip DOM map + deduplicated hit counters per messageId.
 * - Deterministic .destroy() cleanup (zero leaked listeners/timers/rAFs).
 */

import { audio } from './audio.js';
import { perfManager } from './performance.js';
import { twitchChat } from './twitch-chat.js';

export class LiveChatPanel {
  constructor(container, options = {}) {
    this.container = container;
    this.options = {
      gameTitle: options.gameTitle || 'Minijuego Activo',
      chatHint: options.chatHint || 'Escribe palabras normales en #imarixu para participar (sin comandos ! ni /).',
      keywords: Array.isArray(options.keywords) ? options.keywords : [],
      simPhrases: Array.isArray(options.simPhrases) ? options.simPhrases : [],
      simIntervalMs: options.simIntervalMs || 1350,
      maxVisibleMessages: options.maxVisibleMessages || 55,
      defaultUser: options.defaultUser || 'Tú (Streamer)',
      onCollapseChange: typeof options.onCollapseChange === 'function' ? options.onCollapseChange : null
    };

    this._unsubs = [];
    this._domCleanups = [];
    this._keywordHits = new Map();
    this._keywordChipNodes = new Map(); // normWord -> { chip, badge, toggle, lastPulse }
    this._countedMsgWords = new Set();  // deduplicate messageId::word
    this._msgElements = new Map();

    // Batched DOM queue
    this._pendingMsgs = [];
    this._flushRafId = null;
    this._flushTimerId = null;

    // Zero-reflow A/B pulse cooldowns
    this._lastRimPulse = 0;
    this._rimToggle = false;
    this._lastCounterPulse = 0;
    this._counterToggle = false;

    this._isDestroyed = false;
    this._isCollapsed = false;
    this._userScrolledUp = false;

    this.rootEl = null;
    this.neonRimEl = null;
    this.feedEl = null;
    this.keywordsWrapEl = null;
    this.statusDotEl = null;
    this.statusBadgeEl = null;
    this.counterEl = null;
    this.offlineHintEl = null;
    this.userInputEl = null;
    this.msgInputEl = null;
    this.cmdWarningEl = null;
    this.btnAutoSimEl = null;
    this.scrollBottomBtnEl = null;
  }

  mount() {
    if (!this.container) return this;
    this._isDestroyed = false;
    this.container.innerHTML = '';

    twitchChat.setActiveWatchWords(this.options.keywords);
    twitchChat.setSimulationContext({
      words: this.options.keywords,
      phrases: this.options.simPhrases
    });

    this.rootEl = document.createElement('aside');
    this.rootEl.className = 'live-chat-panel has-snow-cap';
    this.rootEl.innerHTML = `
      <div class="lcp-neon-rim" data-role="neon-rim" aria-hidden="true"></div>
      <div class="lcp-header">
        <div class="lcp-brand">
          <span class="lcp-twitch-icon">🟣</span>
          <div class="lcp-brand-text">
            <div class="lcp-title-row">
              <span class="lcp-title">CHAT EN VIVO</span>
              <span class="lcp-status-badge status-connecting" data-role="status-badge">
                <span class="twitch-status-dot connecting" data-role="status-dot"></span>
                <span data-role="status-text">CONECTANDO</span>
              </span>
            </div>
            <div class="lcp-channel-line">
              twitch.tv/<strong>#${twitchChat.escapeHtml(twitchChat.channel)}</strong>
              <span class="lcp-nocmd-pill" title="Solo palabras normales del chat">SIN ! /</span>
            </div>
          </div>
        </div>
        <div class="lcp-header-actions">
          <span class="twitch-msg-counter lcp-msg-counter" data-role="counter">${twitchChat.messageCount} msgs</span>
          <button type="button" class="lcp-icon-btn" data-role="btn-reconnect" title="Reconectar chat de Twitch">🔄</button>
          <button type="button" class="lcp-icon-btn" data-role="btn-collapse" title="Contraer / Expandir panel de chat">◫</button>
        </div>
      </div>

      <div class="lcp-body" data-role="body">
        <div class="lcp-game-hint" data-role="game-hint">
          <span class="lcp-hint-icon">⚡</span>
          <span class="lcp-hint-text">${twitchChat.escapeHtml(this.options.chatHint)}</span>
        </div>

        <div class="lcp-keywords-section" data-role="keywords-section">
          <div class="lcp-keywords-label">
            <span>🎯 PALABRAS EN JUEGO</span>
            <span class="lcp-keywords-tip">Clic para probar</span>
          </div>
          <div class="lcp-keywords-list" data-role="keywords-list"></div>
        </div>

        <div class="lcp-offline-banner" data-role="offline-banner" style="display: none;">
          <span>📡 Chat desconectado o sin tráfico.</span>
          <button type="button" class="lcp-mini-btn" data-role="btn-quick-sim">Activar Simulación</button>
        </div>

        <div class="lcp-feed-wrapper">
          <div class="twitch-live-messages-container lcp-feed" data-managed-panel="true" data-role="feed"></div>
          <button type="button" class="lcp-scroll-bottom-btn" data-role="btn-scroll-bottom" style="display: none;">
            ↓ Nuevos mensajes
          </button>
        </div>

        <div class="lcp-dock">
          <div class="lcp-cmd-warning" data-role="cmd-warning" style="display: none;">
            Solo texto normal: los comandos con <strong>!</strong> o <strong>/</strong> no se procesan.
          </div>
          <div class="lcp-input-row">
            <input type="text" class="twitch-chat-input input-user lcp-input-user" data-role="input-user" value="${twitchChat.escapeHtml(this.options.defaultUser)}" placeholder="Usuario" maxlength="24">
            <input type="text" class="twitch-chat-input input-msg lcp-input-msg" data-role="input-msg" placeholder="Escribe una palabra normal..." autocomplete="off" maxlength="140">
            <button type="button" class="fn-btn fn-btn-purple lcp-send-btn" data-role="btn-send" title="Enviar mensaje local al juego">📨</button>
          </div>
          <div class="lcp-sim-row">
            <button type="button" class="fn-btn fn-btn-cyan lcp-sim-toggle" data-role="btn-auto-sim" title="Activa tráfico simulado continuo de espectadores">
              <span>🤖</span> <span data-role="sim-toggle-label">Simulador: OFF</span>
            </button>
            <button type="button" class="fn-btn fn-btn-gold lcp-sim-once" data-role="btn-sim-one" title="Simular 1 mensaje">
              <span>+1</span>
            </button>
            <button type="button" class="fn-btn fn-btn-pink lcp-sim-burst" data-role="btn-sim-burst" title="Simular ráfaga de 5 mensajes">
              <span>🔥 x5</span>
            </button>
          </div>
        </div>
      </div>
    `;

    this.container.appendChild(this.rootEl);

    const q = (role) => this.rootEl.querySelector(`[data-role="${role}"]`);
    this.neonRimEl = q('neon-rim');
    this.feedEl = q('feed');
    this.keywordsWrapEl = q('keywords-list');
    this.keywordsSectionEl = q('keywords-section');
    this.statusDotEl = q('status-dot');
    this.statusBadgeEl = q('status-badge');
    this.statusTextEl = q('status-text');
    this.counterEl = q('counter');
    this.offlineHintEl = q('offline-banner');
    this.userInputEl = q('input-user');
    this.msgInputEl = q('input-msg');
    this.cmdWarningEl = q('cmd-warning');
    this.btnAutoSimEl = q('btn-auto-sim');
    this.simToggleLabelEl = q('sim-toggle-label');
    this.scrollBottomBtnEl = q('btn-scroll-bottom');

    this._renderKeywords();
    this._hydrateHistory();
    this._bindDOMEvents(q);
    this._bindTwitchEvents();
    this._updateConnectionUI(twitchChat.isConnected, twitchChat.statusLabel, twitchChat.connectionState);
    this._updateSimUI(twitchChat.isSimulating);

    return this;
  }

  setGameContext({ chatHint, keywords, simPhrases } = {}) {
    if (this._isDestroyed) return;
    if (typeof chatHint === 'string') {
      this.options.chatHint = chatHint;
      const hintText = this.rootEl?.querySelector('.lcp-hint-text');
      if (hintText) hintText.textContent = chatHint;
    }
    if (Array.isArray(keywords)) {
      this.options.keywords = keywords;
      this._keywordHits.clear();
      this._countedMsgWords.clear();
      twitchChat.setActiveWatchWords(keywords);
      this._renderKeywords();
    }
    if (Array.isArray(simPhrases) || Array.isArray(keywords)) {
      if (Array.isArray(simPhrases)) this.options.simPhrases = simPhrases;
      twitchChat.setSimulationContext({
        words: this.options.keywords,
        phrases: this.options.simPhrases
      });
    }
  }

  _renderKeywords() {
    if (!this.keywordsWrapEl || !this.keywordsSectionEl) return;
    this._keywordChipNodes.clear();
    const list = this.options.keywords;
    if (!list || list.length === 0) {
      this.keywordsSectionEl.style.display = 'none';
      return;
    }

    this.keywordsSectionEl.style.display = 'flex';
    this.keywordsWrapEl.innerHTML = '';

    const frag = document.createDocumentFragment();
    list.slice(0, 12).forEach((word) => {
      const norm = twitchChat.normalizePhrase(word);
      const count = this._keywordHits.get(norm) || 0;
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'lcp-keyword-chip';
      chip.dataset.keyword = norm;
      chip.title = `Enviar "${word}" como prueba local`;
      chip.innerHTML = `
        <span class="lcp-kw-word">${twitchChat.escapeHtml(word)}</span>
        <span class="lcp-kw-count">${count}</span>
      `;
      const badge = chip.querySelector('.lcp-kw-count');
      this._keywordChipNodes.set(norm, { chip, badge, toggle: false, lastPulse: 0 });

      this._on(chip, 'click', () => {
        audio.playClick();
        const user = this.userInputEl?.value.trim() || this.options.defaultUser;
        twitchChat.injectLocalMessage({
          displayName: user,
          text: word,
          userColor: '#ffd700',
          source: 'local'
        });
      });
      frag.appendChild(chip);
    });
    this.keywordsWrapEl.appendChild(frag);
  }

  _bumpKeywordChip(word, messageId = null) {
    if (!word) return;
    const norm = twitchChat.normalizePhrase(word);
    if (messageId) {
      const dedupeKey = `${messageId}::${norm}`;
      if (this._countedMsgWords.has(dedupeKey)) return;
      this._countedMsgWords.add(dedupeKey);
      if (this._countedMsgWords.size > 300) {
        const first = this._countedMsgWords.values().next().value;
        this._countedMsgWords.delete(first);
      }
    }

    const next = (this._keywordHits.get(norm) || 0) + 1;
    this._keywordHits.set(norm, next);

    const entry = this._keywordChipNodes.get(norm);
    if (!entry) return;
    if (entry.badge) entry.badge.textContent = String(next);

    // Zero-reflow A/B twin animation with cooldown
    const now = performance.now();
    if (!perfManager.isFluid() && now - entry.lastPulse >= 200) {
      entry.lastPulse = now;
      entry.toggle = !entry.toggle;
      entry.chip.classList.remove('kw-pulse-a', 'kw-pulse-b');
      entry.chip.classList.add(entry.toggle ? 'kw-pulse-a' : 'kw-pulse-b');
    }
  }

  _triggerNeonRimPulse(accent = 'cyan') {
    if (!this.neonRimEl || this._isCollapsed) return;
    const now = performance.now();
    const cooldown = perfManager.isFluid() ? 280 : 170;
    if (now - this._lastRimPulse < cooldown) return;
    this._lastRimPulse = now;
    this._rimToggle = !this._rimToggle;

    this.neonRimEl.dataset.accent = accent;
    this.neonRimEl.classList.remove('rim-flash-a', 'rim-flash-b');
    this.neonRimEl.classList.add(this._rimToggle ? 'rim-flash-a' : 'rim-flash-b');
  }

  _bumpCounterPulse() {
    if (!this.counterEl) return;
    this.counterEl.textContent = `${twitchChat.messageCount} msgs`;
    const now = performance.now();
    if (perfManager.isFluid() || now - this._lastCounterPulse < 180) return;
    this._lastCounterPulse = now;
    this._counterToggle = !this._counterToggle;
    this.counterEl.classList.remove('counter-bump-a', 'counter-bump-b');
    this.counterEl.classList.add(this._counterToggle ? 'counter-bump-a' : 'counter-bump-b');
  }

  _hydrateHistory() {
    if (!this.feedEl) return;
    this.feedEl.innerHTML = '';
    this._msgElements.clear();

    const recent = twitchChat.getRecentMessages(18);
    const frag = document.createDocumentFragment();
    if (recent.length === 0) {
      frag.appendChild(this._createMessageNode({
        id: 'lcp_welcome',
        displayName: 'Ari Navidad',
        text: `Canal #${twitchChat.channel} listo. Las palabras del chat aparecerán aquí en vivo.`,
        isSystem: true,
        timeStr: this._nowTimeStr()
      }));
    } else {
      recent.forEach((msg) => frag.appendChild(this._createMessageNode(msg)));
    }
    this.feedEl.appendChild(frag);
    this._scrollToBottom(true);
  }

  _bindDOMEvents(q) {
    const btnSend = q('btn-send');
    const btnAutoSim = q('btn-auto-sim');
    const btnSimOne = q('btn-sim-one');
    const btnSimBurst = q('btn-sim-burst');
    const btnQuickSim = q('btn-quick-sim');
    const btnReconnect = q('btn-reconnect');
    const btnCollapse = q('btn-collapse');

    const submitLocal = () => {
      if (!this.msgInputEl) return;
      const raw = this.msgInputEl.value.trim();
      if (!raw) return;

      if (twitchChat.isCommandMessage(raw)) {
        this._showCommandWarning();
        this.msgInputEl.value = '';
        return;
      }

      const user = this.userInputEl?.value.trim() || this.options.defaultUser;
      audio.playClick();
      this.msgInputEl.value = '';
      this._hideCommandWarning();

      twitchChat.injectLocalMessage({
        displayName: user,
        text: raw,
        userColor: '#ffd700',
        source: 'local'
      });
    };

    if (btnSend) {
      this._on(btnSend, 'click', (e) => {
        e.preventDefault();
        submitLocal();
      });
    }

    if (this.msgInputEl) {
      this._on(this.msgInputEl, 'keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          submitLocal();
        }
      });
      this._on(this.msgInputEl, 'input', () => {
        if (twitchChat.isCommandMessage(this.msgInputEl.value)) {
          this._showCommandWarning();
        } else {
          this._hideCommandWarning();
        }
      });
    }

    if (btnAutoSim) {
      this._on(btnAutoSim, 'click', (e) => {
        e.preventDefault();
        audio.playClick();
        twitchChat.toggleAutoSimulation({
          words: this.options.keywords,
          phrases: this.options.simPhrases,
          intervalMs: this.options.simIntervalMs
        });
      });
    }

    if (btnQuickSim) {
      this._on(btnQuickSim, 'click', (e) => {
        e.preventDefault();
        audio.playClick();
        if (!twitchChat.isSimulating) {
          twitchChat.startAutoSimulation({
            words: this.options.keywords,
            phrases: this.options.simPhrases,
            intervalMs: this.options.simIntervalMs
          });
        }
      });
    }

    if (btnSimOne) {
      this._on(btnSimOne, 'click', (e) => {
        e.preventDefault();
        audio.playClick();
        twitchChat.simulateChatMessage();
      });
    }

    if (btnSimBurst) {
      this._on(btnSimBurst, 'click', (e) => {
        e.preventDefault();
        audio.playClick();
        twitchChat.simulateBurst(5, 130);
      });
    }

    if (btnReconnect) {
      this._on(btnReconnect, 'click', (e) => {
        e.preventDefault();
        audio.playClick();
        twitchChat.reconnect();
      });
    }

    if (btnCollapse) {
      this._on(btnCollapse, 'click', (e) => {
        e.preventDefault();
        audio.playClick();
        this._isCollapsed = !this._isCollapsed;
        this.rootEl.classList.toggle('is-collapsed', this._isCollapsed);
        if (this.options.onCollapseChange) {
          this.options.onCollapseChange(this._isCollapsed);
        }
      });
    }

    if (this.feedEl) {
      this._on(this.feedEl, 'scroll', () => {
        const distFromBottom = this.feedEl.scrollHeight - this.feedEl.scrollTop - this.feedEl.clientHeight;
        this._userScrolledUp = distFromBottom > 36;
        if (this.scrollBottomBtnEl) {
          this.scrollBottomBtnEl.style.display = this._userScrolledUp ? 'inline-flex' : 'none';
        }
      }, { passive: true });
    }

    if (this.scrollBottomBtnEl) {
      this._on(this.scrollBottomBtnEl, 'click', () => {
        this._userScrolledUp = false;
        this._scrollToBottom(true);
      });
    }
  }

  _bindTwitchEvents() {
    this._unsubs.push(
      twitchChat.onChatEvent((payload) => {
        if (this._isDestroyed) return;
        const hasKeywords = payload.matchedWords && payload.matchedWords.length > 0;
        this._enqueueMessage({
          id: payload.id,
          displayName: payload.displayName,
          text: payload.rawText,
          userColor: payload.userColor,
          source: payload.source,
          matchedWords: payload.matchedWords || [],
          timeStr: this._nowTimeStr()
        });

        if (hasKeywords) {
          payload.matchedWords.forEach((w) => this._bumpKeywordChip(w, payload.id));
          this._triggerNeonRimPulse('gold');
        } else {
          this._triggerNeonRimPulse('cyan');
        }
      })
    );

    this._unsubs.push(
      twitchChat.onWordHighlight(({ messageId, matchedWords, tag, accent }) => {
        if (this._isDestroyed) return;
        this._applyHighlightToMessage(messageId, matchedWords, tag, accent);
        if (matchedWords && matchedWords.length > 0) {
          matchedWords.forEach((w) => this._bumpKeywordChip(w, messageId));
        }
        this._triggerNeonRimPulse(accent || 'gold');
      })
    );

    this._unsubs.push(
      twitchChat.onStatusChange((connected, label, state) => {
        if (this._isDestroyed) return;
        this._updateConnectionUI(connected, label, state);
      })
    );

    this._unsubs.push(
      twitchChat.onSimulationChange(({ active }) => {
        if (this._isDestroyed) return;
        this._updateSimUI(active);
      })
    );
  }

  _enqueueMessage(msg) {
    this._pendingMsgs.push(msg);
    if (this._flushRafId !== null || this._flushTimerId !== null) return;

    const batchMs = perfManager.getChatBatchIntervalMs();
    if (batchMs > 0) {
      this._flushTimerId = setTimeout(() => {
        this._flushTimerId = null;
        this._flushPendingMessages();
      }, batchMs);
    } else {
      this._flushRafId = requestAnimationFrame(() => {
        this._flushRafId = null;
        this._flushPendingMessages();
      });
    }
  }

  _flushPendingMessages() {
    if (this._isDestroyed || !this.feedEl || this._pendingMsgs.length === 0) return;

    const batch = this._pendingMsgs.splice(0);
    const frag = document.createDocumentFragment();
    for (let i = 0; i < batch.length; i++) {
      frag.appendChild(this._createMessageNode(batch[i]));
    }
    this.feedEl.appendChild(frag);

    const maxVisible = perfManager.isFluid()
      ? Math.min(35, this.options.maxVisibleMessages)
      : this.options.maxVisibleMessages;

    while (this.feedEl.children.length > maxVisible) {
      const oldest = this.feedEl.firstElementChild;
      if (oldest && oldest.dataset.msgId) {
        this._msgElements.delete(oldest.dataset.msgId);
      }
      if (oldest) this.feedEl.removeChild(oldest);
    }

    this._bumpCounterPulse();

    if (!this._userScrolledUp) {
      this._scrollToBottom(false);
    } else if (this.scrollBottomBtnEl) {
      this.scrollBottomBtnEl.style.display = 'inline-flex';
    }
  }

  _createMessageNode(msg) {
    const el = document.createElement('div');
    const hasMatch = msg.matchedWords && msg.matchedWords.length > 0;
    el.className = [
      'twitch-msg-item',
      'lcp-msg-item',
      msg.isSystem ? 'msg-system' : '',
      msg.isCorrect ? 'msg-correct' : '',
      hasMatch ? `msg-game-hit hit-${msg.gameAccent || 'cyan'}` : '',
      msg.source === 'simulation' ? 'msg-sim' : '',
      msg.source === 'local' ? 'msg-local' : ''
    ].filter(Boolean).join(' ');

    if (msg.id) {
      el.dataset.msgId = msg.id;
      el.dataset.rawText = msg.text || '';
      this._msgElements.set(msg.id, el);
    }

    const badgeIcon = msg.isSystem
      ? '🔔'
      : (msg.isCorrect ? '⭐' : (msg.source === 'simulation' ? '🤖' : (msg.source === 'local' ? '🧪' : '💬')));

    const formattedText = msg.isSystem
      ? twitchChat.escapeHtml(msg.text)
      : twitchChat.formatHighlightedText(msg.text, msg.matchedWords || []);

    el.innerHTML = `
      <span class="twitch-msg-time">${twitchChat.escapeHtml(msg.timeStr || this._nowTimeStr())}</span>
      <span class="twitch-msg-badge">${badgeIcon}</span>
      <span class="twitch-msg-author" style="color: ${twitchChat.escapeHtml(msg.userColor || '#00f0ff')}">${twitchChat.escapeHtml(msg.displayName)}:</span>
      <span class="twitch-msg-content" data-role="content">${formattedText}</span>
      ${msg.gameTag ? `<span class="twitch-msg-game-tag tag-${twitchChat.escapeHtml(msg.gameAccent || 'cyan')}">${twitchChat.escapeHtml(msg.gameTag)}</span>` : ''}
    `;

    return el;
  }

  _applyHighlightToMessage(messageId, matchedWords = [], tag = '', accent = 'cyan') {
    // Update pending queued message if not yet flushed to DOM (zero double-repaint!)
    const pending = this._pendingMsgs.find((m) => m.id === messageId);
    if (pending) {
      pending.matchedWords = [...new Set([...(pending.matchedWords || []), ...matchedWords])];
      pending.gameTag = tag;
      pending.gameAccent = accent;
      return;
    }

    const el = this._msgElements.get(messageId);
    if (!el) return;

    el.classList.add('msg-game-hit', `hit-${accent}`);
    const contentEl = el.querySelector('[data-role="content"]');
    const rawText = el.dataset.rawText || '';
    if (contentEl && rawText && matchedWords.length > 0) {
      contentEl.innerHTML = twitchChat.formatHighlightedText(rawText, matchedWords);
    }

    if (tag) {
      let tagEl = el.querySelector('.twitch-msg-game-tag');
      if (!tagEl) {
        tagEl = document.createElement('span');
        el.appendChild(tagEl);
      }
      tagEl.className = `twitch-msg-game-tag tag-${accent}`;
      tagEl.textContent = tag;
    }
  }

  _updateConnectionUI(connected, label, state) {
    if (!this.statusDotEl || !this.statusBadgeEl || !this.statusTextEl) return;

    let dotClass = 'disconnected';
    let badgeClass = 'status-offline';
    let text = 'OFFLINE';

    if (connected) {
      dotClass = 'connected';
      badgeClass = 'status-live';
      text = 'EN VIVO';
    } else if (state === 'connecting' || state === 'reconnecting') {
      dotClass = 'connecting';
      badgeClass = 'status-connecting';
      text = state === 'reconnecting' ? 'RECONECTANDO' : 'CONECTANDO';
    }

    if (twitchChat.isSimulating && !connected) {
      badgeClass = 'status-sim';
      text = 'SIMULACIÓN';
    }

    this.statusDotEl.className = `twitch-status-dot ${dotClass}`;
    this.statusBadgeEl.className = `lcp-status-badge ${badgeClass}`;
    this.statusTextEl.textContent = text;

    if (this.offlineHintEl) {
      this.offlineHintEl.style.display = (!connected && !twitchChat.isSimulating) ? 'flex' : 'none';
    }
  }

  _updateSimUI(active) {
    if (this.btnAutoSimEl) {
      this.btnAutoSimEl.classList.toggle('sim-active', active);
    }
    if (this.simToggleLabelEl) {
      this.simToggleLabelEl.textContent = active ? 'Simulador: ON' : 'Simulador: OFF';
    }
    this._updateConnectionUI(twitchChat.isConnected, twitchChat.statusLabel, twitchChat.connectionState);
  }

  _showCommandWarning() {
    if (this.cmdWarningEl) this.cmdWarningEl.style.display = 'block';
  }

  _hideCommandWarning() {
    if (this.cmdWarningEl) this.cmdWarningEl.style.display = 'none';
  }

  _scrollToBottom(force) {
    if (!this.feedEl) return;
    this.feedEl.scrollTop = this.feedEl.scrollHeight;
    if (force && this.scrollBottomBtnEl) {
      this.scrollBottomBtnEl.style.display = 'none';
    }
  }

  _nowTimeStr() {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  }

  _on(target, event, handler, options) {
    if (!target) return;
    target.addEventListener(event, handler, options);
    this._domCleanups.push(() => target.removeEventListener(event, handler, options));
  }

  destroy() {
    if (this._isDestroyed) return;
    this._isDestroyed = true;

    if (this._flushRafId !== null) {
      cancelAnimationFrame(this._flushRafId);
      this._flushRafId = null;
    }
    if (this._flushTimerId !== null) {
      clearTimeout(this._flushTimerId);
      this._flushTimerId = null;
    }
    this._pendingMsgs = [];

    this._unsubs.forEach((unsub) => {
      try { unsub(); } catch (_) {}
    });
    this._unsubs = [];

    this._domCleanups.forEach((cleanup) => {
      try { cleanup(); } catch (_) {}
    });
    this._domCleanups = [];

    this._msgElements.clear();
    this._keywordHits.clear();
    this._keywordChipNodes.clear();
    this._countedMsgWords.clear();
    twitchChat.clearActiveWatchWords();
    twitchChat.clearSimulationContext();

    if (this.container) {
      this.container.innerHTML = '';
    }
    this.rootEl = null;
    this.neonRimEl = null;
  }
}

/**
 * Enhances the existing static Twitch chat docks inside Minigames 1-5
 * with an Auto-Simulation toggle, status dot sync, and zero-reflow neon rim pulse.
 */
export function enhanceLegacyChatPanels() {
  const legacyRims = [];
  for (let i = 1; i <= 5; i++) {
    const simBtn = document.getElementById(`m${i}-btn-dock-sim`);
    const sidebar = document.getElementById(`m${i}-right-sidebar`);
    if (sidebar && !sidebar.querySelector('.lcp-neon-rim')) {
      const rim = document.createElement('div');
      rim.className = 'lcp-neon-rim';
      rim.setAttribute('aria-hidden', 'true');
      sidebar.appendChild(rim);
      legacyRims.push({ idx: i, rim, toggle: false, lastPulse: 0 });
    }

    if (!simBtn || simBtn.dataset.enhanced === 'true') continue;
    simBtn.dataset.enhanced = 'true';

    const parent = simBtn.parentElement;
    if (!parent) continue;

    const autoBtn = document.createElement('button');
    autoBtn.type = 'button';
    autoBtn.className = 'fn-btn fn-btn-cyan lcp-legacy-autosim';
    autoBtn.style.cssText = 'padding: 5px 10px; font-size: 0.76rem; width: 100%;';
    autoBtn.title = 'Activa/desactiva tráfico automático simulado si el chat está sin actividad';
    autoBtn.innerHTML = '<span>⚡</span> <span class="autosim-txt">Auto-Simulación: OFF</span>';

    autoBtn.addEventListener('click', (e) => {
      e.preventDefault();
      audio.playClick();
      twitchChat.toggleAutoSimulation({ intervalMs: 1600 });
    });

    parent.appendChild(autoBtn);

    twitchChat.onSimulationChange(({ active }) => {
      autoBtn.classList.toggle('sim-active', active);
      const txt = autoBtn.querySelector('.autosim-txt');
      if (txt) txt.textContent = active ? 'Auto-Simulación: ON' : 'Auto-Simulación: OFF';
    });
  }

  // Pulse ONLY the active legacy sidebar rim when chat messages arrive
  if (legacyRims.length > 0) {
    twitchChat.onChatEvent((payload) => {
      const view = perfManager.activeView;
      if (!view || !view.startsWith('minigame')) return;
      const idx = Number(view.replace('minigame', ''));
      const entry = legacyRims.find((r) => r.idx === idx);
      if (!entry) return;
      const now = performance.now();
      if (now - entry.lastPulse < 200) return;
      entry.lastPulse = now;
      entry.toggle = !entry.toggle;
      entry.rim.dataset.accent = payload.matchedWords?.length ? 'gold' : 'cyan';
      entry.rim.classList.remove('rim-flash-a', 'rim-flash-b');
      entry.rim.classList.add(entry.toggle ? 'rim-flash-a' : 'rim-flash-b');
    });
  }

  twitchChat.syncStatusUI();
}
