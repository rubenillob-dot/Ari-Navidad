/**
 * Ari-Navidad Application Entry Point
 * Coordinates global state, SPA views, Web Audio synthesizer, falling snow,
 * Minigames 1, 2, 3, 4 & 5 validation and Christmas Roulette mechanics.
 */

import { router } from './modules/router.js';
import { audio } from './modules/audio.js';
import { perfManager } from './modules/performance.js';
import { SnowSystem } from './modules/snow.js';
import { MinigameSongGuesser } from './modules/minigame1.js';
import { MinigameKaraoke } from './modules/minigame2.js';
import { MinigameEmojiEnigma } from './modules/minigame3.js';
import { MinigameGrinchHeist } from './modules/minigame4.js';
import { MinigameTwitchShowdown } from './modules/minigame5.js';
import { ChristmasRoulette } from './modules/roulette.js';
import { twitchChat } from './modules/twitch-chat.js';
import { enhanceLegacyChatPanels } from './modules/live-chat-panel.js';
import { GameHost } from './modules/game-engine.js';
import { gameRegistry } from './modules/game-registry.js';

// Central Application State
const appState = {
  spinsAvailable: 0,
  hasWonMinigame: false,
  minigame2Winner: null,
  minigame3Winner: null,
  minigame4Winner: null,
  minigame5Winner: null,
  prizesWon: []
};

// UI Elements
let audioToggleBtn, audioIcon, audioText, toastNotice, toastMessage, toastIcon;
let modalVictory, btnModalGoRoulette, btnModalVictoryLobby;
let modalKaraokeVictory, karaokeWinnerName, karaokeWinnerDetails, karaokeVictorySub, btnKaraokeGoRoulette, btnKaraokeVictoryLobby;
let modalMinigameVictory, minigameWinnerName, minigameWinnerDetails, minigameVictorySub, minigameWinnerIcon, btnMinigameGoRoulette, btnMinigameVictoryLobby;
let modalPrizeWon, wonPrizeIcon, wonPrizeName, wonPrizeDesc, btnClaimChat, btnPrizeDone;
let modalPassedSubtitle;
let toastTimeout = null;

function showToast(message, icon = '🔒') {
  if (toastNotice && toastMessage) {
    toastMessage.textContent = message;
    if (toastIcon) toastIcon.textContent = icon;
    toastNotice.classList.add('toast-show');

    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => {
      toastNotice.classList.remove('toast-show');
    }, 2800);
  }
}

