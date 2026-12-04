/**
 * Ari-Navidad Central Performance & Visual Quality Controller
 * ---------------------------------------------------------------------------
 * Coordinates 60 FPS stability across Lobby, 25 Minigames, Snow, Confetti,
 * and Live Chat:
 * - Quality modes: 'high' (Alta) vs 'fluid' (Fluida / Stream 60 FPS lock).
 * - Persists mode in localStorage & syncs data-quality / data-perf-mode on DOM.
 * - Tracks document visibility (auto-pauses rAF loops when tab is hidden)
 *   and active view context (auto-throttles or pauses decorative layers while
 *   a Canvas minigame is running).
 */

const PERF_STORAGE_KEY = 'ari_navidad_quality_mode';

export class PerformanceManager {
  constructor() {
    this.mode = this._loadInitialMode();
    this.activeView = 'lobby';
    this.isHidden = typeof document !== 'undefined' ? Boolean(document.hidden) : false;

    this._modeListeners = new Set();
    this._visibilityListeners = new Set();
    this._viewListeners = new Set();

    this._initListeners();
    this.applyToDOM();
  }

  _loadInitialMode() {
    try {
      const saved = window.localStorage ? window.localStorage.getItem(PERF_STORAGE_KEY) : null;
      if (saved === 'high' || saved === 'fluid') return saved;
    } catch (_) {}

    try {
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        return 'fluid';
      }
    } catch (_) {}

    return 'high';
  }

  _initListeners() {
    if (typeof document === 'undefined' || !document.addEventListener) return;
    document.addEventListener('visibilitychange', () => {
      this.isHidden = Boolean(document.hidden);
      if (document.documentElement) {
        document.documentElement.dataset.tabHidden = this.isHidden ? 'true' : 'false';
      }
      this._visibilityListeners.forEach((cb) => {
        try { cb(this.isHidden); } catch (_) {}
      });
    });
  }

  applyToDOM() {
    if (typeof document === 'undefined') return;
    if (document.documentElement) {
      document.documentElement.dataset.quality = this.mode;
      document.documentElement.dataset.activeView = this.activeView;
    }
    if (document.body) {
      document.body.dataset.perfMode = this.mode;
      document.body.dataset.quality = this.mode;
      document.body.dataset.activeView = this.activeView;
    }
  }

  getMode() {
    return this.mode;
  }

  isFluid() {
    return this.mode === 'fluid';
  }

  isHigh() {
    return this.mode === 'high';
  }

  isDocumentHidden() {
    return this.isHidden;
  }

  setMode(newMode) {
    const normalized = newMode === 'fluid' ? 'fluid' : 'high';
    if (this.mode === normalized) {
      this.applyToDOM();
      return this.mode;
    }

    this.mode = normalized;
    try {
      if (window.localStorage) {
        window.localStorage.setItem(PERF_STORAGE_KEY, this.mode);
      }
    } catch (_) {}

    this.applyToDOM();
    this._modeListeners.forEach((cb) => {
      try { cb(this.mode); } catch (_) {}
    });
    return this.mode;
  }

  toggleMode() {
    return this.setMode(this.mode === 'high' ? 'fluid' : 'high');
  }

  setActiveView(viewKey) {
    if (!viewKey) return;
    this.activeView = viewKey;
    this.applyToDOM();
    this._viewListeners.forEach((cb) => {
      try { cb(viewKey, this.mode); } catch (_) {}
    });
  }

  isInArcadeGame() {
    return this.activeView === 'arcade-host';
  }

  isInMinigame() {
    return this.activeView === 'arcade-host' || this.activeView.startsWith('minigame');
  }

  getCanvasDpr() {
    const raw = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    if (this.mode === 'fluid') return 1;
    return Math.min(raw, 1.5);
  }

  getParticleScale() {
    return this.mode === 'fluid' ? 0.5 : 1.0;
  }

  getChatBatchIntervalMs() {
    return this.mode === 'fluid' ? 95 : 0; // 0 = coalesce via rAF (16ms)
  }

  getSnowProfile() {
    if (this.mode === 'fluid') {
      // In Fluid mode: light snow in Lobby, 0 CPU/GPU inside Canvas minigames
      if (this.isInArcadeGame()) {
        return { paused: true, count: 0, fpsCap: 0 };
      }
      return { paused: false, count: 38, fpsCap: 30 };
    }

    // In High mode: rich smooth sprites in Lobby, gentle background snow in Canvas minigames
    if (this.isInArcadeGame()) {
      return { paused: false, count: 36, fpsCap: 30 };
    }
    return { paused: false, count: 96, fpsCap: 60 };
  }

  onModeChange(cb) {
    this._modeListeners.add(cb);
    return () => this._modeListeners.delete(cb);
  }

  onVisibilityChange(cb) {
    this._visibilityListeners.add(cb);
    return () => this._visibilityListeners.delete(cb);
  }

  onViewContextChange(cb) {
    this._viewListeners.add(cb);
    return () => this._viewListeners.delete(cb);
  }
}

export const perfManager = new PerformanceManager();