function initApp() {
  console.log('🎄 Ari-Navidad: Initializing App & Minigames...');

  // Initialize router
  router.init();

  // Initialize Twitch Chat Bridge
  twitchChat.initDOM();
  window.ariTwitchChat = twitchChat;

  // Cache DOM elements
  audioToggleBtn = document.getElementById('audio-toggle');
  audioIcon = document.getElementById('audio-icon');
  audioText = document.getElementById('audio-text');
  toastNotice = document.getElementById('toast-notice');
  toastMessage = document.getElementById('toast-message');
  toastIcon = document.getElementById('toast-icon');

  // Minigame 1 Modal
  modalVictory = document.getElementById('modal-victory');
  btnModalGoRoulette = document.getElementById('btn-modal-go-roulette');
  btnModalVictoryLobby = document.getElementById('btn-modal-victory-lobby');

  // Minigame 2 Modal
  modalKaraokeVictory = document.getElementById('modal-karaoke-victory');
  karaokeWinnerName = document.getElementById('karaoke-winner-name');
  karaokeWinnerDetails = document.getElementById('karaoke-winner-details');
  karaokeVictorySub = document.getElementById('karaoke-victory-sub');
  btnKaraokeGoRoulette = document.getElementById('btn-karaoke-go-roulette');
  btnKaraokeVictoryLobby = document.getElementById('btn-karaoke-victory-lobby');

  // Minigames 3, 4 & 5 Victory Modal
  modalMinigameVictory = document.getElementById('modal-minigame-victory');
  minigameWinnerName = document.getElementById('minigame-winner-name');
  minigameWinnerDetails = document.getElementById('minigame-winner-details');
  minigameVictorySub = document.getElementById('minigame-victory-sub');
  minigameWinnerIcon = document.getElementById('minigame-winner-icon');
  btnMinigameGoRoulette = document.getElementById('btn-minigame-go-roulette');
  btnMinigameVictoryLobby = document.getElementById('btn-minigame-victory-lobby');

  // Roulette Prize Modal
  modalPrizeWon = document.getElementById('modal-prize-won');
  wonPrizeIcon = document.getElementById('won-prize-icon');
  wonPrizeName = document.getElementById('won-prize-name');
  wonPrizeDesc = document.getElementById('won-prize-desc');
  modalPassedSubtitle = document.getElementById('modal-passed-subtitle');
  btnClaimChat = document.getElementById('btn-claim-chat');
  btnPrizeDone = document.getElementById('btn-prize-done');

  // 1. Initialize GPU-optimized Snow & Chat Sparkle Canvas System
  const snowSystem = new SnowSystem('snow-canvas');
  window.ariSnow = snowSystem;
  window.ariPerf = perfManager;

  // 2. Initialize Roulette with App State
  const roulette = new ChristmasRoulette(appState, (prize, isDemo) => {
    // Show Prize Won Modal (GTA Mission Passed Style)
    if (wonPrizeIcon) wonPrizeIcon.textContent = prize.icon;
    if (wonPrizeName) wonPrizeName.textContent = prize.name.toUpperCase();
    if (modalPassedSubtitle) {
      modalPassedSubtitle.textContent = isDemo ? 'MODO DEMOSTRACIÓN • TIRO DE PRUEBA' : 'MISSION PASSED • RECOMPENSA DE LEONIDA';
    }
    if (wonPrizeDesc) {
      wonPrizeDesc.textContent = `¡Felicidades! Has conseguido "${prize.name}" (Rareza: ${prize.rarity}) con una probabilidad exacta del ${prize.rate}%.`;
    }
    if (modalPrizeWon) modalPrizeWon.classList.add('modal-show');
  });

  // Helper for Minigames 3, 4, 5 victory modal
  const showMinigameVictoryModal = (winData) => {
    roulette.updateControlsState();
    if (minigameWinnerName) {
      minigameWinnerName.textContent = winData.winner.toUpperCase();
    }
    if (minigameVictorySub) {
      minigameVictorySub.textContent = `FIN DE LAS 25 RONDAS • ¡CAMPEÓN ${winData.gameName.toUpperCase()}!`;
    }
    if (minigameWinnerDetails) {
      minigameWinnerDetails.textContent = `¡${winData.winner} fue el más rápido y certero con ${winData.score} aciertos en 25 rondas (velocidad media: ${winData.avgSpeed}s)! Se desbloquea 1 tirada oficial en la Ruleta Navideña VIP.`;
    }
    if (modalMinigameVictory) {
      modalMinigameVictory.classList.add('modal-show');
    }
  };

  // 3. Initialize Minigame 1 (Adivina la Canción)
  const minigame1 = new MinigameSongGuesser(appState, () => {
    roulette.updateControlsState();
    if (modalVictory) modalVictory.classList.add('modal-show');
  });

  // 4. Initialize Minigame 2 (Karaoke Navideño Vice City - 20 Rondas Anti-Delay)
  const minigame2 = new MinigameKaraoke(appState, (winData) => {
    roulette.updateControlsState();
    if (karaokeWinnerName) {
      karaokeWinnerName.textContent = winData.winner.toUpperCase();
    }
    if (karaokeVictorySub) {
      karaokeVictorySub.textContent = winData.isTied
        ? 'FIN DE LAS 20 RONDAS • ¡DESEMPATE AL AZAR!'
        : 'FIN DE LAS 20 RONDAS • ¡CAMPEÓN GENERAL!';
    }
    if (karaokeWinnerDetails) {
      karaokeWinnerDetails.textContent = winData.isTied
        ? `¡Hubo un empate en la cima y la ruleta del destino ha elegido a ${winData.winner}! Con ${winData.score} aciertos en 20 rondas. ¡1 tirada exclusiva lista en la Ruleta!`
        : `¡Líder indiscutible con ${winData.score} aciertos en 20 rondas! Ha ganado 1 tirada exclusiva en la Ruleta Navideña.`;
    }
    if (modalKaraokeVictory) {
      modalKaraokeVictory.classList.add('modal-show');
    }
  });

  // 5. Initialize Minigame 3 (Winterfest Emoji Enigma - 25 Rondas)
  const minigame3 = new MinigameEmojiEnigma(appState, (winData) => {
    showMinigameVictoryModal(winData);
  });

  // 6. Initialize Minigame 4 (El Gran Atraco del Grinch - 25 Rondas)
  const minigame4 = new MinigameGrinchHeist(appState, (winData) => {
    showMinigameVictoryModal(winData);
  });

  // 7. Initialize Minigame 5 (Twitch Showdown: Anagrama - 25 Rondas)
  const minigame5 = new MinigameTwitchShowdown(appState, (winData) => {
    showMinigameVictoryModal(winData);
  });

  // 8. Initialize Modular Arcade Host for Games 06-25 (Zero-Leak Lifecycle + LiveChatPanel)
  const gameHost = new GameHost({
    appState,
    onVictory: (winData) => {
      showMinigameVictoryModal(winData);
    }
  });
  gameHost.initDOM();

  // Enhance Legacy Chat Docks (Minigames 1-5) with Auto-Simulation & live status sync
  enhanceLegacyChatPanels();

  // Expose minigame instances and global bridges
  window.ariKaraokeInstance = minigame2;
  window.ariRouter = router;
  window.ariMinigame1 = minigame1;
  window.ariMinigame2 = minigame2;
  window.ariMinigame3 = minigame3;
  window.ariMinigame4 = minigame4;
  window.ariMinigame5 = minigame5;
  window.ariRoulette = roulette;
  window.ariGameHost = gameHost;
  window.ariGameRegistry = gameRegistry;

  // Always redraw wheel when switching to roulette view
  router.onViewChange((viewKey) => {
    if (viewKey === 'roulette') {
      roulette.drawWheel(roulette.currentRotation);
      roulette.updateControlsState();
    }
  });

  // Quality / Animations Mode Toggle (Alta vs Fluida 60 FPS)
  const qualityToggleBtn = document.getElementById('quality-toggle');
  const qualityIcon = document.getElementById('quality-icon');
  const qualityText = document.getElementById('quality-text');

  const syncQualityButtonUI = (mode) => {
    const isFluid = mode === 'fluid';
    if (qualityToggleBtn) {
      qualityToggleBtn.classList.toggle('mode-fluid', isFluid);
      qualityToggleBtn.setAttribute('aria-pressed', isFluid ? 'true' : 'false');
    }
    if (qualityIcon) qualityIcon.textContent = isFluid ? '⚡' : '✨';
    if (qualityText) qualityText.textContent = isFluid ? 'Fluida' : 'Alta';
  };

  syncQualityButtonUI(perfManager.getMode());
  perfManager.onModeChange((mode) => {
    syncQualityButtonUI(mode);
    try {
      window.dispatchEvent(new CustomEvent('ari:quality-change', { detail: { mode } }));
    } catch (_) {}
  });

  window.ariSetQualityMode = (mode) => {
    perfManager.setMode(mode);
  };

  if (qualityToggleBtn) {
    qualityToggleBtn.onclick = (e) => {
      e.preventDefault();
      audio.playClick();
      const next = perfManager.toggleMode();
      if (next === 'fluid') {
        showToast('⚡ Modo Fluido activado: 60 FPS máximos para directo y minijuegos', '⚡');
      } else {
        showToast('✨ Modo Calidad Alta activado: nieve, luces y brillos Vicefest', '✨');
      }
    };
  }

  // Global Zero-Reflow Chat Activity Visual Feedback (Header Pill + Snow Canvas Sparks)
  const chatPillEl = document.getElementById('twitch-ws-pill');
  const chatRippleEl = document.getElementById('twitch-ws-ripple');
  const chatActivityBadge = document.getElementById('twitch-chat-activity-badge');
  let cachedPillOrigin = null;
  let lastHeaderChatPulse = 0;
  let headerPulseToggle = false;
  let pillResizeTimer = null;

  const updatePillOrigin = () => {
    if (!chatPillEl || !chatPillEl.getBoundingClientRect) return;
    const rect = chatPillEl.getBoundingClientRect();
    if (rect.width > 0) {
      cachedPillOrigin = {
        x: rect.left + rect.width * 0.5,
        y: rect.top + rect.height * 0.5
      };
    }
  };

  updatePillOrigin();
  window.addEventListener('resize', () => {
    clearTimeout(pillResizeTimer);
    pillResizeTimer = setTimeout(updatePillOrigin, 150);
  }, { passive: true });

  const triggerGlobalChatFeedback = (accent = 'cyan', sparkCount = 2) => {
    const now = performance.now();
    const minInterval = perfManager.isFluid() ? 260 : 150;
    if (now - lastHeaderChatPulse < minInterval) return;
    lastHeaderChatPulse = now;
    headerPulseToggle = !headerPulseToggle;

    if (chatPillEl) {
      chatPillEl.dataset.accent = accent;
      chatPillEl.classList.remove('pill-pulse-a', 'pill-pulse-b');
      chatPillEl.classList.add(headerPulseToggle ? 'pill-pulse-a' : 'pill-pulse-b');
    }
    if (chatRippleEl) {
      chatRippleEl.classList.remove('ripple-a', 'ripple-b');
      chatRippleEl.classList.add(headerPulseToggle ? 'ripple-a' : 'ripple-b');
    }
    if (chatActivityBadge) {
      chatActivityBadge.classList.remove('spark-a', 'spark-b');
      chatActivityBadge.classList.add(headerPulseToggle ? 'spark-a' : 'spark-b');
    }
    if (snowSystem) {
      snowSystem.spawnChatSpark({ accent, count: sparkCount, origin: cachedPillOrigin });
    }
  };

  twitchChat.onChatEvent((payload) => {
    const isHit = payload.matchedWords && payload.matchedWords.length > 0;
    triggerGlobalChatFeedback(isHit ? 'gold' : 'cyan', isHit ? 4 : 2);
  });

  twitchChat.onWordHighlight(({ accent }) => {
    triggerGlobalChatFeedback(accent || 'gold', 4);
  });

  // Audio Control Button Setup
  if (audioToggleBtn) {
    audioToggleBtn.onclick = (e) => {
      e.preventDefault();
      const isUnmuted = audio.toggleMute();
      if (isUnmuted) {
        audioIcon.textContent = '🔊';
        audioText.textContent = 'Sonido On';
        audioToggleBtn.classList.add('audio-active');
        showToast('Música navideña y efectos activados 🎵', '🔊');
      } else {
        audioIcon.textContent = '🔇';
        audioText.textContent = 'Audio Off';
        audioToggleBtn.classList.remove('audio-active');
        showToast('Audio desactivado', '🔇');
      }
    };
  }

  // Lobby Card 1: Adivina la Canción Navideña (Play Now)
  const card1 = document.getElementById('card-minigame-1');
  const btnPlayMinigame1 = document.getElementById('btn-play-minigame1');
  
  const startMinigameAction = (e) => {
    if (e) e.preventDefault();
    audio.playClick();
    router.navigateTo('minigame1');
    minigame1.startQuiz();
  };

  if (card1) card1.onclick = startMinigameAction;
  if (btnPlayMinigame1) {
    btnPlayMinigame1.onclick = (e) => {
      e.stopPropagation();
      startMinigameAction(e);
    };
  }

  // Lobby Card 2: Karaoke Navideño Vice City (Play Now)
  const card2 = document.getElementById('card-minigame-2');
  const btnPlayMinigame2 = document.getElementById('btn-play-minigame2');

  const startMinigame2Action = (e) => {
    if (e) e.preventDefault();
    audio.playClick();
    router.navigateTo('minigame2');
    minigame2.startNewGame();
  };

  if (card2) card2.onclick = startMinigame2Action;
  if (btnPlayMinigame2) {
    btnPlayMinigame2.onclick = (e) => {
      e.stopPropagation();
      startMinigame2Action(e);
    };
  }

  // Lobby Card 3: Winterfest Emoji Enigma (Día 3)
  const card3 = document.getElementById('card-minigame-3');
  const btnPlayMinigame3 = document.getElementById('btn-play-minigame3');

  const startMinigame3Action = (e) => {
    if (e) e.preventDefault();
    audio.playClick();
    router.navigateTo('minigame3');
    minigame3.startNewGame();
  };

  if (card3) card3.onclick = startMinigame3Action;
  if (btnPlayMinigame3) {
    btnPlayMinigame3.onclick = (e) => {
      e.stopPropagation();
      startMinigame3Action(e);
    };
  }

  // Lobby Card 4: El Gran Atraco del Grinch (Día 4)
  const card4 = document.getElementById('card-minigame-4');
  const btnPlayMinigame4 = document.getElementById('btn-play-minigame4');

  const startMinigame4Action = (e) => {
    if (e) e.preventDefault();
    audio.playClick();
    router.navigateTo('minigame4');
    minigame4.startNewGame();
  };

  if (card4) card4.onclick = startMinigame4Action;
  if (btnPlayMinigame4) {
    btnPlayMinigame4.onclick = (e) => {
      e.stopPropagation();
      startMinigame4Action(e);
    };
  }

  // Lobby Card 5: Twitch Showdown - Anagrama de Vice City (Día 5)
  const card5 = document.getElementById('card-minigame-5');
  const btnPlayMinigame5 = document.getElementById('btn-play-minigame5');

  const startMinigame5Action = (e) => {
    if (e) e.preventDefault();
    audio.playClick();
    router.navigateTo('minigame5');
    minigame5.startNewGame();
  };

  if (card5) card5.onclick = startMinigame5Action;
  if (btnPlayMinigame5) {
    btnPlayMinigame5.onclick = (e) => {
      e.stopPropagation();
      startMinigame5Action(e);
    };
  }

  // Open any of the 25 catalog minigames with deterministic teardown & mounting
  const openCatalogGame = (numOrId, options = {}) => {
    const meta = typeof numOrId === 'number' || /^\d+$/.test(String(numOrId))
      ? gameRegistry.getByNumber(Number(numOrId))
      : gameRegistry.getById(String(numOrId));

    if (!meta) return;

    if (meta.legacyViewKey) {
      if (meta.number === 1) startMinigameAction();
      else if (meta.number === 2) startMinigame2Action();
      else if (meta.number === 3) startMinigame3Action();
      else if (meta.number === 4) startMinigame4Action();
      else if (meta.number === 5) startMinigame5Action();
      return;
    }

    audio.playClick();
    router.navigateTo('arcade-host');
    const GameClass = gameRegistry.getGameClass(meta.id);
    gameHost.mountGame(meta, GameClass, options);
  };

  // Global direct access bridges (all 25 games)
  window.ariPlayMinigame = (numOrId) => {
    openCatalogGame(numOrId);
  };
  window.ariOpenGame = (gameId) => {
    openCatalogGame(gameId);
  };

  // Prev / Next Game Quick Switcher inside #view-arcade-host
  const btnPrevArcade = document.getElementById('arcade-btn-prev-game');
  const btnNextArcade = document.getElementById('arcade-btn-next-game');
  if (btnPrevArcade) {
    btnPrevArcade.onclick = (e) => {
      e.preventDefault();
      const curNum = gameHost.currentMeta ? gameHost.currentMeta.number : 6;
      const prevNum = curNum <= 1 ? 25 : curNum - 1;
      openCatalogGame(prevNum, { direction: 'prev' });
    };
  }
  if (btnNextArcade) {
    btnNextArcade.onclick = (e) => {
      e.preventDefault();
      const curNum = gameHost.currentMeta ? gameHost.currentMeta.number : 6;
      const nextNum = curNum >= 25 ? 1 : curNum + 1;
      openCatalogGame(nextNum, { direction: 'next' });
    };
  }

  // Render Lobby Selector for Games 06-25 with Category Filters & Live Search
  const setupArcadeCatalogUI = () => {
    const gridEl = document.getElementById('arcade-catalog-grid');
    const filtersEl = document.getElementById('arcade-filter-pills');
    const searchInput = document.getElementById('arcade-catalog-search');
    const progressEl = document.getElementById('arcade-catalog-progress');
    if (!gridEl) return;

    let activeCategory = 'Todos';
    let searchQuery = '';

    const updateProgressBadge = () => {
      if (!progressEl) return;
      const activeCount = gameRegistry.getImplementedCount();
      const total = gameRegistry.getAll().length;
      const readySlots = total - activeCount;
      progressEl.textContent = readySlots > 0
        ? `⚡ ${activeCount} / ${total} Activos · ${readySlots} Motores Listos`
        : `🏆 ${total} / ${total} Minijuegos Activos`;
    };

    const renderGrid = () => {
      const q = twitchChat.normalizePhrase(searchQuery);
      const games = gameRegistry.getAll().filter((g) => g.number >= 6).filter((g) => {
        if (activeCategory !== 'Todos' && g.category !== activeCategory) return false;
        if (!q) return true;
        const haystack = twitchChat.normalizePhrase(
          `${g.number} ${g.title} ${g.subtitle} ${g.category} ${g.description} ${(g.keywords || []).join(' ')}`
        );
        return haystack.includes(q);
      });

      gridEl.innerHTML = '';
      if (games.length === 0) {
        gridEl.innerHTML = `
          <div class="arcade-catalog-empty">
            <span>❄️</span>
            <p>No hay minijuegos que coincidan con ese filtro.</p>
          </div>
        `;
        return;
      }

      const frag = document.createDocumentFragment();
      games.forEach((g) => {
        const card = document.createElement('article');
        const btnClass = g.accent === 'pink'
          ? 'fn-btn-pink'
          : (g.accent === 'gold' ? 'fn-btn-gold' : 'fn-btn-cyan');

        card.className = `game-card arcade-catalog-card ${g.implemented ? 'card-active' : 'card-blueprint'} has-snow-cap`;
        card.id = `card-minigame-${g.number}`;
        card.innerHTML = `
          <div class="card-candy-border"></div>
          <span class="card-badge-status ${g.implemented ? 'badge-open' : 'badge-engine-ready'}">
            ${g.implemented ? '⭐ DISPONIBLE' : '⚡ MOTOR LISTO'}
          </span>
          <div class="card-icon-wrapper">
            <span class="card-hat">🎅</span>
            <span>${g.icon}</span>
          </div>
          <span class="card-meta-num">Minijuego ${String(g.number).padStart(2, '0')} • ${twitchChat.escapeHtml(g.category)}</span>
          <h4 class="card-title">${twitchChat.escapeHtml(g.title)}</h4>
          <p class="card-desc">${twitchChat.escapeHtml(g.description)}</p>
          <div class="arcade-card-keywords">
            ${(g.keywords || []).slice(0, 4).map((w) => `<span class="arcade-kw-pill">${twitchChat.escapeHtml(w)}</span>`).join('')}
          </div>
          <div class="card-action">
            <button type="button" class="fn-btn ${btnClass}">
              <span>${g.implemented ? g.icon : '🧪'}</span> ${g.implemented ? '¡JUGAR AHORA!' : 'PROBAR MOTOR'}
            </button>
          </div>
        `;

        card.onclick = () => openCatalogGame(g.id);
        const btn = card.querySelector('button');
        if (btn) {
          btn.onclick = (e) => {
            e.stopPropagation();
            openCatalogGame(g.id);
          };
        }
        frag.appendChild(card);
      });
      gridEl.appendChild(frag);
    };

    if (filtersEl) {
      const categories = gameRegistry.getCategories();
      filtersEl.innerHTML = '';
      categories.forEach((cat) => {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = `arcade-filter-btn ${cat === activeCategory ? 'active' : ''}`;
        pill.textContent = cat;
        pill.onclick = () => {
          audio.playClick();
          activeCategory = cat;
          filtersEl.querySelectorAll('.arcade-filter-btn').forEach((b) => b.classList.remove('active'));
          pill.classList.add('active');
          renderGrid();
        };
        filtersEl.appendChild(pill);
      });
    }

    if (searchInput) {
      let searchDebounce = null;
      searchInput.addEventListener('input', () => {
        clearTimeout(searchDebounce);
        searchDebounce = setTimeout(() => {
          searchQuery = searchInput.value;
          renderGrid();
        }, 120);
      });
    }

    updateProgressBadge();
    renderGrid();
    window.ariRefreshCatalog = () => {
      updateProgressBadge();
      renderGrid();
    };
  };

  setupArcadeCatalogUI();

  // Deterministic teardown BEFORE leaving any view (zero rAF, timer, listener leaks)
  const teardownActiveGames = (targetViewKey) => {
    if (targetViewKey !== 'arcade-host' && gameHost) {
      gameHost.unmountCurrent();
    }
    if (targetViewKey !== 'minigame1' && minigame1) {
      minigame1.stopTimer();
      audio.stopMelody();
    }
    if (targetViewKey !== 'minigame2' && minigame2) {
      minigame2.stopTimer();
    }
    if (targetViewKey !== 'minigame3' && minigame3) {
      minigame3.stopTimer();
    }
    if (targetViewKey !== 'minigame4' && minigame4) {
      minigame4.stopTimer();
    }
    if (targetViewKey !== 'minigame5' && minigame5) {
      minigame5.stopTimer();
    }
    if (targetViewKey === 'lobby' || targetViewKey === 'roulette') {
      twitchChat.stopAutoSimulation();
      twitchChat.endRound();
    }
  };

  router.onBeforeViewChange((_fromViewKey, toViewKey) => {
    teardownActiveGames(toViewKey);
  });

  window.ariNavigate = (viewKey) => {
    if (audio && audio.playClick) audio.playClick();
    if (router) {
      router.navigateTo(viewKey);
    }
    if (viewKey === 'lobby') {
      document.querySelectorAll('.modal-overlay').forEach(m => m.classList.remove('modal-show'));
    }
  };

  // Creator Code Copy Bridge (Arixu)
  window.ariCopyCreatorCode = () => {
    if (audio && audio.playClick) audio.playClick();
    const code = 'ARIXU';
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code).then(() => {
        showToast('📋 ¡Código "ARIXU" copiado! Úsalo en la tienda y sálvate del carbón de Mamá Noel 🤶🪨', '🎁');
      }).catch(() => {
        showToast('🛒 Código en tienda: "ARIXU" ¡Líbrate del carbón de Mamá Noel! 🤶', '🎁');
      });
    } else {
      showToast('🛒 Código en tienda: "ARIXU" ¡Líbrate del carbón de Mamá Noel! 🤶', '🎁');
    }
  };

  // Sidebar Tab Switcher (Ambos, Chat Twitch, Clasificación)
  window.ariSwitchSidebarTab = (btnEl, mode) => {
    if (audio && audio.playClick) audio.playClick();
    const sidebar = btnEl.closest('.game-right-sidebar');
    if (!sidebar) return;
    sidebar.classList.remove('mode-split', 'mode-chat', 'mode-leaderboard');
    sidebar.classList.add(`mode-${mode}`);

    const row = btnEl.parentElement;
    if (row) {
      row.querySelectorAll('.sidebar-tab-btn').forEach(btn => btn.classList.remove('active'));
    }
    btnEl.classList.add('active');
  };

  // Wire up Live Twitch Chat Docks for all 5 minigames (right sidebar)
  const setupSidebarTwitchDock = (idx) => {
    const userInput = document.getElementById(`m${idx}-dock-user`);
    const msgInput = document.getElementById(`m${idx}-dock-msg`);
    const btnSend = document.getElementById(`m${idx}-btn-dock-send`);
    const btnSim = document.getElementById(`m${idx}-btn-dock-sim`);

    const sendAction = () => {
      if (!msgInput) return;
      const user = userInput?.value.trim() || 'Tú (Streamer)';
      const msg = msgInput.value.trim();
      if (!msg) return;

      // CRITICAL RULE: Never process ! or / commands in any chat input
      if (twitchChat.isCommandMessage(msg)) {
        msgInput.value = '';
        showToast('Solo texto normal en el chat (no se usan comandos ! ni /).', '💬');
        return;
      }

      audio.playClick();
      msgInput.value = '';

      // Minigame 1: Route answer if round is active
      if (idx === 1 && window.ariMinigame1?.isRoundRunning && !window.ariMinigame1?.isAnsweringLocked) {
        const q = window.ariMinigame1.questions[window.ariMinigame1.currentQuestionIdx];
        if (q) {
          const letter = ['a', 'b', 'c', 'd'][q.correctIndex];
          const num = String(q.correctIndex + 1);
          const norm = twitchChat.normalizeText(msg);
          if (norm === letter || norm === num || norm === twitchChat.normalizeText(q.options[q.correctIndex])) {
            twitchChat.processChatAnswer(user, msg, '#ffd700');
            return;
          }
        }
      }

      // Minigames 2 to 5: Route answer to the active minigame if in answering phase
      if (idx === 2 && window.ariMinigame2?.phase === 'answering') {
        window.ariMinigame2.submitAnswer(user, msg);
        return;
      }
      if (idx === 3 && window.ariMinigame3?.phase === 'answering') {
        window.ariMinigame3.submitAnswer(user, msg);
        return;
      }
      if (idx === 4 && window.ariMinigame4?.phase === 'answering') {
        window.ariMinigame4.submitAnswer(user, msg);
        return;
      }
      if (idx === 5 && window.ariMinigame5?.phase === 'answering') {
        window.ariMinigame5.submitAnswer(user, msg);
        return;
      }

      // Feed through central real-time Twitch word engine
      twitchChat.injectLocalMessage({ displayName: user, text: msg, userColor: '#ffd700', source: 'local' });
    };

    if (btnSend) {
      btnSend.addEventListener('click', (e) => {
        e.preventDefault();
        sendAction();
      });
    }

    if (msgInput) {
      msgInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          sendAction();
        }
      });
    }

    if (btnSim) {
      btnSim.addEventListener('click', (e) => {
        e.preventDefault();
        audio.playClick();
        if (idx === 2 && window.ariMinigame2?.phase === 'answering') {
          window.ariMinigame2.triggerSimulatedChatAnswers();
          return;
        }
        if (idx === 3 && window.ariMinigame3?.phase === 'answering') {
          window.ariMinigame3.triggerSimulatedChatAnswers();
          return;
        }
        if (idx === 4 && window.ariMinigame4?.phase === 'answering') {
          window.ariMinigame4.triggerSimulatedChatAnswers();
          return;
        }
        if (idx === 5 && window.ariMinigame5?.phase === 'answering') {
          window.ariMinigame5.triggerSimulatedChatAnswers();
          return;
        }
        twitchChat.simulateChatMessage();
      });
    }
  };

  for (let i = 1; i <= 5; i++) {
    setupSidebarTwitchDock(i);
  }

  // Instructions Accordion Controls (Minigames 1 to 5)
  const setupInstructionsToggle = (btnId, cardId, pillId) => {
    const btn = document.getElementById(btnId);
    const card = document.getElementById(cardId);
    const pill = document.getElementById(pillId);
    if (!card) return;
    const toggle = (e) => {
      if (e) e.preventDefault();
      audio.playClick();
      const body = card.querySelector('.instructions-body');
      if (!body) return;
      const isCollapsed = body.classList.toggle('collapsed');
      if (pill) pill.textContent = isCollapsed ? 'Ver Instrucciones ▼' : 'Ocultar ▲';
    };
    if (btn) btn.onclick = toggle;
    const header = card.querySelector('.instructions-header');
    if (header) header.onclick = toggle;
  };

  setupInstructionsToggle('btn-toggle-instructions-m1', 'instructions-card-m1', 'instructions-pill-m1');
  setupInstructionsToggle('btn-toggle-instructions-m2', 'instructions-card-m2', 'instructions-pill-m2');
  setupInstructionsToggle('btn-toggle-instructions-m3', 'instructions-card-m3', 'instructions-pill-m3');
  setupInstructionsToggle('btn-toggle-instructions-m4', 'instructions-card-m4', 'instructions-pill-m4');
  setupInstructionsToggle('btn-toggle-instructions-m5', 'instructions-card-m5', 'instructions-pill-m5');

  // Lobby CTA: Ver Ruleta
  const lobbyCtaWheel = document.getElementById('lobby-cta-wheel');
  if (lobbyCtaWheel) {
    lobbyCtaWheel.onclick = (e) => {
      e.preventDefault();
      audio.playClick();
      router.navigateTo('roulette');
      roulette.drawWheel(roulette.currentRotation);
      roulette.updateControlsState();
    };
  }

  // Victory Modal 1 Buttons (Adivina la Canción)
  if (btnModalGoRoulette) {
    btnModalGoRoulette.onclick = (e) => {
      e.preventDefault();
      audio.playClick();
      if (modalVictory) modalVictory.classList.remove('modal-show');
      router.navigateTo('roulette');
      roulette.drawWheel(roulette.currentRotation);
      roulette.updateControlsState();
    };
  }

  if (btnModalVictoryLobby) {
    btnModalVictoryLobby.onclick = (e) => {
      e.preventDefault();
      audio.playClick();
      if (modalVictory) modalVictory.classList.remove('modal-show');
      router.navigateTo('lobby');
      roulette.updateControlsState();
    };
  }

  // Victory Modal 2 Buttons (Karaoke Navideño)
  if (btnKaraokeGoRoulette) {
    btnKaraokeGoRoulette.onclick = (e) => {
      e.preventDefault();
      audio.playClick();
      if (modalKaraokeVictory) modalKaraokeVictory.classList.remove('modal-show');
      router.navigateTo('roulette');
      roulette.drawWheel(roulette.currentRotation);
      roulette.updateControlsState();
    };
  }

  if (btnKaraokeVictoryLobby) {
    btnKaraokeVictoryLobby.onclick = (e) => {
      e.preventDefault();
      audio.playClick();
      if (modalKaraokeVictory) modalKaraokeVictory.classList.remove('modal-show');
      router.navigateTo('lobby');
      roulette.updateControlsState();
    };
  }

  // Victory Modal 3, 4, 5 Buttons
  if (btnMinigameGoRoulette) {
    btnMinigameGoRoulette.onclick = (e) => {
      e.preventDefault();
      audio.playClick();
      if (modalMinigameVictory) modalMinigameVictory.classList.remove('modal-show');
      router.navigateTo('roulette');
      roulette.drawWheel(roulette.currentRotation);
      roulette.updateControlsState();
    };
  }

  if (btnMinigameVictoryLobby) {
    btnMinigameVictoryLobby.onclick = (e) => {
      e.preventDefault();
      audio.playClick();
      if (modalMinigameVictory) modalMinigameVictory.classList.remove('modal-show');
      router.navigateTo('lobby');
      roulette.updateControlsState();
    };
  }

  // Prize Won Modal Buttons
  if (btnClaimChat) {
    btnClaimChat.onclick = (e) => {
      e.preventDefault();
      audio.playClick();
      const lastPrize = appState.prizesWon[appState.prizesWon.length - 1];
      const claimText = `He ganado ${lastPrize ? lastPrize.prize.name : 'Premio'} en Ari Navidad Leonida 🎄`;
      
      if (navigator.clipboard) {
        navigator.clipboard.writeText(claimText).then(() => {
          showToast(`📋 Mensaje copiado: "${claimText}" ¡Pégalo en el chat de Twitch!`, '💬');
        }).catch(() => {
          showToast(`💬 Escribe en el chat: "${claimText}"`, '🎁');
        });
      } else {
        showToast(`💬 Escribe en el chat: "${claimText}"`, '🎁');
      }
    };
  }

  if (btnPrizeDone) {
    btnPrizeDone.onclick = (e) => {
      e.preventDefault();
      audio.playClick();
      if (modalPrizeWon) modalPrizeWon.classList.remove('modal-show');
      router.navigateTo('lobby');
    };
  }

  console.log('✨ Ari Navidad: Ready with all 5 Minigames (Días 1, 2, 3, 4 y 5)!');
}

// Robust execution: handles both early and late script loading
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}
