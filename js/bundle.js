/**
 * Ari-Navidad Unified Production Bundle
 * Zero-dependency, file:// and http/https compatible.
 */
(function() {


// ==========================================
// MODULE: js/modules/performance.js
// ==========================================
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

class PerformanceManager {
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

const perfManager = new PerformanceManager();


// ==========================================
// MODULE: js/modules/snow.js
// ==========================================
/**
 * Ari-Navidad High-Performance Snow & Chat Sparkle Canvas System
 * ---------------------------------------------------------------------------
 * 60 FPS GPU-friendly snowfall with:
 * - Pre-rendered offscreen radial-gradient sprite atlas (ZERO shadowBlur/frame).
 * - Delta-time normalized physics (consistent speed on 60Hz/120Hz/144Hz).
 * - Zero per-frame allocations (in-place flake recycling & fixed spark pool).
 * - Automatic pause on document.hidden and adaptive throttling in Fluid mode
 *   or when playing Canvas minigames.
 * - Lightweight spawnChatSpark() festive feedback for incoming Twitch words.
 */



class SnowSystem {
  constructor(canvasId = 'snow-canvas') {
    this.canvas = document.getElementById(canvasId);
    if (!this.canvas) return;
    this.ctx = this.canvas.getContext('2d');

    this.flakes = [];
    this.sparks = [];
    this.maxFlakes = 100;
    this.activeFlakeCount = 96;
    this.maxSparks = 28;
    this.fpsCap = 60;
    this.minFrameMs = 0;
    this.isPaused = false;

    this.animationFrameId = null;
    this.lastTimestamp = 0;
    this.lastRenderTime = 0;
    this.resizeTimer = null;

    this.width = window.innerWidth || 1280;
    this.height = window.innerHeight || 800;
    this.wind = 18;
    this.windAngle = 0;

    this.sprites = {};
    this._unsubs = [];
    this._boundAnimate = (ts) => this.animate(ts);
    this._boundResize = () => {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => this.resize(), 120);
    };

    this.init();
  }

  init() {
    this._buildSprites();
    this.resize();
    window.addEventListener('resize', this._boundResize, { passive: true });

    // Pre-allocate full flake pool once (zero runtime GC churn)
    this.flakes = [];
    for (let i = 0; i < this.maxFlakes; i++) {
      this.flakes.push(this._resetFlake({}, true));
    }

    // Subscribe to central PerformanceManager (quality mode, tab visibility, active view)
    this._unsubs.push(
      perfManager.onModeChange(() => this.applyPerformanceProfile()),
      perfManager.onViewContextChange(() => this.applyPerformanceProfile()),
      perfManager.onVisibilityChange((hidden) => {
        if (hidden) {
          this.stopLoop();
        } else {
          this.applyPerformanceProfile();
        }
      })
    );

    this.applyPerformanceProfile();
  }

  _buildSprites() {
    const makeSnowSprite = (coreColor, midColor, glowColor) => {
      const size = 32;
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      const g = c.getContext('2d');
      if (!g) return c;
      const half = size / 2;
      const grad = g.createRadialGradient(half, half, 0, half, half, half);
      grad.addColorStop(0, coreColor);
      grad.addColorStop(0.32, midColor);
      grad.addColorStop(0.68, glowColor);
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, size, size);
      return c;
    };

    const makeSparkSprite = (coreColor, haloColor) => {
      const size = 24;
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      const g = c.getContext('2d');
      if (!g) return c;
      const half = size / 2;
      const grad = g.createRadialGradient(half, half, 0, half, half, half);
      grad.addColorStop(0, coreColor);
      grad.addColorStop(0.45, haloColor);
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, size, size);

      // Crisp 4-point star center
      g.fillStyle = '#ffffff';
      g.beginPath();
      g.moveTo(half, 3);
      g.lineTo(half + 2.2, half - 2.2);
      g.lineTo(size - 3, half);
      g.lineTo(half + 2.2, half + 2.2);
      g.lineTo(half, size - 3);
      g.lineTo(half - 2.2, half + 2.2);
      g.lineTo(3, half);
      g.lineTo(half - 2.2, half - 2.2);
      g.closePath();
      g.fill();
      return c;
    };

    this.sprites = {
      white: makeSnowSprite('rgba(255,255,255,1)', 'rgba(255,255,255,0.75)', 'rgba(215,240,255,0.25)'),
      cyan: makeSnowSprite('rgba(235,254,255,1)', 'rgba(130,245,255,0.68)', 'rgba(0,240,255,0.22)'),
      pink: makeSnowSprite('rgba(255,242,250,1)', 'rgba(255,120,195,0.6)', 'rgba(255,0,127,0.18)'),
      sparkCyan: makeSparkSprite('#ffffff', 'rgba(0,240,255,0.65)'),
      sparkGold: makeSparkSprite('#fffbe0', 'rgba(255,230,0,0.7)'),
      sparkPink: makeSparkSprite('#ffe6f5', 'rgba(255,0,127,0.65)')
    };
  }

  applyPerformanceProfile() {
    const profile = perfManager.getSnowProfile();
    this.activeFlakeCount = Math.min(this.maxFlakes, profile.count);
    this.fpsCap = profile.fpsCap;
    this.minFrameMs = profile.fpsCap > 0 && profile.fpsCap < 58 ? (1000 / profile.fpsCap) : 0;
    this.maxSparks = perfManager.isFluid() ? 10 : 28;
    this.enableSparkle = perfManager.isHigh();

    if (profile.paused || perfManager.isDocumentHidden()) {
      this.pause();
    } else {
      this.resume();
    }
  }

  setQuality(mode) {
    perfManager.setMode(mode);
  }

  pause() {
    this.isPaused = true;
    this.stopLoop();
    if (this.ctx) {
      this.ctx.clearRect(0, 0, this.width, this.height);
    }
  }

  resume() {
    if (perfManager.isDocumentHidden()) return;
    this.isPaused = false;
    if (!this.animationFrameId) {
      this.lastTimestamp = performance.now();
      this.lastRenderTime = 0;
      this.animationFrameId = requestAnimationFrame(this._boundAnimate);
    }
  }

  stopLoop() {
    if (this.animationFrameId) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
  }

  resize() {
    this.width = window.innerWidth || document.documentElement.clientWidth || 1280;
    this.height = window.innerHeight || document.documentElement.clientHeight || 800;
    if (this.canvas) {
      this.canvas.width = this.width;
      this.canvas.height = this.height;
    }
  }

  _resetFlake(flake, randomY = false) {
    const depth = Math.random();
    const roll = Math.random();
    const spriteKey = roll > 0.64 ? 'cyan' : (roll < 0.08 ? 'pink' : 'white');
    const radius = 1.4 + depth * 3.8;

    flake.x = Math.random() * this.width;
    flake.y = randomY ? Math.random() * this.height : -18;
    flake.size = radius * 4.2;
    flake.half = flake.size * 0.5;
    flake.speedY = 38 + depth * 112; // px/sec
    flake.speedX = (Math.random() - 0.5) * 44; // px/sec
    flake.opacity = 0.38 + depth * 0.58;
    flake.spriteKey = spriteKey;
    flake.sway = Math.random() * Math.PI * 2;
    flake.swaySpeed = 1.0 + Math.random() * 1.8; // rad/sec
    flake.swayAmp = 14 + depth * 22; // px/sec
    flake.sparkle = depth > 0.55 && Math.random() > 0.55;
    flake.sparklePhase = Math.random() * Math.PI * 2;
    return flake;
  }

  /**
   * Emits lightweight festive sparks on the overlay canvas when Twitch chat words arrive.
   */
  spawnChatSpark({ accent = 'cyan', count = 2, origin = null } = {}) {
    if (this.isPaused || perfManager.isDocumentHidden()) return;
    const scaledCount = perfManager.isFluid() ? Math.min(2, count) : count;
    const spriteKey = accent === 'gold'
      ? 'sparkGold'
      : (accent === 'pink' ? 'sparkPink' : 'sparkCyan');

    const baseX = origin && typeof origin.x === 'number' ? origin.x : this.width * 0.5;
    const baseY = origin && typeof origin.y === 'number' ? origin.y : 48;

    for (let i = 0; i < scaledCount; i++) {
      if (this.sparks.length >= this.maxSparks) {
        this.sparks.shift();
      }
      const angle = Math.PI * 0.15 + Math.random() * Math.PI * 0.7;
      const speed = 42 + Math.random() * 88;
      this.sparks.push({
        x: baseX + (Math.random() - 0.5) * 34,
        y: baseY + (Math.random() - 0.5) * 10,
        vx: Math.cos(angle) * speed * (Math.random() < 0.5 ? -1 : 1),
        vy: Math.sin(angle) * speed * 0.85,
        size: 12 + Math.random() * 10,
        spriteKey,
        life: 0.48 + Math.random() * 0.22,
        maxLife: 0.7
      });
    }
  }

  animate(timestamp) {
    if (this.isPaused || perfManager.isDocumentHidden()) {
      this.animationFrameId = null;
      return;
    }

    this.animationFrameId = requestAnimationFrame(this._boundAnimate);

    // Optional FPS cap for Fluid mode / Arcade background (30 FPS)
    if (this.minFrameMs > 0 && this.lastRenderTime > 0 && (timestamp - this.lastRenderTime) < this.minFrameMs) {
      return;
    }

    const dt = Math.min(0.05, Math.max(0.001, (timestamp - (this.lastTimestamp || timestamp)) / 1000));
    this.lastTimestamp = timestamp;
    this.lastRenderTime = timestamp;

    const ctx = this.ctx;
    if (!ctx) return;

    ctx.clearRect(0, 0, this.width, this.height);

    // Smooth wind oscillation (rad/sec)
    this.windAngle += 0.38 * dt;
    this.wind = Math.sin(this.windAngle) * 34 + 12;

    const count = this.activeFlakeCount;
    for (let i = 0; i < count; i++) {
      const flake = this.flakes[i];
      flake.sway += flake.swaySpeed * dt;
      flake.y += flake.speedY * dt;
      flake.x += (flake.speedX + this.wind + Math.sin(flake.sway) * flake.swayAmp) * dt;

      let alpha = flake.opacity;
      if (this.enableSparkle && flake.sparkle) {
        flake.sparklePhase += 3.6 * dt;
        alpha = flake.opacity * (0.62 + 0.38 * Math.sin(flake.sparklePhase));
      }

      const sprite = this.sprites[flake.spriteKey] || this.sprites.white;
      ctx.globalAlpha = alpha;
      ctx.drawImage(sprite, flake.x - flake.half, flake.y - flake.half, flake.size, flake.size);

      if (flake.y > this.height + 20 || flake.x < -28 || flake.x > this.width + 28) {
        this._resetFlake(flake, false);
        if (flake.x < -25) flake.x = this.width + 12;
        else if (flake.x > this.width + 25) flake.x = -12;
      }
    }

    // Draw lightweight chat activity sparks (if any)
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.life -= dt;
      if (s.life <= 0) {
        this.sparks.splice(i, 1);
        continue;
      }
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 90 * dt;
      const ratio = s.life / s.maxLife;
      const sprite = this.sprites[s.spriteKey] || this.sprites.sparkCyan;
      const drawSize = s.size * (0.65 + ratio * 0.45);
      const half = drawSize * 0.5;
      ctx.globalAlpha = Math.max(0, ratio * ratio);
      ctx.drawImage(sprite, s.x - half, s.y - half, drawSize, drawSize);
    }

    ctx.globalAlpha = 1;
  }

  destroy() {
    this.stopLoop();
    clearTimeout(this.resizeTimer);
    window.removeEventListener('resize', this._boundResize);
    this._unsubs.forEach((unsub) => {
      try { unsub(); } catch (_) {}
    });
    this._unsubs = [];
    this.sparks = [];
  }
}


// ==========================================
// MODULE: js/modules/confetti.js
// ==========================================
/**
 * Ari-Navidad Confetti Celebration FX (60 FPS Optimized)
 * ---------------------------------------------------------------------------
 * High-performance particle celebration for Victory Royale and Roulette Drops:
 * - Zero ctx.save()/restore() per particle (direct setTransform matrix).
 * - Delta-time normalized physics + automatic pause on document.hidden.
 * - Adapts particle budget automatically to Alta / Fluida quality mode.
 */



const CONFETTI_MAX_PARTICLES = 220;

class ConfettiCannon {
  constructor(canvasId = 'confetti-canvas') {
    this.canvas = document.getElementById(canvasId);
    if (!this.canvas) return;
    this.ctx = this.canvas.getContext('2d');
    this.particles = [];
    this.animationId = null;
    this.lastTimestamp = 0;
    this.resizeTimer = null;
    this.width = window.innerWidth || 1280;
    this.height = window.innerHeight || 800;

    this._boundAnimate = (ts) => this.animate(ts);
    this._boundResize = () => {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => this.resize(), 120);
    };

    this.resize();
    window.addEventListener('resize', this._boundResize, { passive: true });
    perfManager.onVisibilityChange((hidden) => {
      if (hidden && this.animationId) {
        cancelAnimationFrame(this.animationId);
        this.animationId = null;
      } else if (!hidden && this.particles.length > 0 && !this.animationId) {
        this.lastTimestamp = performance.now();
        this.animationId = requestAnimationFrame(this._boundAnimate);
      }
    });
  }

  resize() {
    this.width = window.innerWidth || 1280;
    this.height = window.innerHeight || 800;
    if (this.canvas) {
      this.canvas.width = this.width;
      this.canvas.height = this.height;
    }
  }

  blast(count = 120) {
    if (!this.canvas || !this.ctx) return;

    const colors = [
      '#ff007f', // GTA Pink
      '#00f0ff', // GTA Cyan
      '#ffe600', // Fortnite Yellow
      '#00e676', // Xmas Green
      '#ff1744', // Xmas Red
      '#ffd700', // Gold
      '#ffffff'  // Pure White
    ];

    const isFluid = perfManager.isFluid();
    const scaledCount = Math.max(24, Math.round(count * perfManager.getParticleScale()));
    const originX = this.width * 0.5;
    const originY = this.height * 0.45;

    for (let i = 0; i < scaledCount; i++) {
      if (this.particles.length >= CONFETTI_MAX_PARTICLES) {
        this.particles.shift();
      }
      const angle = Math.random() * Math.PI * 2;
      const velocity = 360 + Math.random() * 820; // px/sec
      this.particles.push({
        x: originX,
        y: originY,
        vx: Math.cos(angle) * velocity,
        vy: Math.sin(angle) * velocity - 260,
        size: 6 + Math.random() * 9,
        color: colors[Math.floor(Math.random() * colors.length)],
        rotation: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 12, // rad/sec
        gravity: 980, // px/sec^2
        dragPerSec: 0.14,
        life: 1.0,
        decay: 0.45 + Math.random() * 0.65, // per sec
        isDiamond: !isFluid && Math.random() > 0.72
      });
    }

    if (!this.animationId && !perfManager.isDocumentHidden()) {
      this.lastTimestamp = performance.now();
      this.animationId = requestAnimationFrame(this._boundAnimate);
    }
  }

  animate(timestamp) {
    if (perfManager.isDocumentHidden()) {
      this.animationId = null;
      return;
    }

    const dt = Math.min(0.05, Math.max(0.001, (timestamp - (this.lastTimestamp || timestamp)) / 1000));
    this.lastTimestamp = timestamp;

    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);

    const dragFactor = Math.pow(this.particles[0]?.dragPerSec || 0.14, dt);

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.vx *= dragFactor;
      p.vy *= dragFactor;
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rotation += p.rotSpeed * dt;
      p.life -= p.decay * dt;

      if (p.life <= 0 || p.y > this.height + 20) {
        this.particles.splice(i, 1);
        continue;
      }

      const cos = Math.cos(p.rotation);
      const sin = Math.sin(p.rotation);
      ctx.setTransform(cos, sin, -sin, cos, p.x, p.y);
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.color;

      const s = p.size;
      if (p.isDiamond) {
        ctx.beginPath();
        ctx.moveTo(0, -s);
        ctx.lineTo(s * 0.55, 0);
        ctx.lineTo(0, s);
        ctx.lineTo(-s * 0.55, 0);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillRect(-s * 0.5, -s * 0.3, s, s * 0.6);
      }
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;

    if (this.particles.length > 0) {
      this.animationId = requestAnimationFrame(this._boundAnimate);
    } else {
      this.animationId = null;
      ctx.clearRect(0, 0, this.width, this.height);
    }
  }
}

const confetti = new ConfettiCannon('confetti-canvas');


// ==========================================
// MODULE: js/modules/audio.js
// ==========================================
/**
 * Ari-Navidad Audio Module
 * Pure Web Audio API Synthesizer (Zero External MP3 Dependencies)
 * Provides background synthwave holiday music, sound effects and Christmas carol melodies.
 */

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.isMuted = true;
    this.bgmGain = null;
    this.sfxGain = null;
    this.bgmInterval = null;
    this.activeMelodyTimeout = null;
    this.isPlayingMelody = false;
  }

  init() {
    if (this.ctx) return;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) {
      console.warn('Web Audio API is not supported in this browser.');
      return;
    }
    this.ctx = new AudioContext();

    // Master SFX Gain
    this.sfxGain = this.ctx.createGain();
    this.sfxGain.gain.value = 0.45;
    this.sfxGain.connect(this.ctx.destination);

    // Master BGM Gain
    this.bgmGain = this.ctx.createGain();
    this.bgmGain.gain.value = 0.22;
    this.bgmGain.connect(this.ctx.destination);
  }

  ensureContext() {
    if (!this.ctx) this.init();
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  toggleMute() {
    this.ensureContext();
    this.isMuted = !this.isMuted;
    if (this.isMuted) {
      if (this.bgmGain) this.bgmGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      if (this.sfxGain) this.sfxGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      this.stopBGM();
      this.stopMelody();
    } else {
      if (this.bgmGain) this.bgmGain.gain.setTargetAtTime(0.22, this.ctx.currentTime, 0.05);
      if (this.sfxGain) this.sfxGain.gain.setTargetAtTime(0.45, this.ctx.currentTime, 0.05);
      this.startBGM();
    }
    return !this.isMuted;
  }

  // --- SHORT SOUND EFFECTS ---

  playTone(freq, type = 'sine', duration = 0.1, startTime = 0, gainLevel = 0.4) {
    if (this.isMuted || !this.ctx) return;
    const t0 = (startTime > 0 ? startTime : this.ctx.currentTime);
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);

    gain.gain.setValueAtTime(gainLevel, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    osc.connect(gain);
    gain.connect(this.sfxGain);

    osc.start(t0);
    osc.stop(t0 + duration);
  }

  playClick() {
    if (this.isMuted) return;
    this.ensureContext();
    this.playTone(600, 'triangle', 0.06, 0, 0.4);
    this.playTone(300, 'sine', 0.08, this.ctx.currentTime + 0.02, 0.3);
  }

  playHover() {
    if (this.isMuted) return;
    this.ensureContext();
    this.playTone(880, 'sine', 0.04, 0, 0.15);
  }

  playWheelTick(rateFraction = 1) {
    if (this.isMuted) return;
    this.ensureContext();
    const baseFreq = 750 + Math.random() * 80;
    // Mechanical click + bell chime
    this.playTone(baseFreq, 'triangle', 0.04, 0, 0.5);
    this.playTone(baseFreq * 2, 'sine', 0.03, 0, 0.25);
  }

  playCorrect() {
    if (this.isMuted) return;
    this.ensureContext();
    const t = this.ctx.currentTime;
    // Pleasant 3-note ascending chord
    this.playTone(523.25, 'triangle', 0.15, t, 0.4);        // C5
    this.playTone(659.25, 'triangle', 0.18, t + 0.1, 0.4);  // E5
    this.playTone(783.99, 'triangle', 0.35, t + 0.2, 0.5);  // G5
    this.playTone(1046.50, 'sine', 0.45, t + 0.3, 0.4);     // C6
  }

  playWrong() {
    if (this.isMuted) return;
    this.ensureContext();
    const t = this.ctx.currentTime;
    this.playTone(220, 'sawtooth', 0.2, t, 0.4);
    this.playTone(196, 'sawtooth', 0.35, t + 0.15, 0.45);
  }

  playWinFanfare() {
    if (this.isMuted) return;
    this.ensureContext();
    const t = this.ctx.currentTime;
    // GTA VI / Fortnite Victory Chime
    const notes = [
      { f: 523.25, d: 0.12, w: 0 },
      { f: 659.25, d: 0.12, w: 0.12 },
      { f: 783.99, d: 0.15, w: 0.24 },
      { f: 1046.5, d: 0.5, w: 0.38 },
      { f: 880.0, d: 0.18, w: 0.7 },
      { f: 1046.5, d: 0.7, w: 0.9 }
    ];
    notes.forEach(n => {
      this.playTone(n.f, 'triangle', n.d, t + n.w, 0.5);
      this.playTone(n.f * 1.5, 'sine', n.d * 0.8, t + n.w, 0.2);
    });
  }

  playLockShake() {
    if (this.isMuted) return;
    this.ensureContext();
    const t = this.ctx.currentTime;
    this.playTone(140, 'square', 0.12, t, 0.4);
    this.playTone(110, 'square', 0.15, t + 0.08, 0.45);
  }

  // --- BACKGROUND HOLIDAY SYNTHWAVE BGM ---
  startBGM() {
    if (this.isMuted || this.bgmInterval) return;
    this.ensureContext();

    // 8-bar holiday synthwave motif (Bassline + Glockenspiel bell arpeggios)
    const chords = [
      { bass: 130.81, bell: [523.25, 659.25, 783.99, 1046.5] }, // C
      { bass: 174.61, bell: [587.33, 698.46, 880.00, 1174.6] }, // F
      { bass: 146.83, bell: [587.33, 739.99, 880.00, 1174.6] }, // D
      { bass: 196.00, bell: [587.33, 783.99, 987.77, 1318.5] }  // G
    ];

    let chordIdx = 0;
    const playBar = () => {
      if (this.isMuted || !this.ctx) return;
      const t = this.ctx.currentTime;
      const c = chords[chordIdx % chords.length];
      chordIdx++;

      // Synth Bass
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(c.bass, t);
      gain.gain.setValueAtTime(0.08, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 1.8);
      osc.connect(gain);
      gain.connect(this.bgmGain);
      osc.start(t);
      osc.stop(t + 1.8);

      // Festive Chimes
      c.bell.forEach((freq, idx) => {
        const bt = t + (idx * 0.45);
        const bOsc = this.ctx.createOscillator();
        const bGain = this.ctx.createGain();
        bOsc.type = 'sine';
        bOsc.frequency.setValueAtTime(freq, bt);
        bGain.gain.setValueAtTime(0.04, bt);
        bGain.gain.exponentialRampToValueAtTime(0.0001, bt + 0.4);
        bOsc.connect(bGain);
        bGain.connect(this.bgmGain);
        bOsc.start(bt);
        bOsc.stop(bt + 0.4);
      });
    };

    playBar();
    this.bgmInterval = setInterval(playBar, 1900);
  }

  stopBGM() {
    if (this.bgmInterval) {
      clearInterval(this.bgmInterval);
      this.bgmInterval = null;
    }
  }

  // --- MINIGAME CHRISTMAS CAROL SYNTH MELODIES ---
  stopMelody() {
    this.isPlayingMelody = false;
    if (this.activeMelodyTimeout) {
      clearTimeout(this.activeMelodyTimeout);
      this.activeMelodyTimeout = null;
    }
  }

  playCarolMelody(carolId, onNoteCallback = null, onFinishCallback = null) {
    this.stopMelody();
    this.ensureContext();
    if (this.isMuted) {
      if (onFinishCallback) onFinishCallback();
      return;
    }

    const noteFrequencies = {
      'C4': 261.63, 'D4': 293.66, 'E4': 329.63, 'F4': 349.23, 'F#4': 369.99, 'G4': 392.00, 'G#4': 415.30, 'A4': 440.00, 'A#4': 466.16, 'B4': 493.88,
      'C5': 523.25, 'C#5': 554.37, 'D5': 587.33, 'D#5': 622.25, 'E5': 659.25, 'F5': 698.46, 'F#5': 739.99, 'G5': 783.99, 'A5': 880.00, 'B5': 987.77,
      'C6': 1046.50, 'REST': 0
    };

    const songs = {
      // 1. Jingle Bells
      'jingle_bells': [
        ['E5', 0.22], ['E5', 0.22], ['E5', 0.45],
        ['E5', 0.22], ['E5', 0.22], ['E5', 0.45],
        ['E5', 0.22], ['G5', 0.22], ['C5', 0.3], ['D5', 0.15], ['E5', 0.6],
        ['F5', 0.22], ['F5', 0.22], ['F5', 0.3], ['F5', 0.15],
        ['F5', 0.22], ['E5', 0.22], ['E5', 0.22], ['E5', 0.22],
        ['G5', 0.22], ['G5', 0.22], ['F5', 0.22], ['D5', 0.22], ['C5', 0.6]
      ],
      // 2. All I Want for Christmas Is You
      'all_i_want': [
        ['G4', 0.3], ['B4', 0.3], ['D5', 0.3], ['G5', 0.35],
        ['B5', 0.45], ['A5', 0.3], ['G5', 0.35], ['E5', 0.35],
        ['G5', 0.25], ['G5', 0.25], ['G5', 0.25], ['A5', 0.35],
        ['B5', 0.35], ['G5', 0.35], ['E5', 0.45], ['D5', 0.6]
      ],
      // 3. Feliz Navidad
      'feliz_navidad': [
        ['E4', 0.2], ['A4', 0.35], ['C5', 0.25], ['B4', 0.25], ['A4', 0.35],
        ['F4', 0.2], ['D5', 0.45], ['C5', 0.25], ['B4', 0.25], ['A4', 0.2], ['G4', 0.45],
        ['E4', 0.2], ['E5', 0.45], ['D5', 0.25], ['C5', 0.25], ['B4', 0.2], ['A4', 0.6]
      ],
      // 4. Campana sobre Campana
      'campana': [
        ['G4', 0.3], ['G4', 0.3], ['A4', 0.3], ['G4', 0.3], ['C5', 0.4], ['B4', 0.6],
        ['G4', 0.3], ['A4', 0.3], ['G4', 0.3], ['F4', 0.3], ['E4', 0.6]
      ],
      // 5. Noche de Paz (Silent Night)
      'noche_de_paz': [
        ['G4', 0.4], ['A4', 0.25], ['G4', 0.35], ['E4', 0.6],
        ['G4', 0.4], ['A4', 0.25], ['G4', 0.35], ['E4', 0.6],
        ['D5', 0.4], ['D5', 0.3], ['B4', 0.6],
        ['C5', 0.4], ['C5', 0.3], ['G4', 0.6]
      ],
      // 6. Los Peces en el Río
      'peces_rio': [
        ['A4', 0.25], ['A4', 0.25], ['A4', 0.25], ['B4', 0.25], ['C5', 0.3], ['B4', 0.25], ['A4', 0.3],
        ['G4', 0.25], ['G4', 0.25], ['G4', 0.25], ['A4', 0.25], ['B4', 0.3], ['A4', 0.25], ['G4', 0.5]
      ],
      // 7. We Wish You A Merry Christmas
      'merry_christmas': [
        ['D4', 0.28], ['G4', 0.28], ['G4', 0.15], ['A4', 0.15], ['G4', 0.15], ['F#4', 0.15],
        ['E4', 0.28], ['C4', 0.28], ['E4', 0.28],
        ['A4', 0.28], ['A4', 0.15], ['B4', 0.15], ['A4', 0.15], ['G4', 0.15],
        ['F#4', 0.28], ['D4', 0.28], ['B4', 0.45], ['G4', 0.5]
      ],
      // 8. Mi Burrito Sabanero
      'burrito': [
        ['C5', 0.2], ['C5', 0.2], ['C5', 0.2], ['C5', 0.2], ['D5', 0.3], ['C5', 0.25], ['B4', 0.25], ['A4', 0.4],
        ['B4', 0.2], ['B4', 0.2], ['B4', 0.2], ['C5', 0.3], ['B4', 0.25], ['A4', 0.25], ['G4', 0.5]
      ],
      // 9. Rudolph the Red-Nosed Reindeer
      'rudolph': [
        ['G4', 0.25], ['A4', 0.25], ['G4', 0.25], ['E4', 0.45], ['C5', 0.25], ['A4', 0.25], ['G4', 0.6],
        ['G4', 0.25], ['A4', 0.25], ['G4', 0.25], ['A4', 0.25], ['G4', 0.4], ['C5', 0.7]
      ],
      // 10. El Tamborilero
      'tamborilero': [
        ['D4', 0.25], ['E4', 0.25], ['F4', 0.35], ['F4', 0.3], ['F4', 0.3], ['G4', 0.25], ['F4', 0.25], ['E4', 0.25], ['D4', 0.6],
        ['D4', 0.25], ['E4', 0.25], ['F4', 0.3], ['G4', 0.3], ['A4', 0.5], ['G4', 0.6]
      ],
      // 11. Blanca Navidad
      'blanca_navidad': [
        ['E4', 0.35], ['F4', 0.25], ['E4', 0.25], ['D#4', 0.25], ['E4', 0.35], ['F4', 0.35], ['F#4', 0.35], ['G4', 0.7],
        ['A4', 0.35], ['B4', 0.35], ['C5', 0.5], ['A4', 0.35], ['F4', 0.7]
      ],
      // 12. Last Christmas
      'last_christmas': [
        ['C5', 0.3], ['C5', 0.3], ['D5', 0.3], ['B4', 0.3],
        ['A4', 0.4], ['A4', 0.25], ['C5', 0.25], ['D5', 0.25],
        ['B4', 0.4], ['G4', 0.4], ['A4', 0.6]
      ],
      // 13. Santa Claus Llegó a la Ciudad
      'santa_claus': [
        ['G4', 0.25], ['E4', 0.25], ['F4', 0.25], ['G4', 0.3], ['G4', 0.3], ['G4', 0.4],
        ['A4', 0.25], ['F4', 0.25], ['G4', 0.25], ['A4', 0.3], ['A4', 0.3], ['A4', 0.4],
        ['B4', 0.25], ['G4', 0.25], ['A4', 0.25], ['B4', 0.3], ['C5', 0.6]
      ],
      // 14. Let It Snow
      'let_it_snow': [
        ['B4', 0.3], ['A4', 0.2], ['G4', 0.3], ['F#4', 0.2], ['G4', 0.3], ['E4', 0.5],
        ['A4', 0.3], ['G4', 0.2], ['F#4', 0.3], ['E4', 0.2], ['F#4', 0.3], ['D4', 0.5]
      ],
      // 15. Frosty the Snowman
      'frosty': [
        ['G4', 0.35], ['E4', 0.25], ['F4', 0.2], ['G4', 0.35], ['C5', 0.6],
        ['B4', 0.25], ['C5', 0.25], ['D5', 0.25], ['C5', 0.25], ['B4', 0.25], ['A4', 0.25], ['G4', 0.5]
      ],
      // 16. Hacia Belén va una Burra
      'burra_belen': [
        ['C5', 0.25], ['C5', 0.25], ['B4', 0.25], ['A4', 0.25], ['G4', 0.4],
        ['E4', 0.25], ['G4', 0.25], ['C5', 0.35], ['D5', 0.2], ['C5', 0.5]
      ],
      // 17. Ay del Chiquirritín
      'chiquirritin': [
        ['E4', 0.25], ['G4', 0.25], ['G4', 0.25], ['G4', 0.25], ['A4', 0.25], ['G4', 0.35], ['E4', 0.45],
        ['D4', 0.25], ['F4', 0.25], ['F4', 0.25], ['E4', 0.25], ['D4', 0.25], ['C4', 0.5]
      ],
      // 18. La Marimorena
      'marimorena': [
        ['G4', 0.25], ['G4', 0.25], ['G4', 0.25], ['A4', 0.25], ['B4', 0.3], ['C5', 0.5],
        ['C5', 0.25], ['B4', 0.25], ['A4', 0.25], ['G4', 0.25], ['F4', 0.25], ['E4', 0.5]
      ],
      // 19. Rockin' Around the Christmas Tree
      'rockin_tree': [
        ['G4', 0.25], ['E4', 0.25], ['G4', 0.25], ['E4', 0.25], ['C5', 0.4], ['B4', 0.25], ['A4', 0.4],
        ['F4', 0.25], ['D4', 0.25], ['F4', 0.25], ['D4', 0.25], ['B4', 0.4], ['A4', 0.25], ['G4', 0.5]
      ],
      // 20. Jingle Bell Rock
      'jingle_bell_rock': [
        ['D5', 0.25], ['D5', 0.25], ['D5', 0.3], ['B4', 0.25], ['B4', 0.25], ['B4', 0.3],
        ['A4', 0.25], ['B4', 0.25], ['A4', 0.25], ['F#4', 0.3], ['D4', 0.5]
      ]
    };

    const notes = songs[carolId] || songs['jingle_bells'];
    this.isPlayingMelody = true;
    let accumulatedTime = 0;

    notes.forEach(([note, duration], index) => {
      const noteDelay = accumulatedTime * 1000;
      accumulatedTime += duration + 0.08;

      const timerId = setTimeout(() => {
        if (!this.isPlayingMelody || this.isMuted) return;

        const freq = noteFrequencies[note];
        if (freq && freq > 0) {
          const t = this.ctx.currentTime;
          // Dual bell chime synth for Christmas feel
          const osc1 = this.ctx.createOscillator();
          const osc2 = this.ctx.createOscillator();
          const gain = this.ctx.createGain();

          osc1.type = 'triangle';
          osc1.frequency.setValueAtTime(freq, t);

          osc2.type = 'sine';
          osc2.frequency.setValueAtTime(freq * 2, t);

          gain.gain.setValueAtTime(0.35, t);
          gain.gain.exponentialRampToValueAtTime(0.001, t + duration);

          osc1.connect(gain);
          osc2.connect(gain);
          gain.connect(this.sfxGain);

          osc1.start(t);
          osc2.start(t);
          osc1.stop(t + duration);
          osc2.stop(t + duration);

          if (onNoteCallback) onNoteCallback(note, index);
        }
      }, noteDelay);

      this.activeMelodyTimeout = timerId;
    });

    // Schedule finish callback
    setTimeout(() => {
      this.isPlayingMelody = false;
      if (onFinishCallback) onFinishCallback();
    }, accumulatedTime * 1000);
  }
}

const audio = new SoundEngine();


// ==========================================
// MODULE: js/modules/router.js
// ==========================================
/**
 * Ari-Navidad SPA Router Module (GPU-Composited Transitions & Zero-Leak Teardown)
 * ---------------------------------------------------------------------------
 * - Runs deterministic beforeViewChange teardown hooks at t = 0ms BEFORE
 *   transitioning so outgoing minigames release rAFs/timers/audio immediately.
 * - Syncs perfManager.setActiveView(viewKey) so CSS/Snow pause or throttle
 *   automatically when entering/exiting Canvas games.
 * - Overlays leaving & entering views cleanly using GPU transform/opacity
 *   classes (160-200ms) with monotonic token anti-race protection.
 */




class ViewRouter {
  constructor() {
    this.currentViewId = 'view-lobby';
    this.currentViewKey = 'lobby';
    this.beforeViewChangeListeners = [];
    this.viewChangeListeners = [];
    this.views = {};
    this._navToken = 0;
    this._cleanupTimers = new Set();
  }

  init() {
    this.views = {
      'lobby': document.getElementById('view-lobby'),
      'minigame1': document.getElementById('view-minigame1'),
      'minigame2': document.getElementById('view-minigame2'),
      'minigame3': document.getElementById('view-minigame3'),
      'minigame4': document.getElementById('view-minigame4'),
      'minigame5': document.getElementById('view-minigame5'),
      'arcade-host': document.getElementById('view-arcade-host'),
      'roulette': document.getElementById('view-roulette')
    };

    const navBtnLobby = document.getElementById('nav-btn-lobby');
    const navBtnRoulette = document.getElementById('nav-btn-roulette');

    if (navBtnLobby) {
      navBtnLobby.onclick = (e) => {
        e.preventDefault();
        audio.playClick();
        this.navigateTo('lobby');
      };
    }

    if (navBtnRoulette) {
      navBtnRoulette.onclick = (e) => {
        e.preventDefault();
        audio.playClick();
        this.navigateTo('roulette');
      };
    }

    document.querySelectorAll('.btn-back-lobby').forEach((btn) => {
      btn.onclick = (e) => {
        e.preventDefault();
        audio.playClick();
        this.navigateTo('lobby');
      };
    });

    perfManager.setActiveView(this.currentViewKey);
  }

  onBeforeViewChange(callback) {
    this.beforeViewChangeListeners.push(callback);
  }

  onViewChange(callback) {
    this.viewChangeListeners.push(callback);
  }

  _clearPendingTransitionClasses() {
    this._cleanupTimers.forEach((id) => clearTimeout(id));
    this._cleanupTimers.clear();
    document.querySelectorAll('.spa-view').forEach((v) => {
      v.classList.remove('view-leaving', 'view-entering', 'dir-enter-game', 'dir-exit-game');
      // Ensure no stale inline styles override CSS class visibility
      if (v.style) {
        v.style.display = '';
        v.style.opacity = '';
        v.style.zIndex = '';
      }
    });
  }

  navigateTo(viewKey) {
    if (!this.views || !this.views[viewKey]) {
      this.init();
    }

    const targetView = this.views[viewKey] || document.getElementById(`view-${viewKey}`);
    if (!targetView) {
      console.warn(`View "${viewKey}" not found.`);
      return false;
    }

    const previousViewKey = this.currentViewKey;
    const previousView = this.views[previousViewKey] || document.getElementById(this.currentViewId);
    const isSameView = previousView === targetView && targetView.classList.contains('active-view');

    // 1. Run deterministic teardown hooks IMMEDIATELY at t = 0ms
    this.beforeViewChangeListeners.forEach((fn) => {
      try {
        fn(previousViewKey, viewKey);
      } catch (err) {
        console.warn('[ViewRouter] beforeViewChange listener error:', err);
      }
    });

    // 2. Sync Performance Manager & body[data-active-view]
    perfManager.setActiveView(viewKey);

    if (isSameView) {
      targetView.scrollTop = 0;
      this.viewChangeListeners.forEach((fn) => {
        try { fn(viewKey, previousViewKey); } catch (_) {}
      });
      return true;
    }

    const token = ++this._navToken;
    this._clearPendingTransitionClasses();

    const dirClass = viewKey === 'lobby' ? 'dir-exit-game' : 'dir-enter-game';
    const enterMs = perfManager.isFluid() ? 165 : 210;
    const exitMs = perfManager.isFluid() ? 150 : 175;

    // 3. Deactivate all other views; animate leaving view cleanly in background layer
    document.querySelectorAll('.spa-view').forEach((v) => {
      if (v !== targetView) {
        v.classList.remove('active-view');
      }
    });

    if (previousView && previousView !== targetView) {
      previousView.classList.add('view-leaving', dirClass);
      const leaveTimer = setTimeout(() => {
        this._cleanupTimers.delete(leaveTimer);
        if (this._navToken === token) {
          previousView.classList.remove('view-leaving', dirClass);
        }
      }, exitMs + 30);
      this._cleanupTimers.add(leaveTimer);
    }

    // 4. Activate target view with GPU entrance animation
    targetView.classList.add('active-view', 'view-entering', dirClass);
    this.currentViewId = targetView.id;
    this.currentViewKey = viewKey;
    targetView.scrollTop = 0;

    const enterTimer = setTimeout(() => {
      this._cleanupTimers.delete(enterTimer);
      if (this._navToken === token) {
        targetView.classList.remove('view-entering', dirClass);
      }
    }, enterMs + 35);
    this._cleanupTimers.add(enterTimer);

    // 5. Notify post-transition listeners
    this.viewChangeListeners.forEach((fn) => {
      try {
        fn(viewKey, previousViewKey);
      } catch (err) {
        console.warn('[ViewRouter] viewChange listener error:', err);
      }
    });

    return true;
  }
}

const router = new ViewRouter();


// ==========================================
// MODULE: js/modules/twitch-chat.js
// ==========================================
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

class TwitchChatBridge {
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

const twitchChat = new TwitchChatBridge({ channel: 'imarixu' });


// ==========================================
// MODULE: js/modules/live-chat-panel.js
// ==========================================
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





class LiveChatPanel {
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
function enhanceLegacyChatPanels() {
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


// ==========================================
// MODULE: js/modules/game-engine.js
// ==========================================
/**
 * Ari-Navidad Core Minigame Engine & Lifecycle Manager (60 FPS Optimized)
 * ---------------------------------------------------------------------------
 * Guarantees smooth, zero-leak transitions across all 25 minigames:
 * - GameScope tracks & disposes every requestAnimationFrame (auto-pausing
 *   when tab is hidden), timeout, interval, listener, ResizeObserver, and
 *   Twitch chat subscription.
 * - BaseMinigame provides adaptive HiDPI Canvas scaling (via perfManager),
 *   rAF-coalesced resizing, and clean victory/chat-hit helpers.
 * - GameHost mounts/unmounts any minigame inside #view-arcade-host, frees GPU
 *   canvas buffers on exit, and triggers fast GPU stage-swap transitions.
 */







class GameScope {
  constructor(label = 'game') {
    this.label = label;
    this.disposed = false;
    this._rafs = new Set();
    this._rafControllers = new Set();
    this._timeouts = new Set();
    this._intervals = new Set();
    this._listeners = [];
    this._chatUnsubs = [];
    this._perfUnsubs = [];
    this._observers = [];
    this._cleanups = [];

    // Auto-pause / auto-resume all managed rAF loops when browser tab hides/shows
    const unsubVis = perfManager.onVisibilityChange((hidden) => {
      if (this.disposed) return;
      this._rafControllers.forEach((ctrl) => {
        if (hidden) ctrl.pauseForVisibility();
        else ctrl.resumeForVisibility();
      });
    });
    this._perfUnsubs.push(unsubVis);
  }

  /**
   * Starts a leak-safe, visibility-aware requestAnimationFrame loop with
   * clamped delta-time (seconds). Returns a stop() function.
   */
  raf(callback, options = {}) {
    if (this.disposed) return () => {};
    let active = true;
    let rafId = null;
    let lastTime = performance.now();
    let lastRender = 0;
    const minFrameMs = options.fpsCap && options.fpsCap < 58 ? (1000 / options.fpsCap) : 0;

    const step = (now) => {
      if (!active || this.disposed || perfManager.isDocumentHidden()) {
        rafId = null;
        return;
      }
      this._rafs.delete(rafId);
      rafId = null;

      if (minFrameMs > 0 && lastRender > 0 && (now - lastRender) < minFrameMs) {
        rafId = requestAnimationFrame(step);
        this._rafs.add(rafId);
        return;
      }

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      lastRender = now;

      try {
        callback(dt, now);
      } catch (err) {
        console.error(`[GameScope:${this.label}] rAF error:`, err);
      }

      if (active && !this.disposed && !perfManager.isDocumentHidden()) {
        rafId = requestAnimationFrame(step);
        this._rafs.add(rafId);
      }
    };

    const ctrl = {
      pauseForVisibility: () => {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          this._rafs.delete(rafId);
          rafId = null;
        }
      },
      resumeForVisibility: () => {
        if (active && !this.disposed && rafId === null) {
          lastTime = performance.now();
          lastRender = 0;
          rafId = requestAnimationFrame(step);
          this._rafs.add(rafId);
        }
      }
    };
    this._rafControllers.add(ctrl);

    if (!perfManager.isDocumentHidden()) {
      rafId = requestAnimationFrame(step);
      this._rafs.add(rafId);
    }

    return () => {
      active = false;
      this._rafControllers.delete(ctrl);
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        this._rafs.delete(rafId);
        rafId = null;
      }
    };
  }

  setTimeout(fn, delayMs) {
    if (this.disposed) return null;
    const id = window.setTimeout(() => {
      this._timeouts.delete(id);
      if (!this.disposed) fn();
    }, delayMs);
    this._timeouts.add(id);
    return id;
  }

  clearTimeout(id) {
    if (id === null || id === undefined) return;
    window.clearTimeout(id);
    this._timeouts.delete(id);
  }

  setInterval(fn, intervalMs) {
    if (this.disposed) return null;
    const id = window.setInterval(() => {
      if (!this.disposed && !perfManager.isDocumentHidden()) fn();
    }, intervalMs);
    this._intervals.add(id);
    return id;
  }

  clearInterval(id) {
    if (id === null || id === undefined) return;
    window.clearInterval(id);
    this._intervals.delete(id);
  }

  on(target, event, handler, options) {
    if (this.disposed || !target || !target.addEventListener) return () => {};
    target.addEventListener(event, handler, options);
    const entry = { target, event, handler, options };
    this._listeners.push(entry);
    return () => {
      target.removeEventListener(event, handler, options);
      const idx = this._listeners.indexOf(entry);
      if (idx !== -1) this._listeners.splice(idx, 1);
    };
  }

  observeResize(element, callback) {
    if (this.disposed || !element) return () => {};
    let pendingRaf = null;
    const schedule = (entries) => {
      if (pendingRaf !== null || this.disposed) return;
      pendingRaf = requestAnimationFrame(() => {
        pendingRaf = null;
        if (!this.disposed) callback(entries);
      });
      this._rafs.add(pendingRaf);
    };

    if (typeof ResizeObserver !== 'undefined') {
      const obs = new ResizeObserver((entries) => schedule(entries));
      obs.observe(element);
      this._observers.push(obs);
      return () => obs.disconnect();
    }
    return this.on(window, 'resize', () => schedule([]), { passive: true });
  }

  onChatEvent(handler) {
    if (this.disposed) return () => {};
    const unsub = twitchChat.onChatEvent((payload) => {
      if (!this.disposed) handler(payload);
    });
    this._chatUnsubs.push(unsub);
    return unsub;
  }

  onChatWord(handler) {
    if (this.disposed) return () => {};
    const unsub = twitchChat.onWord((wordEvent) => {
      if (!this.disposed) handler(wordEvent);
    });
    this._chatUnsubs.push(unsub);
    return unsub;
  }

  onChatExactWord(targetWords, handler) {
    if (this.disposed) return () => {};
    const unsub = twitchChat.onExactWord(targetWords, (matchEvent) => {
      if (!this.disposed) handler(matchEvent);
    });
    this._chatUnsubs.push(unsub);
    return unsub;
  }

  onChatStatus(handler) {
    if (this.disposed) return () => {};
    const unsub = twitchChat.onStatusChange((connected, label, state) => {
      if (!this.disposed) handler(connected, label, state);
    });
    this._chatUnsubs.push(unsub);
    return unsub;
  }

  onQualityChange(handler) {
    if (this.disposed) return () => {};
    const unsub = perfManager.onModeChange((mode) => {
      if (!this.disposed) handler(mode);
    });
    this._perfUnsubs.push(unsub);
    return unsub;
  }

  addCleanup(fn) {
    if (typeof fn === 'function') {
      this._cleanups.push(fn);
    }
  }

  getActiveResourceCounts() {
    return {
      rafs: this._rafs.size,
      timeouts: this._timeouts.size,
      intervals: this._intervals.size,
      listeners: this._listeners.length,
      chatSubs: this._chatUnsubs.length,
      observers: this._observers.length
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;

    this._rafControllers.clear();
    this._rafs.forEach((id) => cancelAnimationFrame(id));
    this._rafs.clear();

    this._timeouts.forEach((id) => window.clearTimeout(id));
    this._timeouts.clear();

    this._intervals.forEach((id) => window.clearInterval(id));
    this._intervals.clear();

    this._listeners.forEach(({ target, event, handler, options }) => {
      try { target.removeEventListener(event, handler, options); } catch (_) {}
    });
    this._listeners = [];

    this._chatUnsubs.forEach((unsub) => {
      try { unsub(); } catch (_) {}
    });
    this._chatUnsubs = [];

    this._perfUnsubs.forEach((unsub) => {
      try { unsub(); } catch (_) {}
    });
    this._perfUnsubs = [];

    this._observers.forEach((obs) => {
      try { obs.disconnect(); } catch (_) {}
    });
    this._observers = [];

    this._cleanups.forEach((fn) => {
      try { fn(); } catch (_) {}
    });
    this._cleanups = [];
  }
}

/**
 * Standard Base Class for all HTML5/Canvas/JS Minigames (Games 6-25 & Future).
 */
class BaseMinigame {
  constructor(meta, context) {
    this.meta = meta;
    this.context = context;
    this.container = context.stageContainer;
    this.scope = context.scope;
    this.chat = twitchChat;
    this.chatPanel = context.chatPanel;
    this.audio = audio;
    this.confetti = confetti;
    this.perf = perfManager;
    this.appState = context.appState;
    this.isMounted = false;
  }

  mount() {
    this.isMounted = true;
  }

  reset() {
    // Subclasses implement clean game state reset
  }

  unmount() {
    this.isMounted = false;
    this.scope.dispose();
  }

  /**
   * Creates an adaptive HiDPI canvas synced with perfManager quality mode
   * (dpr = 1 in Fluida mode, <= 1.5 in Alta mode) and coalesced ResizeObserver.
   */
  createResponsiveCanvas(wrapperEl, options = {}) {
    const minHeight = options.minHeight || 420;
    const canvas = document.createElement('canvas');
    canvas.className = options.className || 'arcade-game-canvas';
    wrapperEl.appendChild(canvas);

    const ctx = canvas.getContext('2d', options.alpha === false ? { alpha: false } : undefined);
    const state = { width: 800, height: minHeight, dpr: 1 };

    const syncSize = () => {
      const rect = wrapperEl.getBoundingClientRect();
      const cssW = Math.max(320, Math.floor(rect.width || 800));
      const cssH = Math.max(minHeight, Math.floor(rect.height || minHeight));
      const dpr = perfManager.getCanvasDpr();

      if (state.width === cssW && state.height === cssH && state.dpr === dpr && canvas.width > 0) {
        return;
      }

      state.width = cssW;
      state.height = cssH;
      state.dpr = dpr;

      canvas.width = Math.floor(cssW * dpr);
      canvas.height = Math.floor(cssH * dpr);
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }

      if (typeof options.onResize === 'function') {
        options.onResize(state);
      }
    };

    syncSize();
    this.scope.observeResize(wrapperEl, syncSize);
    this.scope.onQualityChange(() => syncSize());

    // Release GPU canvas backing buffer deterministically on dispose
    this.scope.addCleanup(() => {
      canvas.width = 0;
      canvas.height = 0;
    });

    return {
      canvas,
      ctx,
      syncSize,
      getSize: () => ({ width: state.width, height: state.height, dpr: state.dpr })
    };
  }

  startLoop(tickFn, options = {}) {
    return this.scope.raf(tickFn, options);
  }

  markChatHit(payloadOrMsgId, { matchedWords = [], tag = 'EN JUEGO', accent = 'cyan' } = {}) {
    const msgId = typeof payloadOrMsgId === 'string' ? payloadOrMsgId : payloadOrMsgId?.id;
    if (!msgId) return;
    this.chat.markMessageMatched(msgId, { matchedWords, tag, accent });
  }

  updateChatContext(ctx) {
    if (this.chatPanel) {
      this.chatPanel.setGameContext(ctx);
    }
  }

  triggerVictory(winData = {}) {
    if (this.appState) {
      this.appState.spinsAvailable = (this.appState.spinsAvailable || 0) + 1;
      this.appState.hasWonMinigame = true;
    }
    this.confetti.blast(140);
    this.audio.playVictoryFanfare();
    if (typeof this.context.onVictory === 'function') {
      this.context.onVictory({
        gameName: this.meta.title,
        winner: winData.winner || 'Chat de #imarixu',
        score: winData.score ?? 1,
        avgSpeed: winData.avgSpeed ?? '0.8',
        ...winData
      });
    }
  }
}

/**
 * Interactive 60 FPS Neon Canvas Stage for catalog blueprint slots (Games 6-25).
 * Uses cached offscreen backdrop + zero shadowBlur + pre-measured orb labels.
 */
class ArchitecturePreviewMinigame extends BaseMinigame {
  mount() {
    super.mount();
    this.particles = [];
    this.wordOrbs = [];
    this.totalWords = 0;
    this.keywordHits = 0;
    this.fps = 60;
    this._fpsFrames = 0;
    this._fpsTimer = 0;
    this.time = 0;
    this._bgCacheCanvas = null;

    const keywords = this.meta.keywords || ['nieve', 'regalo', 'turbo', 'navidad'];

    this.container.innerHTML = `
      <div class="arcade-preview-shell">
        <div class="arcade-hud-strip">
          <div class="arcade-hud-chip">
            <span class="chip-label">ESTADO</span>
            <span class="chip-val cyan">MOTOR 60 FPS · LISTO</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">PALABRAS RECIBIDAS</span>
            <span class="chip-val gold" data-role="stat-words">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">PALABRAS CLAVE</span>
            <span class="chip-val pink" data-role="stat-hits">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">RENDIMIENTO</span>
            <span class="chip-val green" data-role="stat-fps">60 FPS</span>
          </div>
        </div>

        <div class="arcade-canvas-stage" data-role="canvas-wrap"></div>

        <div class="arcade-preview-footer">
          <div class="preview-blueprint-note">
            <span class="bp-icon">${this.meta.icon}</span>
            <div>
              <strong>${twitchChat.escapeHtml(this.meta.title)}</strong> — ${twitchChat.escapeHtml(this.meta.description)}
              <div class="bp-sub">
                Mecánica de chat prevista: <span>${twitchChat.escapeHtml(this.meta.chatMode)}</span> · Prueba escribiendo palabras en el panel derecho o activando el Simulador.
              </div>
            </div>
          </div>
          <div class="preview-resource-pill" data-role="resource-pill">rAF: 1 · Subs: 2</div>
        </div>
      </div>
    `;

    this.statWordsEl = this.container.querySelector('[data-role="stat-words"]');
    this.statHitsEl = this.container.querySelector('[data-role="stat-hits"]');
    this.statFpsEl = this.container.querySelector('[data-role="stat-fps"]');
    this.resourcePillEl = this.container.querySelector('[data-role="resource-pill"]');
    const wrap = this.container.querySelector('[data-role="canvas-wrap"]');

    this.canvasCtrl = this.createResponsiveCanvas(wrap, {
      minHeight: 420,
      alpha: false,
      onResize: ({ width, height }) => this._rebuildBackgroundCache(width, height)
    });

    const { width, height } = this.canvasCtrl.getSize();
    this._rebuildBackgroundCache(width, height);

    this.scope.addCleanup(() => {
      if (this._bgCacheCanvas) {
        this._bgCacheCanvas.width = 0;
        this._bgCacheCanvas.height = 0;
        this._bgCacheCanvas = null;
      }
    });

    const keywordSet = new Set(keywords.map((w) => this.chat.normalizeWord(w)));

    this.scope.onChatEvent((payload) => {
      this.totalWords += payload.words.length;
      if (this.statWordsEl) this.statWordsEl.textContent = String(this.totalWords);

      const matched = payload.words.filter((w) => keywordSet.has(w));
      const isKey = matched.length > 0;
      if (isKey) {
        this.keywordHits += matched.length;
        if (this.statHitsEl) this.statHitsEl.textContent = String(this.keywordHits);
        this.markChatHit(payload, {
          matchedWords: matched,
          tag: `✨ ${matched[0].toUpperCase()}`,
          accent: 'gold'
        });
        this.audio.playTone(740, 'triangle', 0.08, 0, 0.25);
      } else {
        this.markChatHit(payload, {
          matchedWords: [payload.primaryWord],
          tag: '💬 EN CANVAS',
          accent: 'cyan'
        });
      }

      this._spawnWordOrb(payload.primaryWord, payload.displayName, payload.userColor, isKey);
    });

    this.scope.setInterval(() => {
      if (!this.resourcePillEl) return;
      const r = this.scope.getActiveResourceCounts();
      const modeLabel = perfManager.isFluid() ? 'FLUIDA' : 'ALTA';
      this.resourcePillEl.textContent = `${modeLabel} · rAF: ${r.rafs} · ChatSubs: ${r.chatSubs}`;
    }, 500);

    this.startLoop((dt) => this._updateAndDraw(dt));
  }

  _rebuildBackgroundCache(width, height) {
    const bg = this._bgCacheCanvas || document.createElement('canvas');
    bg.width = Math.max(1, width);
    bg.height = Math.max(1, height);
    const g = bg.getContext('2d');
    if (!g) return;

    const grad = g.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, '#0e0524');
    grad.addColorStop(0.55, '#1b0938');
    grad.addColorStop(1, '#090314');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);

    // Pre-bake static synthwave perspective horizon grid in a single batched stroke
    const horizonY = height * 0.68;
    g.strokeStyle = 'rgba(0, 240, 255, 0.14)';
    g.lineWidth = 1;
    g.beginPath();
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const y = horizonY + t * t * (height - horizonY);
      g.moveTo(0, y);
      g.lineTo(width, y);
    }
    const cols = 12;
    for (let i = -cols; i <= cols; i++) {
      g.moveTo(width * 0.5 + i * 32, horizonY);
      g.lineTo(width * 0.5 + i * 110, height);
    }
    g.stroke();

    // Soft central radial ambient glow pre-baked
    const radial = g.createRadialGradient(width * 0.5, height * 0.36, 10, width * 0.5, height * 0.36, 135);
    radial.addColorStop(0, 'rgba(255, 0, 127, 0.28)');
    radial.addColorStop(0.6, 'rgba(0, 240, 255, 0.1)');
    radial.addColorStop(1, 'rgba(0, 0, 0, 0)');
    g.fillStyle = radial;
    g.beginPath();
    g.arc(width * 0.5, height * 0.36, 135, 0, Math.PI * 2);
    g.fill();

    this._bgCacheCanvas = bg;
  }

  reset() {
    this.particles = [];
    this.wordOrbs = [];
    this.totalWords = 0;
    this.keywordHits = 0;
    if (this.statWordsEl) this.statWordsEl.textContent = '0';
    if (this.statHitsEl) this.statHitsEl.textContent = '0';
    this.chat.resetWordStats();
  }

  _spawnWordOrb(word, author, color, isKey) {
    const { width, height } = this.canvasCtrl.getSize();
    const { ctx } = this.canvasCtrl;
    const x = 90 + Math.random() * Math.max(80, width - 180);
    const y = height - 44;
    const upper = word.toUpperCase();

    // Measure text ONCE on spawn (zero measureText per frame)
    let boxW = 96;
    if (ctx) {
      ctx.font = `700 ${isKey ? 20 : 16}px "Luckiest Guy", sans-serif`;
      boxW = Math.max(76, ctx.measureText(upper).width + 28);
    }

    this.wordOrbs.push({
      word: upper,
      author,
      color: isKey ? '#ffe600' : (color || '#00f0ff'),
      isKey,
      x,
      y,
      boxW,
      boxH: isKey ? 36 : 30,
      vx: (Math.random() - 0.5) * 48,
      vy: -(75 + Math.random() * 55),
      alpha: 1,
      life: 3.2
    });

    const maxParticles = Math.round(140 * perfManager.getParticleScale());
    const burstCount = Math.max(4, Math.round((isKey ? 20 : 9) * perfManager.getParticleScale()));
    for (let i = 0; i < burstCount; i++) {
      if (this.particles.length >= maxParticles) this.particles.shift();
      const ang = Math.random() * Math.PI * 2;
      const spd = 40 + Math.random() * (isKey ? 150 : 90);
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        r: isKey ? 2.4 + Math.random() * 2.8 : 1.5 + Math.random() * 2,
        color: isKey ? (i % 2 === 0 ? '#ffe600' : '#ff007f') : '#00f0ff',
        life: 0.65 + Math.random() * 0.45,
        maxLife: 1.1
      });
    }

    const maxOrbs = perfManager.isFluid() ? 18 : 30;
    if (this.wordOrbs.length > maxOrbs) {
      this.wordOrbs.shift();
    }
  }

  _updateAndDraw(dt) {
    this.time += dt;
    this._fpsFrames++;
    this._fpsTimer += dt;
    if (this._fpsTimer >= 0.5) {
      this.fps = Math.round(this._fpsFrames / this._fpsTimer);
      this._fpsFrames = 0;
      this._fpsTimer = 0;
      if (this.statFpsEl) this.statFpsEl.textContent = `${this.fps} FPS`;
    }

    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    // 1. Blit pre-baked static background + grid in a single drawImage call
    if (this._bgCacheCanvas) {
      ctx.drawImage(this._bgCacheCanvas, 0, 0, width, height);
    } else {
      ctx.fillStyle = '#0e0524';
      ctx.fillRect(0, 0, width, height);
    }

    // 2. Central emblem (zero shadowBlur)
    const centerY = height * 0.36 + Math.sin(this.time * 2.2) * 5;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.font = '54px sans-serif';
    ctx.fillText(this.meta.icon || '🎮', width * 0.5, centerY + 12);

    ctx.font = '700 22px "Luckiest Guy", sans-serif';
    ctx.fillStyle = '#090314';
    ctx.fillText(`JUEGO #${String(this.meta.number).padStart(2, '0')} · ${this.meta.title.toUpperCase()}`, width * 0.5 + 2, centerY + 58);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(`JUEGO #${String(this.meta.number).padStart(2, '0')} · ${this.meta.title.toUpperCase()}`, width * 0.5, centerY + 56);

    ctx.font = '600 13px "Montserrat", sans-serif';
    ctx.fillStyle = '#bfefff';
    ctx.fillText('Escribe palabras normales en el Chat en Vivo o activa el Simulador para probar el flujo en tiempo real', width * 0.5, centerY + 80);

    // 3. Particles (zero save/restore)
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 120 * dt;
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 4. Floating Word Orbs (pre-measured widths, zero save/restore)
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = this.wordOrbs.length - 1; i >= 0; i--) {
      const o = this.wordOrbs[i];
      o.life -= dt;
      if (o.life <= 0) {
        this.wordOrbs.splice(i, 1);
        continue;
      }
      o.x += o.vx * dt;
      o.y += o.vy * dt;
      o.vy *= 0.985;
      ctx.globalAlpha = Math.min(1, o.life / 0.8);

      ctx.fillStyle = o.isKey ? 'rgba(255, 0, 127, 0.86)' : 'rgba(12, 6, 28, 0.88)';
      ctx.strokeStyle = o.color;
      ctx.lineWidth = o.isKey ? 2.4 : 1.5;
      ctx.beginPath();
      ctx.roundRect(o.x - o.boxW * 0.5, o.y - o.boxH * 0.5, o.boxW, o.boxH, 10);
      ctx.fill();
      ctx.stroke();

      ctx.font = `700 ${o.isKey ? 20 : 16}px "Luckiest Guy", sans-serif`;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(o.word, o.x, o.y + 1);

      ctx.font = '700 11px "Rajdhani", sans-serif';
      ctx.fillStyle = o.color;
      ctx.fillText(o.author, o.x, o.y - o.boxH * 0.5 - 9);
    }

    ctx.globalAlpha = 1;
  }
}

/**
 * Unified Host View Controller for Games 6-25 inside #view-arcade-host.
 * Ensures clean mount/unmount transitions with zero memory, GPU, or rAF leaks.
 */
class GameHost {
  constructor(options = {}) {
    this.appState = options.appState || {};
    this.onVictory = options.onVictory || null;
    this.currentMeta = null;
    this.currentInstance = null;
    this.currentScope = null;
    this.currentChatPanel = null;
    this._swapToggle = false;

    this.hostViewEl = null;
    this.tagEl = null;
    this.titleEl = null;
    this.instructionsBodyEl = null;
    this.instructionsPillEl = null;
    this.instructionsCardEl = null;
    this.stageMountEl = null;
    this.chatMountEl = null;
    this.layoutEl = null;
    this.btnResetEl = null;
    this.btnToggleInstructionsEl = null;
  }

  initDOM() {
    this.hostViewEl = document.getElementById('view-arcade-host');
    this.tagEl = document.getElementById('arcade-host-tag');
    this.titleEl = document.getElementById('arcade-host-title');
    this.instructionsCardEl = document.getElementById('arcade-instructions-card');
    this.instructionsBodyEl = document.getElementById('arcade-instructions-body');
    this.instructionsPillEl = document.getElementById('arcade-instructions-pill');
    this.stageMountEl = document.getElementById('arcade-game-mount');
    this.chatMountEl = document.getElementById('arcade-live-chat-mount');
    this.layoutEl = document.getElementById('arcade-stage-layout');
    this.btnResetEl = document.getElementById('arcade-btn-reset');
    this.btnToggleInstructionsEl = document.getElementById('arcade-btn-instructions');

    if (this.btnResetEl) {
      this.btnResetEl.onclick = (e) => {
        e.preventDefault();
        audio.playClick();
        if (this.currentInstance && typeof this.currentInstance.reset === 'function') {
          this.currentInstance.reset();
        }
      };
    }

    const toggleInstructions = (e) => {
      if (e) e.preventDefault();
      if (!this.instructionsBodyEl) return;
      audio.playClick();
      const collapsed = this.instructionsBodyEl.classList.toggle('collapsed');
      if (this.instructionsPillEl) {
        this.instructionsPillEl.textContent = collapsed ? 'Ver Instrucciones ▼' : 'Ocultar ▲';
      }
    };

    if (this.btnToggleInstructionsEl) {
      this.btnToggleInstructionsEl.onclick = toggleInstructions;
    }
    const header = this.instructionsCardEl?.querySelector('.instructions-header');
    if (header) {
      header.onclick = toggleInstructions;
    }
  }

  /**
   * Atomically tears down the active minigame, its GameScope (rAFs, timers, listeners),
   * GPU canvas backing stores, its LiveChatPanel, and resets active audio/chat state.
   */
  unmountCurrent() {
    if (this.currentInstance) {
      try {
        this.currentInstance.unmount();
      } catch (err) {
        console.warn('[GameHost] Error during game unmount:', err);
      }
      this.currentInstance = null;
    }

    if (this.currentScope) {
      this.currentScope.dispose();
      this.currentScope = null;
    }

    if (this.currentChatPanel) {
      this.currentChatPanel.destroy();
      this.currentChatPanel = null;
    }

    twitchChat.stopAutoSimulation();
    twitchChat.endRound();
    twitchChat.clearActiveWatchWords();
    audio.stopMelody();

    if (this.stageMountEl) {
      // Explicitly free any GPU canvas buffers before clearing DOM
      this.stageMountEl.querySelectorAll('canvas').forEach((c) => {
        c.width = 0;
        c.height = 0;
      });
      this.stageMountEl.innerHTML = '';
    }
    if (this.chatMountEl) {
      this.chatMountEl.innerHTML = '';
    }
    if (this.layoutEl) {
      this.layoutEl.classList.remove('chat-collapsed');
    }

    this.currentMeta = null;
  }

  /**
   * Mounts a catalog game cleanly inside #view-arcade-host with optional
   * GPU stage-swap animation when jumping directly between games.
   */
  mountGame(meta, GameClass = null, options = {}) {
    if (!this.hostViewEl) this.initDOM();
    if (!this.stageMountEl || !this.chatMountEl) return;

    // 1. Deterministic teardown of any previous game first
    this.unmountCurrent();
    twitchChat.resetWordStats();

    this.currentMeta = meta;

    // 2. Update host view header & instructions
    if (this.tagEl) {
      this.tagEl.textContent = `${meta.icon} MINIJUEGO ${String(meta.number).padStart(2, '0')} / 25 • ${meta.category.toUpperCase()}`;
    }
    if (this.titleEl) {
      this.titleEl.innerHTML = `${twitchChat.escapeHtml(meta.title)} <span class="highlight-${meta.accent || 'cyan'}">${twitchChat.escapeHtml(meta.subtitle || 'Vicefest')}</span>`;
    }
    if (this.instructionsBodyEl) {
      const steps = meta.instructions && meta.instructions.length > 0
        ? meta.instructions
        : [
            `<strong>Participa por Chat:</strong> Escribe palabras normales en <strong>#${twitchChat.channel}</strong> (sin comandos ! ni /).`,
            `<strong>Palabras Clave:</strong> ${meta.keywords && meta.keywords.length ? meta.keywords.map((w) => `<em>${twitchChat.escapeHtml(w)}</em>`).join(', ') : 'Cualquier palabra navideña'}.`,
            `<strong>Modo Prueba:</strong> Si el chat está offline o tranquilo, activa el botón <em>Simulador</em> en el panel de Chat en Vivo.`
          ];

      this.instructionsBodyEl.innerHTML = steps.map((html, idx) => `
        <div class="instruction-step">
          <span class="step-badge">${idx + 1}</span>
          <div>${html}</div>
        </div>
      `).join('');
      this.instructionsBodyEl.classList.add('collapsed');
      if (this.instructionsPillEl) {
        this.instructionsPillEl.textContent = 'Ver Instrucciones ▼';
      }
    }

    // 3. Trigger fast zero-reflow GPU stage swap animation when stepping Prev/Next
    if (this.layoutEl && (options.direction === 'next' || options.direction === 'prev')) {
      this._swapToggle = !this._swapToggle;
      const suffix = this._swapToggle ? 'a' : 'b';
      this.layoutEl.classList.remove(
        'stage-swap-next-a', 'stage-swap-next-b',
        'stage-swap-prev-a', 'stage-swap-prev-b'
      );
      this.layoutEl.classList.add(`stage-swap-${options.direction}-${suffix}`);
    }

    // 4. Mount reusable LiveChatPanel on the side dock (never covering game stage)
    this.currentChatPanel = new LiveChatPanel(this.chatMountEl, {
      gameTitle: meta.title,
      chatHint: meta.chatHint || `Escribe palabras normales: ${(meta.keywords || []).slice(0, 4).join(', ')}`,
      keywords: meta.keywords || [],
      simPhrases: meta.simPhrases || [],
      onCollapseChange: (collapsed) => {
        if (this.layoutEl) {
          this.layoutEl.classList.toggle('chat-collapsed', collapsed);
        }
      }
    }).mount();

    // 5. Create isolated GameScope and instantiate game class (or interactive preview stage)
    this.currentScope = new GameScope(meta.id);
    const ResolvedClass = GameClass || ArchitecturePreviewMinigame;
    const context = {
      stageContainer: this.stageMountEl,
      scope: this.currentScope,
      chatPanel: this.currentChatPanel,
      appState: this.appState,
      onVictory: this.onVictory
    };

    this.currentInstance = new ResolvedClass(meta, context);
    this.currentInstance.mount();
  }
}


// ==========================================
// MODULE: js/modules/game-registry.js
// ==========================================
/**
 * Ari-Navidad 25-Minigame Catalog & Plug-and-Play Registry
 * ---------------------------------------------------------------------------
 * Central catalog for all 25 interactive Twitch-chat Christmas minigames.
 * - Games 01-05 map seamlessly to the existing legacy views (minigame1..5).
 * - Games 06-25 are pre-structured for plug-and-play registration via
 *   gameRegistry.register(id, GameClass) and run cleanly inside GameHost.
 * - Every game relies strictly on plain-text chat words (zero ! / commands).
 */

const GAME_CATALOG = [
  // =========================================================================
  // EXISTING GAMES 01 - 05 (LEGACY VIEWS PRESERVED 100%)
  // =========================================================================
  {
    id: 'game-01',
    number: 1,
    legacyViewKey: 'minigame1',
    title: 'Adivina la Canción',
    subtitle: 'Navideña',
    icon: '💿',
    category: 'Musical',
    accent: 'pink',
    implemented: true,
    chatMode: 'Escribe A, B, C, D o el título de la canción',
    description: 'Escucha el hit navideño en sintetizador Vice City y acierta al menos 10 de 20 canciones antes de que termine el tiempo.',
    keywords: ['a', 'b', 'c', 'd', 'jingle bells', 'navidad']
  },
  {
    id: 'game-02',
    number: 2,
    legacyViewKey: 'minigame2',
    title: 'Karaoke Navideño',
    subtitle: 'Vice City',
    icon: '🎤',
    category: 'Musical',
    accent: 'cyan',
    implemented: true,
    chatMode: 'Escribe la palabra oculta del villancico',
    description: 'Descifra la palabra censurada en 20 rondas con ventana anti-delay para el chat. ¡El líder gana la tirada!',
    keywords: ['navidad', 'estrella', 'nieve', 'belen']
  },
  {
    id: 'game-03',
    number: 3,
    legacyViewKey: 'minigame3',
    title: 'Winterfest Emoji',
    subtitle: 'Enigma',
    icon: '🔮',
    category: 'Palabras & Chat',
    accent: 'gold',
    implemented: true,
    chatMode: 'Escribe la película o tradición de los emojis',
    description: 'Descifra los 25 enigmas de emojis navideños. ¡El más rápido y certero lidera y gana la tirada!',
    keywords: ['grinch', 'reno', 'regalo', 'trineo']
  },
  {
    id: 'game-04',
    number: 4,
    legacyViewKey: 'minigame4',
    title: 'Atraco del Grinch',
    subtitle: 'Radio Leonida',
    icon: '🚨',
    category: 'Palabras & Chat',
    accent: 'pink',
    implemented: true,
    chatMode: 'Escribe el sospechoso o la letra A-D',
    description: 'Sintoniza la radio de Leonida y resuelve 25 casos contrarreloj. ¡Premio a los mejores reflejos y aciertos!',
    keywords: ['grinch', 'elfo', 'santa', 'duende']
  },
  {
    id: 'game-05',
    number: 5,
    legacyViewKey: 'minigame5',
    title: 'Twitch Anagrama',
    subtitle: 'Showdown',
    icon: '🔤',
    category: 'Palabras & Chat',
    accent: 'cyan',
    implemented: true,
    chatMode: 'Ordena las letras y escribe la palabra',
    description: 'Ordena las 25 palabras de neón desordenadas al ritmo del chat. ¡Gana el más veloz con más aciertos!',
    keywords: ['reno', 'nieve', 'trineo', 'turron', 'regalo']
  },

  // =========================================================================
  // NEW ARCADE / CANVAS / CHAT GAMES 06 - 25 (READY FOR PLUG-AND-PLAY)
  // =========================================================================
  {
    id: 'game-06',
    number: 6,
    title: 'Carrera de Trineos',
    subtitle: 'Neón',
    icon: '🛷',
    category: 'Arcade Canvas',
    accent: 'cyan',
    implemented: false,
    chatMode: 'Palabras de maniobra en tiempo real',
    chatHint: 'Escribe izquierda, derecha, salta o turbo para pilotar el trineo en comunidad.',
    description: 'Pilota el trineo de Santa por la autopista de Vice City esquivando ventiscas con los impulsos del chat.',
    keywords: ['izquierda', 'derecha', 'salta', 'turbo']
  },
  {
    id: 'game-07',
    number: 7,
    title: 'Batalla de Nieve',
    subtitle: 'Arena',
    icon: '❄️',
    category: 'Acción Chat',
    accent: 'pink',
    implemented: false,
    chatMode: 'Acciones rápidas por palabras del chat',
    chatHint: 'Lanza bolas de nieve o levanta escudos escribiendo lanzar, escudo, hielo o fuego.',
    description: 'Duelo helado en Canvas donde las palabras del chat cargan lanzamientos, escudos y súper ventiscas.',
    keywords: ['lanzar', 'escudo', 'hielo', 'fuego']
  },
  {
    id: 'game-08',
    number: 8,
    title: 'Árbol Cooperativo',
    subtitle: 'Vicefest',
    icon: '🎄',
    category: 'Festivo',
    accent: 'gold',
    implemented: false,
    chatMode: 'Decora el árbol con palabras de adornos',
    chatHint: 'Escribe bola, luz, estrella, regalo o lazo para colgar adornos con tu nombre.',
    description: 'Todo el chat decora un abeto gigante de neón antes de la cuenta atrás de Nochebuena.',
    keywords: ['bola', 'estrella', 'luz', 'regalo', 'lazo']
  },
  {
    id: 'game-09',
    number: 9,
    title: 'Lluvia de Regalos',
    subtitle: 'Express',
    icon: '🎁',
    category: 'Arcade Canvas',
    accent: 'gold',
    implemented: false,
    chatMode: 'Control colectivo del saco de regalos',
    chatHint: 'Mueve el saco con izquierda, derecha, correr o activa iman para atrapar regalos dorados.',
    description: 'Atrapa paquetes legendarios cayendo del cielo mientras evitas trozos de carbón de Mamá Noel.',
    keywords: ['izquierda', 'derecha', 'iman', 'correr']
  },
  {
    id: 'game-10',
    number: 10,
    title: 'Refugio Ventisca',
    subtitle: 'Supervivencia',
    icon: '🔥',
    category: 'Supervivencia',
    accent: 'pink',
    implemented: false,
    chatMode: 'Mantén el calor de la cabaña con palabras',
    chatHint: 'Escribe leña, fuego, cafe, manta o cerrar para resistir las oleadas polares.',
    description: 'Mantén encendida la chimenea de Leonida frente a una tormenta ártica coordinando recursos con el chat.',
    keywords: ['fuego', 'lena', 'cafe', 'manta']
  },
  {
    id: 'game-11',
    number: 11,
    title: 'Pinball Polo Norte',
    subtitle: 'Neón',
    icon: '🪩',
    category: 'Arcade Canvas',
    accent: 'cyan',
    implemented: false,
    chatMode: 'Flippers y bumpers activados por palabras',
    chatHint: 'Escribe izq, der, golpe o turbo para disparar los flippers y multiplicar puntos.',
    description: 'Mesa de pinball navideña con física Canvas, luces parpadeantes y combos activados por el chat.',
    keywords: ['izq', 'der', 'golpe', 'turbo']
  },
  {
    id: 'game-12',
    number: 12,
    title: 'Horno de Jengibre',
    subtitle: 'Chef Chat',
    icon: '🍪',
    category: 'Estrategia',
    accent: 'gold',
    implemented: false,
    chatMode: 'Ingredientes pedidos en tiempo real',
    chatHint: 'Completa cada pedido escribiendo harina, cacao, azucar, horno o glaseado.',
    description: 'Prepara oleadas de galletas navideñas combinando los ingredientes exactos que dicta el chat.',
    keywords: ['harina', 'cacao', 'azucar', 'horno', 'glaseado']
  },
  {
    id: 'game-13',
    number: 13,
    title: 'Escalada Helada',
    subtitle: 'Cumbre',
    icon: '🏔️',
    category: 'Supervivencia',
    accent: 'cyan',
    implemented: false,
    chatMode: 'Palabras de escalada y agarre',
    chatHint: 'Escribe subir, saltar, pico o cuerda para escalar la montaña nevada antes de la avalancha.',
    description: 'Sube una montaña vertical en Canvas con agarres sincronizados por las palabras del chat.',
    keywords: ['subir', 'saltar', 'pico', 'cuerda']
  },
  {
    id: 'game-14',
    number: 14,
    title: 'Defensa del Taller',
    subtitle: 'Elfos TD',
    icon: '🛡️',
    category: 'Estrategia',
    accent: 'pink',
    implemented: false,
    chatMode: 'Despliega defensas con palabras tácticas',
    chatHint: 'Escribe torre, hielo, rayo o reparar para frenar a los robots traviesos del Grinch.',
    description: 'Protege el taller de regalos construyendo y mejorando torres de neón mediante votos del chat.',
    keywords: ['torre', 'hielo', 'rayo', 'reparar']
  },
  {
    id: 'game-15',
    number: 15,
    title: 'Pesca en Hielo',
    subtitle: 'Lago Neón',
    icon: '🎣',
    category: 'Festivo',
    accent: 'cyan',
    implemented: false,
    chatMode: 'Timing de caña dirigido por el chat',
    chatHint: 'Escribe lanzar, cebo, tirar o subir cuando pique un tesoro navideño bajo el hielo.',
    description: 'Pesca premios míticos, botas viejas y cofres congelados bajo el lago helado de Vice City.',
    keywords: ['lanzar', 'cebo', 'tirar', 'subir']
  },
  {
    id: 'game-16',
    number: 16,
    title: 'Elfos vs Grinch',
    subtitle: 'Tira y Afloja',
    icon: '⚔️',
    category: 'Acción Chat',
    accent: 'gold',
    implemented: false,
    chatMode: 'Batalla de frecuencia de palabras en vivo',
    chatHint: 'Apoya tu bando escribiendo elfo / santa contra grinch / carbon.',
    description: 'Guerra de cuerda en directo: cada palabra del chat suma fuerza física a uno de los dos bandos.',
    keywords: ['elfo', 'santa', 'grinch', 'carbon']
  },
  {
    id: 'game-17',
    number: 17,
    title: 'Ritmo Campanas',
    subtitle: 'Synthwave',
    icon: '🔔',
    category: 'Musical',
    accent: 'pink',
    implemented: false,
    chatMode: 'Carriles de colores al compás musical',
    chatHint: 'Golpea las notas de neón escribiendo rosa, cian, oro o verde al ritmo.',
    description: 'Carriles musicales estilo arcade donde el chat acierta notas luminosas para mantener el combo.',
    keywords: ['rosa', 'cian', 'oro', 'verde']
  },
  {
    id: 'game-18',
    number: 18,
    title: 'Laberinto Neón',
    subtitle: 'Escape',
    icon: '🧭',
    category: 'Estrategia',
    accent: 'cyan',
    implemented: false,
    chatMode: 'Navegación colectiva por puntos cardinales',
    chatHint: 'Guía al duende hacia la salida escribiendo norte, sur, este u oeste.',
    description: 'El chat decide en vivo el rumbo dentro de un laberinto navideño lleno de portales y atajos.',
    keywords: ['norte', 'sur', 'este', 'oeste']
  },
  {
    id: 'game-19',
    number: 19,
    title: 'Subasta de Regalos',
    subtitle: 'VIP Leonida',
    icon: '💎',
    category: 'Palabras & Chat',
    accent: 'gold',
    implemented: false,
    chatMode: 'Pujas y hype por palabras en directo',
    chatHint: 'Escribe pujar, subir, oro o pasar para ganar cajas misteriosas navideñas.',
    description: 'Puja con fichas virtuales por cajas sorpresa: pueden contener trofeos míticos o puro carbón.',
    keywords: ['pujar', 'subir', 'oro', 'pasar']
  },
  {
    id: 'game-20',
    number: 20,
    title: 'Lluvia de Carbón',
    subtitle: 'Typing Shooter',
    icon: '☄️',
    category: 'Acción Chat',
    accent: 'pink',
    implemented: false,
    chatMode: 'Destruye meteoritos escribiendo su palabra',
    chatHint: 'Escribe exactamente la palabra navideña que lleva cada meteorito antes de que impacte.',
    description: 'Shooter espacial en Canvas: cada meteorito de carbón cae con una palabra que el chat debe escribir para destruirlo.',
    keywords: ['estrella', 'reno', 'trineo', 'chimenea', 'nieve']
  },
  {
    id: 'game-21',
    number: 21,
    title: 'Patinaje Vicefest',
    subtitle: 'Combos',
    icon: '⛸️',
    category: 'Arcade Canvas',
    accent: 'cyan',
    implemented: false,
    chatMode: 'Encadena acrobacias con palabras clave',
    chatHint: 'Pide trucos escribiendo giro, salto, doble o pose para subir la nota del jurado.',
    description: 'Coreografía sobre hielo de neón con estelas brillantes y puntuación de estilo en tiempo real.',
    keywords: ['giro', 'salto', 'doble', 'pose']
  },
  {
    id: 'game-22',
    number: 22,
    title: 'Fábrica Express',
    subtitle: 'Cinta Turbo',
    icon: '📦',
    category: 'Estrategia',
    accent: 'gold',
    implemented: false,
    chatMode: 'Clasifica paquetes por color de papel',
    chatHint: 'Envía cada caja a su cinta escribiendo rojo, verde, azul o dorado.',
    description: 'Cinta transportadora frenética en el taller de Santa donde el chat clasifica regalos sin fallos.',
    keywords: ['rojo', 'verde', 'azul', 'dorado']
  },
  {
    id: 'game-23',
    number: 23,
    title: 'Reno Perdido',
    subtitle: 'Radar Polar',
    icon: '🦌',
    category: 'Supervivencia',
    accent: 'cyan',
    implemented: false,
    chatMode: 'Explora la cuadrícula nevada por voz del chat',
    chatHint: 'Mueve el trineo radar con arriba, abajo, izquierda, derecha o radar.',
    description: 'Encuentra a Rodolfo oculto entre la niebla ártica siguiendo señales calientes/frías del radar.',
    keywords: ['arriba', 'abajo', 'izquierda', 'derecha', 'radar']
  },
  {
    id: 'game-24',
    number: 24,
    title: 'Fuegos Nochebuena',
    subtitle: 'Pirotecnia',
    icon: '🎆',
    category: 'Festivo',
    accent: 'pink',
    implemented: false,
    chatMode: 'Lanza espectáculos con palabras festivas',
    chatHint: 'Escribe cohete, estrella, corazon, oro o boom para iluminar el cielo de Leonida.',
    description: 'Show pirotécnico interactivo en Canvas donde cada palabra del chat dispara fuegos artificiales sincronizados.',
    keywords: ['cohete', 'estrella', 'corazon', 'oro', 'boom']
  },
  {
    id: 'game-25',
    number: 25,
    title: 'Mega Grinch Boss',
    subtitle: 'Gran Final',
    icon: '👾',
    category: 'Acción Chat',
    accent: 'gold',
    implemented: false,
    chatMode: 'Raid cooperativa del chat contra el jefe final',
    chatHint: 'Coordina la raid escribiendo atacar, curar, escudo o ultimate para derrotar al Mega Grinch.',
    description: 'Batalla final épica de 3 fases en Canvas donde todo el chat de #imarixu une palabras para salvar la Navidad.',
    keywords: ['atacar', 'curar', 'escudo', 'ultimate']
  }
];

class MinigameRegistry {
  constructor(catalog) {
    this.catalog = catalog.map((item) => ({ ...item }));
    this.classes = new Map();
  }

  /**
   * Registers an implemented BaseMinigame subclass for a catalog ID (e.g. 'game-06').
   */
  register(gameId, GameClass, overrides = {}) {
    this.classes.set(gameId, GameClass);
    const entry = this.getById(gameId);
    if (entry) {
      entry.implemented = true;
      Object.assign(entry, overrides);
    }
    return entry;
  }

  getAll() {
    return this.catalog;
  }

  getById(gameId) {
    return this.catalog.find((g) => g.id === gameId) || null;
  }

  getByNumber(num) {
    return this.catalog.find((g) => g.number === Number(num)) || null;
  }

  getGameClass(gameId) {
    return this.classes.get(gameId) || null;
  }

  getCategories() {
    const cats = new Set(['Todos']);
    this.catalog.forEach((g) => cats.add(g.category));
    return Array.from(cats);
  }

  getImplementedCount() {
    return this.catalog.filter((g) => g.implemented).length;
  }
}

const gameRegistry = new MinigameRegistry(GAME_CATALOG);


// ==========================================
// MODULE: js/modules/roulette.js
// ==========================================
/**
 * Ari-Navidad Christmas Roulette Module
 * Exact mathematical drop rates calculation, 24-slice canvas wheel with alternating prizes,
 * blinking fairy light bezel, pointer tick physics, demo mode, and victory celebration.
 */




class ChristmasRoulette {
  constructor(state, onPrizeWonCallback) {
    this.state = state;
    this.onPrizeWonCallback = onPrizeWonCallback;

    // DOM Elements
    this.canvas = document.getElementById('wheel-canvas');
    this.ctx = this.canvas ? this.canvas.getContext('2d') : null;
    this.bezel = document.getElementById('wheel-bezel');
    this.lightsRing = document.getElementById('wheel-lights-ring');
    this.pointerEl = document.querySelector('.wheel-pointer-triangle');
    this.spinBtn = document.getElementById('btn-spin-wheel');
    this.demoBtn = document.getElementById('btn-demo-spin');
    this.feedbackEl = document.getElementById('spin-status-feedback');
    this.oddsContainer = document.getElementById('odds-list-container');
    this.headerSpinCount = document.getElementById('header-spin-count');

    // EXACT PROBABILITY TABLE (DROP RATES) - Sum = 100%
    this.prizes = [
      { id: 'vip', name: 'VIP del canal', rate: 1.0, icon: '👑', rarity: 'MÍTICO', color: '#ffd700', textColor: '#1a1000' },
      { id: 'sub', name: 'Te regalo sub del canal', rate: 1.0, icon: '🎁', rarity: 'MÍTICO', color: '#ff007f', textColor: '#ffffff' },
      { id: 'skin', name: 'Skin tienda Fortnite', rate: 3.0, icon: '👕', rarity: 'LEGENDARIO', color: '#00f0ff', textColor: '#041726' },
      { id: 'pico', name: 'Pico de la tienda', rate: 10.0, icon: '⛏️', rarity: 'ÉPICO', color: '#aa22ff', textColor: '#ffffff' },
      { id: 'mochila', name: 'Mochila de la tienda', rate: 10.0, icon: '🎒', rarity: 'ÉPICO', color: '#ff6600', textColor: '#ffffff' },
      { id: 'baile', name: 'Baile de la tienda', rate: 10.0, icon: '💃', rarity: 'ÉPICO', color: '#00e676', textColor: '#032612' },
      { id: 'ticket2', name: '+2 Tickets Dorados', rate: 30.0, icon: '🎟️', rarity: 'COMÚN', color: '#ffaa00', textColor: '#ffffff' },
      { id: 'ticket1', name: '+1 Ticket Dorado', rate: 35.0, icon: '🎫', rarity: 'COMÚN', color: '#ff2e93', textColor: '#ffffff' }
    ];

    // 24 Wheel Slices Mapping: Distributed so identical items are never adjacent
    this.slices = [
      this.prizes.find(p => p.id === 'vip'),     // 0: VIP 👑 (1%)
      this.prizes.find(p => p.id === 'ticket1'), // 1: +1 Ticket 🎫 (35%)
      this.prizes.find(p => p.id === 'pico'),    // 2: Pico ⛏️
      this.prizes.find(p => p.id === 'ticket2'), // 3: +2 Tickets 🎟️ (30%)
      this.prizes.find(p => p.id === 'mochila'), // 4: Mochila 🎒
      this.prizes.find(p => p.id === 'ticket1'), // 5: +1 Ticket 🎫
      this.prizes.find(p => p.id === 'skin'),    // 6: Skin Fortnite 👕 (3%)
      this.prizes.find(p => p.id === 'ticket2'), // 7: +2 Tickets 🎟️
      this.prizes.find(p => p.id === 'baile'),   // 8: Baile 💃
      this.prizes.find(p => p.id === 'ticket1'), // 9: +1 Ticket 🎫
      this.prizes.find(p => p.id === 'sub'),     // 10: Sub Regalo 🎁 (1%)
      this.prizes.find(p => p.id === 'ticket2'), // 11: +2 Tickets 🎟️
      this.prizes.find(p => p.id === 'pico'),    // 12: Pico ⛏️
      this.prizes.find(p => p.id === 'ticket1'), // 13: +1 Ticket 🎫
      this.prizes.find(p => p.id === 'mochila'), // 14: Mochila 🎒
      this.prizes.find(p => p.id === 'ticket2'), // 15: +2 Tickets 🎟️
      this.prizes.find(p => p.id === 'skin'),    // 16: Skin Fortnite 👕
      this.prizes.find(p => p.id === 'ticket1'), // 17: +1 Ticket 🎫
      this.prizes.find(p => p.id === 'baile'),   // 18: Baile 💃
      this.prizes.find(p => p.id === 'ticket2'), // 19: +2 Tickets 🎟️
      this.prizes.find(p => p.id === 'pico'),    // 20: Pico ⛏️
      this.prizes.find(p => p.id === 'ticket1'), // 21: +1 Ticket 🎫
      this.prizes.find(p => p.id === 'mochila'), // 22: Mochila 🎒
      this.prizes.find(p => p.id === 'baile')    // 23: Baile 💃
    ];

    this.numSlices = this.slices.length; // 24
    this.sliceAngle = (Math.PI * 2) / this.numSlices;

    // Wheel animation state
    this.currentRotation = 0; // In radians
    this.isSpinning = false;
    this.lastTickSlice = -1;

    this.init();
  }

  init() {
    this.setupBezelLights();
    this.populateOddsPanel();
    this.drawWheel(0);
    this.updateControlsState();

    if (this.spinBtn) {
      this.spinBtn.onclick = (e) => {
        e.preventDefault();
        this.handleSpinClick(false);
      };
    }

    if (this.demoBtn) {
      this.demoBtn.onclick = (e) => {
        e.preventDefault();
        this.handleSpinClick(true);
      };
    }
  }

  /**
   * Generates circular ring of 18 fairy LED lights around the bezel
   */
  setupBezelLights() {
    if (!this.lightsRing) return;
    this.lightsRing.innerHTML = '';
    const lightCount = 18;
    const radius = 185;
    const centerX = 200;
    const centerY = 200;
    const bulbClasses = ['bulb-red', 'bulb-gold', 'bulb-green', 'bulb-cyan', 'bulb-pink'];

    for (let i = 0; i < lightCount; i++) {
      const angle = (i / lightCount) * Math.PI * 2;
      const x = centerX + Math.cos(angle) * radius;
      const y = centerY + Math.sin(angle) * radius;

      const dot = document.createElement('div');
      dot.className = `wheel-light-dot ${bulbClasses[i % bulbClasses.length]}`;
      dot.style.left = `${x}px`;
      dot.style.top = `${y}px`;
      this.lightsRing.appendChild(dot);
    }
  }

  /**
   * Populates the Right-side Drop Rates & Odds Legend Panel
   */
  populateOddsPanel() {
    if (!this.oddsContainer) return;
    this.oddsContainer.innerHTML = '';

    const rarityClassMap = {
      'MÍTICO': 'rarity-mythic',
      'LEGENDARIO': 'rarity-legendary',
      'ÉPICO': 'rarity-epic',
      'COMÚN': 'rarity-common'
    };

    const badgeClassMap = {
      'MÍTICO': 'rate-badge-mythic',
      'LEGENDARIO': 'rate-badge-legendary',
      'ÉPICO': 'rate-badge-epic',
      'COMÚN': 'rate-badge-common'
    };

    this.prizes.forEach(prize => {
      const row = document.createElement('div');
      row.className = 'odd-item-row';

      let rarityClass = rarityClassMap[prize.rarity] || 'rarity-common';
      let badgeClass = badgeClassMap[prize.rarity] || 'rate-badge-common';

      if (prize.id === 'ticket2') {
        rarityClass = 'rarity-ticket-gold';
        badgeClass = 'rate-badge-ticket-gold';
      }

      row.innerHTML = `
        <div class="odd-left">
          <div class="odd-icon" style="border-left: 3px solid ${prize.color};">
            ${prize.icon}
          </div>
          <div class="odd-info">
            <span class="odd-name">${prize.name}</span>
            <span class="odd-rarity-pill ${rarityClass}">★ ${prize.rarity}</span>
          </div>
        </div>
        <div class="odd-right">
          <span class="odd-rate-badge ${badgeClass}">${prize.rate}%</span>
        </div>
      `;
      this.oddsContainer.appendChild(row);
    });
  }

  /**
   * Updates Spin button and feedback note based on state
   */
  updateControlsState() {
    if (this.headerSpinCount) {
      this.headerSpinCount.textContent = this.state.spinsAvailable;
    }

    if (!this.spinBtn || !this.feedbackEl) return;

    if (this.isSpinning) {
      this.spinBtn.disabled = true;
      if (this.demoBtn) this.demoBtn.disabled = true;
      this.feedbackEl.textContent = '🎰 ¡GIRANDO RULETA NAVIDEÑA...! ¡MUCHA SUERTE!';
      this.feedbackEl.style.color = 'var(--fn-yellow)';
      return;
    }

    if (this.demoBtn) this.demoBtn.disabled = false;

    if (this.state.spinsAvailable > 0) {
      this.spinBtn.disabled = false;
      this.feedbackEl.textContent = `⭐ ¡TIENES ${this.state.spinsAvailable} TIRADA OFICIAL LISTA! ¡HAZ CLICK PARA GIRAR!`;
      this.feedbackEl.style.color = 'var(--xmas-green)';
    } else if (this.state.hasWonMinigame) {
      this.spinBtn.disabled = true;
      this.feedbackEl.textContent = '✅ Ya has reclamado tu tirada oficial. ¡Juega otra ronda en el Minijuego 1 o prueba el modo Demo!';
      this.feedbackEl.style.color = 'var(--gta-cyan)';
    } else {
      this.spinBtn.disabled = true;
      this.feedbackEl.textContent = '🔒 Tirada oficial bloqueada: Gana el Minijuego 1 (o pulsa abajo para probar en Modo Demo)';
      this.feedbackEl.style.color = '#ff99aa';
    }
  }

  /**
   * Renders the 24-slice wheel onto the canvas
   */
  drawWheel(rotation = 0) {
    if (!this.canvas) {
      this.canvas = document.getElementById('wheel-canvas');
      if (this.canvas) this.ctx = this.canvas.getContext('2d');
    }
    if (!this.ctx) return;

    const width = this.canvas.width;
    const height = this.canvas.height;
    const centerX = width / 2;
    const centerY = height / 2;
    const radius = width / 2;

    this.ctx.clearRect(0, 0, width, height);
    this.ctx.save();
    this.ctx.translate(centerX, centerY);
    this.ctx.rotate(rotation);

    for (let i = 0; i < this.numSlices; i++) {
      const startAngle = i * this.sliceAngle;
      const endAngle = startAngle + this.sliceAngle;
      const prize = this.slices[i];

      // Draw Slice Sector
      this.ctx.beginPath();
      this.ctx.moveTo(0, 0);
      this.ctx.arc(0, 0, radius, startAngle, endAngle);
      this.ctx.closePath();

      // Alternate dark tone overlay on even slices for extra contrast
      this.ctx.fillStyle = prize.color;
      this.ctx.fill();

      if (i % 2 === 0) {
        this.ctx.fillStyle = 'rgba(0, 0, 0, 0.12)';
        this.ctx.fill();
      }

      // Slice Borders
      this.ctx.strokeStyle = '#05020c';
      this.ctx.lineWidth = 2.5;
      this.ctx.stroke();

      // Draw Outer Rim Pegs / Bulbs
      const pegAngle = startAngle;
      const pegX = Math.cos(pegAngle) * (radius - 8);
      const pegY = Math.sin(pegAngle) * (radius - 8);
      this.ctx.beginPath();
      this.ctx.arc(pegX, pegY, 3.5, 0, Math.PI * 2);
      this.ctx.fillStyle = '#ffd700';
      this.ctx.fill();
      this.ctx.strokeStyle = '#000';
      this.ctx.lineWidth = 1;
      this.ctx.stroke();

      // Text and Icon along slice radius
      this.ctx.save();
      this.ctx.rotate(startAngle + this.sliceAngle / 2);
      this.ctx.textAlign = 'right';
      this.ctx.textBaseline = 'middle';

      // Icon
      this.ctx.font = '20px sans-serif';
      this.ctx.fillText(prize.icon, radius - 16, 0);

      // Label (abbreviated if long)
      this.ctx.font = 'bold 11px "Montserrat", sans-serif';
      this.ctx.fillStyle = prize.textColor;
      this.ctx.shadowColor = 'rgba(0,0,0,0.7)';
      this.ctx.shadowBlur = 3;

      let label = prize.name;
      if (label.length > 15) {
        label = label.substring(0, 14) + '..';
      }
      this.ctx.fillText(label, radius - 44, 0);

      this.ctx.restore();
    }

    this.ctx.restore();
  }

  /**
   * EXACT MATHEMATICAL DROP RATE LOGIC
   * Returns a prize chosen strictly according to the defined percentages:
   * 1% VIP, 1% Sub, 3% Skin, 10% Pico, 10% Mochila, 10% Baile, 35% Ticket+1, 30% Ticket+2
   */
  pickWeightedPrize() {
    const roll = Math.random() * 100; // [0, 100)
    let cumulative = 0;

    for (const prize of this.prizes) {
      cumulative += prize.rate;
      if (roll < cumulative) {
        return prize;
      }
    }
    return this.prizes[this.prizes.length - 1];
  }

  /**
   * Spin Handler: Enforces 1 spin per victory and triggers deceleration
   * @param {boolean} isDemo - Whether this is a test spin
   */
  handleSpinClick(isDemo = false) {
    if (this.isSpinning) return;

    if (!isDemo && this.state.spinsAvailable <= 0) {
      audio.playLockShake();
      alert('¡Para la tirada oficial necesitas superar el Minijuego 1! Puedes usar el botón "Modo Prueba" para probar el giro ahora mismo.');
      return;
    }

    if (!isDemo) {
      // Deduct spin token
      this.state.spinsAvailable = Math.max(0, this.state.spinsAvailable - 1);
    }

    this.updateControlsState();

    // 1. Math selection: choose winning prize with EXACT drop rates
    const wonPrize = this.pickWeightedPrize();

    // 2. Find all slices on the wheel that match this won prize
    const matchingSliceIndices = [];
    this.slices.forEach((slice, idx) => {
      if (slice.id === wonPrize.id) {
        matchingSliceIndices.push(idx);
      }
    });

    // Randomly pick one of the matching slices on the wheel to land on
    const targetSliceIndex = matchingSliceIndices[
      Math.floor(Math.random() * matchingSliceIndices.length)
    ];

    // 3. Calculate target stopping rotation:
    // Top pointer is at -90° (or 270° = 1.5 * PI).
    const sliceCenterAngle = (targetSliceIndex + 0.5) * this.sliceAngle;
    const pointerAngle = 1.5 * Math.PI;

    // Small random jitter within ±30% of half-slice width
    const jitter = (Math.random() - 0.5) * (this.sliceAngle * 0.6);

    let targetAngleMod = (pointerAngle - sliceCenterAngle + jitter) % (Math.PI * 2);
    if (targetAngleMod < 0) targetAngleMod += Math.PI * 2;

    // Number of full revolutions (6 to 8 full spins for excitement)
    const fullRevolutions = 6 + Math.floor(Math.random() * 2);
    const startAngle = this.currentRotation;
    const currentAngleMod = startAngle % (Math.PI * 2);

    let deltaAngle = targetAngleMod - currentAngleMod;
    if (deltaAngle <= 0) deltaAngle += Math.PI * 2;

    const totalRotationDelta = fullRevolutions * Math.PI * 2 + deltaAngle;
    const targetTotalAngle = startAngle + totalRotationDelta;

    // 4. Animate with cubic deceleration physics
    this.spinToAngle(startAngle, targetTotalAngle, 5200, () => {
      this.onSpinComplete(wonPrize, isDemo);
    });
  }

  spinToAngle(startAngle, targetAngle, durationMs, onFinished) {
    this.isSpinning = true;
    this.updateControlsState();
    const startTime = performance.now();

    const animateFrame = (currentTime) => {
      const elapsed = currentTime - startTime;
      const progress = Math.min(1, elapsed / durationMs);

      // Quartic ease-out for realistic friction deceleration
      const ease = 1 - Math.pow(1 - progress, 4);
      const angle = startAngle + (targetAngle - startAngle) * ease;
      this.currentRotation = angle;
      this.drawWheel(angle);

      // Check slice tick for sound & pointer wobble
      const pointerAngle = 1.5 * Math.PI;
      const currentWheelSlice = Math.floor(
        ((pointerAngle - angle) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) / this.sliceAngle
      );

      if (currentWheelSlice !== this.lastTickSlice) {
        this.lastTickSlice = currentWheelSlice;
        audio.playWheelTick();
        if (this.pointerEl) {
          this.pointerEl.classList.remove('flapper-tick-active');
          void this.pointerEl.offsetWidth; // Trigger reflow
          this.pointerEl.classList.add('flapper-tick-active');
        }
      }

      if (progress < 1) {
        requestAnimationFrame(animateFrame);
      } else {
        this.isSpinning = false;
        this.updateControlsState();
        if (onFinished) onFinished();
      }
    };

    requestAnimationFrame(animateFrame);
  }

  onSpinComplete(wonPrize, isDemo) {
    audio.playWinFanfare();
    confetti.blast(180);

    // Save prize in state
    this.state.prizesWon.push({
      prize: wonPrize,
      isDemo: isDemo,
      date: new Date().toLocaleTimeString()
    });

    if (this.onPrizeWonCallback) {
      this.onPrizeWonCallback(wonPrize, isDemo);
    }
  }
}


// ==========================================
// MODULE: js/modules/minigame1.js
// ==========================================
/**
 * Ari-Navidad Minigame 1: Adivina la Canción Navideña
 * Neon progress timer bar, 4 Fortnite comic response buttons, synth audio playback,
 * score validation, and unlocking the unique spin for the Christmas Roulette!
 */





class MinigameSongGuesser {
  constructor(state, onVictoryCallback) {
    this.state = state;
    this.onVictoryCallback = onVictoryCallback;

    // DOM Elements
    this.roundDisplay = document.getElementById('quiz-round-display');
    this.scoreDisplay = document.getElementById('quiz-score-display');
    this.timerDisplay = document.getElementById('quiz-timer-display');
    this.timerFill = document.getElementById('quiz-timer-fill');
    this.timerBarText = document.getElementById('timer-bar-text');
    this.vinylDisc = document.getElementById('quiz-vinyl');
    this.answersContainer = document.getElementById('quiz-answers-container');
    this.btnReplay = document.getElementById('btn-replay-song');
    this.btnStartRound = document.getElementById('btn-start-round-m1');
    this.playerStatusText = document.getElementById('player-status-text');
    this.playerDeck = document.getElementById('quiz-player-deck');

    // Quiz Questions Database - 20 Rondas Festivas
    this.questions = [
      {
        melodyId: 'jingle_bells',
        title: 'Ronda 1: Villancico Universal',
        options: [
          'Jingle Bells',
          'Campana sobre Campana',
          'Noche de Paz',
          'El Tamborilero'
        ],
        correctIndex: 0
      },
      {
        melodyId: 'all_i_want',
        title: 'Ronda 2: Himno Pop de Navidad',
        options: [
          'Santa Tell Me',
          'All I Want for Christmas Is You',
          'Let It Snow! Let It Snow!',
          'Blanca Navidad'
        ],
        correctIndex: 1
      },
      {
        melodyId: 'feliz_navidad',
        title: 'Ronda 3: Clásico Latino Bilingüe',
        options: [
          'Mi Burrito Sabanero',
          'Los Peces en el Río',
          'Feliz Navidad (José Feliciano)',
          'Rodolfo el Reno'
        ],
        correctIndex: 2
      },
      {
        melodyId: 'campana',
        title: 'Ronda 4: Tradición Española',
        options: [
          'Campana sobre Campana',
          'La Marimorena',
          'Ay del Chiquirritín',
          'El Tamborilero'
        ],
        correctIndex: 0
      },
      {
        melodyId: 'noche_de_paz',
        title: 'Ronda 5: La Balada Más Serena',
        options: [
          'Blanca Navidad',
          'Noche de Paz (Silent Night)',
          'Santa Claus Llegó a la Ciudad',
          'Hacia Belén va una Burra'
        ],
        correctIndex: 1
      },
      {
        melodyId: 'peces_rio',
        title: 'Ronda 6: Río de Ilusión',
        options: [
          'El Tamborilero',
          'Los Peces en el Río',
          'Mi Burrito Sabanero',
          'Jingle Bell Rock'
        ],
        correctIndex: 1
      },
      {
        melodyId: 'merry_christmas',
        title: 'Ronda 7: Saludo Festivo',
        options: [
          'Deck the Halls',
          'Rudolph the Red-Nosed Reindeer',
          'We Wish You a Merry Christmas',
          'Last Christmas'
        ],
        correctIndex: 2
      },
      {
        melodyId: 'burrito',
        title: 'Ronda 8: Camino de Belén',
        options: [
          'Mi Burrito Sabanero',
          'Campana sobre Campana',
          'La Marimorena',
          'Feliz Navidad'
        ],
        correctIndex: 0
      },
      {
        melodyId: 'rudolph',
        title: 'Ronda 9: La Nariz Brillante',
        options: [
          'Frosty the Snowman',
          'Rodolfo el Reno (Rudolph)',
          'Santa Claus Llegó a la Ciudad',
          'Jingle Bells'
        ],
        correctIndex: 1
      },
      {
        melodyId: 'tamborilero',
        title: 'Ronda 10: Rom Pom Pom Pom',
        options: [
          'Los Peces en el Río',
          'Noche de Paz',
          'El Tamborilero',
          'Ay del Chiquirritín'
        ],
        correctIndex: 2
      },
      {
        melodyId: 'blanca_navidad',
        title: 'Ronda 11: Paisaje Nevado',
        options: [
          'Blanca Navidad (White Christmas)',
          'Let It Snow!',
          'Winter Wonderland',
          'Last Christmas'
        ],
        correctIndex: 0
      },
      {
        melodyId: 'last_christmas',
        title: 'Ronda 12: Desamor en Nochebuena',
        options: [
          'All I Want for Christmas Is You',
          'Santa Tell Me',
          'Last Christmas (Wham!)',
          'Rockin\' Around the Christmas Tree'
        ],
        correctIndex: 2
      },
      {
        melodyId: 'santa_claus',
        title: 'Ronda 13: El Trineo se Acerca',
        options: [
          'Jingle Bell Rock',
          'Santa Claus Llegó a la Ciudad',
          'Frosty the Snowman',
          'Deck the Halls'
        ],
        correctIndex: 1
      },
      {
        melodyId: 'let_it_snow',
        title: 'Ronda 14: Tormenta en Leonida',
        options: [
          'Let It Snow! Let It Snow!',
          'White Christmas',
          'Winter Wonderland',
          'Sleigh Ride'
        ],
        correctIndex: 0
      },
      {
        melodyId: 'frosty',
        title: 'Ronda 15: Muñeco de Nieve',
        options: [
          'Rodolfo el Reno',
          'Frosty the Snowman',
          'El Grinch',
          'Jack Frost'
        ],
        correctIndex: 1
      },
      {
        melodyId: 'burra_belen',
        title: 'Ronda 16: Rin Rin Remendaba',
        options: [
          'Mi Burrito Sabanero',
          'Campana sobre Campana',
          'Hacia Belén va una Burra',
          'Los Peces en el Río'
        ],
        correctIndex: 2
      },
      {
        melodyId: 'chiquirritin',
        title: 'Ronda 17: Metidito entre Pajas',
        options: [
          'Ay del Chiquirritín',
          'La Marimorena',
          'El Tamborilero',
          'Noche de Paz'
        ],
        correctIndex: 0
      },
      {
        melodyId: 'marimorena',
        title: 'Ronda 18: Noche de Fiesta',
        options: [
          'Los Peces en el Río',
          'Campana sobre Campana',
          'La Marimorena (Ande, Ande)',
          'Hacia Belén va una Burra'
        ],
        correctIndex: 2
      },
      {
        melodyId: 'rockin_tree',
        title: 'Ronda 19: Bailando alrededor del Árbol',
        options: [
          'Jingle Bell Rock',
          'Rockin\' Around the Christmas Tree',
          'Run Rudolph Run',
          'Last Christmas'
        ],
        correctIndex: 1
      },
      {
        melodyId: 'jingle_bell_rock',
        title: 'Ronda 20: Gran Final Rockero',
        options: [
          'Jingle Bells',
          'Rockin\' Around the Christmas Tree',
          'Jingle Bell Rock',
          'Santa Claus Llegó a la Ciudad'
        ],
        correctIndex: 2
      }
    ];

    this.currentQuestionIdx = 0;
    this.score = 0;
    this.timeLeft = 15;
    this.timerInterval = null;
    this.isAnsweringLocked = true;
    this.isRoundRunning = false;
    this.quizFinished = false;

    this.init();
  }

  init() {
    if (this.btnStartRound) {
      this.btnStartRound.addEventListener('click', () => {
        audio.playClick();
        this.onStartRoundBtnClicked();
      });
    }

    if (this.btnReplay) {
      this.btnReplay.addEventListener('click', () => {
        audio.playClick();
        this.playCurrentMelody();
      });
    }

    // Bind Answer Buttons
    const buttons = this.answersContainer.querySelectorAll('.answer-btn');
    buttons.forEach(btn => {
      btn.addEventListener('click', (e) => {
        if (this.isAnsweringLocked || !this.isRoundRunning) return;
        const selectedIndex = parseInt(btn.getAttribute('data-index'), 10);
        this.handleAnswer(selectedIndex, btn);
      });
    });

    // Connect to global Twitch Chat Bridge
    twitchChat.initDOM();
    twitchChat.onValidAnswer((displayName, text, userColor) => {
      if (this.isRoundRunning && !this.isAnsweringLocked) {
        const q = this.questions[this.currentQuestionIdx];
        const allBtns = this.answersContainer.querySelectorAll('.answer-btn');
        if (allBtns && allBtns[q.correctIndex]) {
          this.handleAnswer(q.correctIndex, allBtns[q.correctIndex]);
        }
      }
    });
  }

  startQuiz() {
    this.currentQuestionIdx = 0;
    this.score = 0;
    this.quizFinished = false;
    this.isAnsweringLocked = true;
    this.isRoundRunning = false;
    this.stopTimer();
    audio.stopMelody();
    this.updateHUD();
    this.setupQuestion(0);
  }

  updateHUD() {
    if (this.roundDisplay) {
      this.roundDisplay.textContent = `${this.currentQuestionIdx + 1} / ${this.questions.length}`;
    }
    if (this.scoreDisplay) {
      this.scoreDisplay.textContent = `${this.score} / ${this.questions.length} (Meta: 10)`;
    }
  }

  setupQuestion(index) {
    this.currentQuestionIdx = index;
    this.isRoundRunning = false;
    this.isAnsweringLocked = true;
    this.stopTimer();
    audio.stopMelody();
    this.updateHUD();

    const q = this.questions[index];

    // Reset Answer Buttons in waiting state
    const buttons = this.answersContainer.querySelectorAll('.answer-btn');
    buttons.forEach((btn, i) => {
      btn.classList.remove('btn-correct', 'btn-wrong');
      btn.disabled = true; // Disabled until round starts
      const textSpan = btn.querySelector('.btn-answer-text');
      if (textSpan) textSpan.textContent = q.options[i];
    });

    // Reset Timer Display to 15s (stopped)
    this.timeLeft = 15;
    if (this.timerDisplay) this.timerDisplay.textContent = '15s';
    if (this.timerFill) {
      this.timerFill.style.width = '100%';
      this.timerFill.classList.remove('urgent');
    }
    if (this.timerBarText) this.timerBarText.textContent = '100%';

    // Vinyl and Deck stopped
    if (this.vinylDisc) this.vinylDisc.classList.remove('playing');
    if (this.playerDeck) this.playerDeck.classList.remove('playing');

    // Show Start Round Button & Hide Replay Button
    if (this.btnStartRound) {
      this.btnStartRound.style.display = 'inline-flex';
      this.btnStartRound.innerHTML = `<span>▶</span> ¡EMPEZAR RONDA ${index + 1} / ${this.questions.length}!`;
    }
    if (this.btnReplay) {
      this.btnReplay.style.display = 'none';
    }

    if (this.playerStatusText) {
      this.playerStatusText.textContent = `👉 Pulsa "▶ ¡EMPEZAR RONDA ${index + 1}!" para escuchar la melodía navideña.`;
    }
  }

  onStartRoundBtnClicked() {
    if (this.quizFinished) {
      this.startQuiz();
      return;
    }

    if (!this.isRoundRunning) {
      this.startCurrentRound();
    }
  }

  startCurrentRound() {
    this.isRoundRunning = true;
    this.isAnsweringLocked = false;

    // Enable answer buttons
    const buttons = this.answersContainer.querySelectorAll('.answer-btn');
    buttons.forEach(btn => {
      btn.disabled = false;
    });

    // Hide Start Button, Show Replay Button
    if (this.btnStartRound) {
      this.btnStartRound.style.display = 'none';
    }
    if (this.btnReplay) {
      this.btnReplay.style.display = 'inline-flex';
    }

    // Start 15s countdown
    this.startTimer(15);

    // Sync Twitch Chat WebSocket with valid answer options
    const q = this.questions[this.currentQuestionIdx];
    if (q) {
      const letter = ['a', 'b', 'c', 'd'][q.correctIndex];
      const num = String(q.correctIndex + 1);
      const correctName = q.options[q.correctIndex];
      twitchChat.startRound([letter, num, correctName]);
    }

    // Play synthesized melody
    this.playCurrentMelody();
  }

  playCurrentMelody() {
    const q = this.questions[this.currentQuestionIdx];
    if (!q) return;

    if (this.vinylDisc) this.vinylDisc.classList.add('playing');
    if (this.playerDeck) this.playerDeck.classList.add('playing');
    if (this.playerStatusText) this.playerStatusText.textContent = '🎶 Reproduciendo melodía navideña...';

    audio.playCarolMelody(q.melodyId, null, () => {
      if (this.vinylDisc) this.vinylDisc.classList.remove('playing');
      if (this.playerDeck) this.playerDeck.classList.remove('playing');
      if (this.playerStatusText && this.isRoundRunning) {
        this.playerStatusText.textContent = '¿Reconoces el villancico? ¡Selecciona tu respuesta!';
      }
    });
  }

  startTimer(seconds) {
    clearInterval(this.timerInterval);
    this.timeLeft = seconds;
    const totalTime = seconds;

    const updateTimerBar = () => {
      const percentage = Math.max(0, (this.timeLeft / totalTime) * 100);
      if (this.timerDisplay) this.timerDisplay.textContent = `${Math.ceil(this.timeLeft)}s`;
      if (this.timerFill) {
        this.timerFill.style.width = `${percentage}%`;
        if (percentage <= 30) {
          this.timerFill.classList.add('urgent');
        } else {
          this.timerFill.classList.remove('urgent');
        }
      }
      if (this.timerBarText) {
        this.timerBarText.textContent = `${Math.round(percentage)}%`;
      }
    };

    updateTimerBar();

    this.timerInterval = setInterval(() => {
      this.timeLeft -= 0.1;
      if (this.timeLeft <= 0) {
        this.timeLeft = 0;
        updateTimerBar();
        clearInterval(this.timerInterval);
        this.handleTimeout();
      } else {
        updateTimerBar();
      }
    }, 100);
  }

  stopTimer() {
    clearInterval(this.timerInterval);
    this.timerInterval = null;
    this.isRoundRunning = false;
    twitchChat.endRound();
    if (this.vinylDisc) this.vinylDisc.classList.remove('playing');
    if (this.playerDeck) this.playerDeck.classList.remove('playing');
  }

  handleAnswer(selectedIndex, clickedBtn) {
    this.isAnsweringLocked = true;
    this.isRoundRunning = false;
    this.stopTimer();
    twitchChat.endRound();
    audio.stopMelody();

    const q = this.questions[this.currentQuestionIdx];
    const isCorrect = selectedIndex === q.correctIndex;
    const buttons = this.answersContainer.querySelectorAll('.answer-btn');

    if (isCorrect) {
      this.score++;
      clickedBtn.classList.add('btn-correct');
      audio.playCorrect();
      if (this.playerStatusText) this.playerStatusText.textContent = '✨ ¡EXCELENTE! ¡ACERTASTE!';
    } else {
      clickedBtn.classList.add('btn-wrong');
      buttons[q.correctIndex].classList.add('btn-correct');
      audio.playWrong();
      if (this.playerStatusText) this.playerStatusText.textContent = `❌ ¡FALLASTE! Era: "${q.options[q.correctIndex]}"`;
    }

    this.updateHUD();
    this.showNextRoundControls();
  }

  handleTimeout() {
    this.isAnsweringLocked = true;
    this.isRoundRunning = false;
    twitchChat.endRound();
    audio.stopMelody();

    const q = this.questions[this.currentQuestionIdx];
    const buttons = this.answersContainer.querySelectorAll('.answer-btn');
    buttons[q.correctIndex].classList.add('btn-correct');
    audio.playWrong();
    if (this.playerStatusText) this.playerStatusText.textContent = `⏰ ¡TIEMPO AGOTADO! Era: "${q.options[q.correctIndex]}"`;

    this.updateHUD();
    this.showNextRoundControls();
  }

  showNextRoundControls() {
    // Lock buttons
    const buttons = this.answersContainer.querySelectorAll('.answer-btn');
    buttons.forEach(btn => btn.disabled = true);

    if (this.btnReplay) this.btnReplay.style.display = 'none';

    if (this.currentQuestionIdx + 1 < this.questions.length) {
      const nextIdx = this.currentQuestionIdx + 1;
      if (this.btnStartRound) {
        this.btnStartRound.style.display = 'inline-flex';
        this.btnStartRound.innerHTML = `<span>▶</span> ¡EMPEZAR RONDA ${nextIdx + 1} / ${this.questions.length}!`;
      }
      setTimeout(() => {
        if (this.playerStatusText && !this.isRoundRunning) {
          this.playerStatusText.textContent = `¡Ronda finalizada! Pulsa "▶ ¡EMPEZAR RONDA ${nextIdx + 1}!" cuando estés listo.`;
        }
      }, 1000);
      
      // Update click handler to prepare and start next question
      this.btnStartRound.onclick = () => {
        audio.playClick();
        this.setupQuestion(nextIdx);
        this.startCurrentRound();
      };
    } else {
      // 20 rounds done
      setTimeout(() => {
        this.finishQuiz();
      }, 1200);
    }
  }

  finishQuiz() {
    this.stopTimer();
    audio.stopMelody();
    this.quizFinished = true;

    const REQUIRED_CORRECT = 10;
    const hasWon = this.score >= REQUIRED_CORRECT;

    if (hasWon) {
      // Victory!
      this.state.hasWonMinigame = true;
      this.state.spinsAvailable = 1;
      
      confetti.blast(160);
      audio.playWinFanfare();

      if (this.playerStatusText) {
        this.playerStatusText.textContent = `🎉 ¡VICTORIA ROYALE! Has acertado ${this.score}/20 canciones. ¡1 tirada en la ruleta desbloqueada!`;
      }

      if (this.btnStartRound) {
        this.btnStartRound.style.display = 'inline-flex';
        this.btnStartRound.innerHTML = `<span>🎰</span> ¡IR A LA RULETA NAVIDEÑA!`;
        this.btnStartRound.onclick = () => {
          if (window.ariNavigate) window.ariNavigate('roulette');
        };
      }

      if (this.onVictoryCallback) {
        this.onVictoryCallback();
      }
    } else {
      // Defeat: allow retry without annoying popup alert
      if (this.playerStatusText) {
        this.playerStatusText.textContent = `⚠️ Fin de la partida: ${this.score}/20 aciertos. ¡Necesitas al menos ${REQUIRED_CORRECT} para ganar la tirada! Pulsa para reiniciar.`;
      }
      if (this.btnStartRound) {
        this.btnStartRound.style.display = 'inline-flex';
        this.btnStartRound.innerHTML = `<span>🔄</span> REINTENTAR MINIJUEGO (Ronda 1)`;
        this.btnStartRound.onclick = () => {
          audio.playClick();
          this.startQuiz();
        };
      }
    }
  }
}


// ==========================================
// MODULE: js/modules/minigame2.js
// ==========================================
/**
 * Ari-Navidad Minigame 2: Karaoke Navideño de Vice City
 * 20-round lyric completion game with Anti-Delay / Zero Latency scoring for Twitch chat,
 * 15s answer window + 3s transition, live Top 5 Leaderboard, random tie-breaker,
 * and Roulette spin unlocking!
 */





// 20-Round Christmas Carols Database (Public domain / festive classics)
const KARAOKE_SONGS = [
  {
    cancion: "Jingle Bells",
    letra: "Jingle bells, jingle bells, jingle all the ____",
    respuesta_correcta: "way"
  },
  {
    cancion: "Campana sobre Campana",
    letra: "Campana sobre campana, y sobre campana ____",
    respuesta_correcta: "una"
  },
  {
    cancion: "Feliz Navidad",
    letra: "Feliz Navidad, próspero año y ____",
    respuesta_correcta: "felicidad"
  },
  {
    cancion: "Noche de Paz",
    letra: "Noche de paz, noche de amor, todo duerme en ____",
    respuesta_correcta: "derredor"
  },
  {
    cancion: "Los Peces en el Río",
    letra: "Pero mira cómo beben los peces en el ____",
    respuesta_correcta: "río"
  },
  {
    cancion: "We Wish You a Merry Christmas",
    letra: "We wish you a merry Christmas and a happy new ____",
    respuesta_correcta: "year"
  },
  {
    cancion: "Mi Burrito Sabanero",
    letra: "Con mi burrito sabanero voy camino de ____",
    respuesta_correcta: "belén"
  },
  {
    cancion: "Rudolph the Red-Nosed Reindeer",
    letra: "Rudolph the red-nosed reindeer had a very shiny ____",
    respuesta_correcta: "nose"
  },
  {
    cancion: "El Tamborilero",
    letra: "El camino que lleva a Belén, baja hasta el valle que la nieve ____",
    respuesta_correcta: "cubrió"
  },
  {
    cancion: "Blanca Navidad",
    letra: "Oh, blanca Navidad, sueño y con la nieve alrededor, blanca es mi ____",
    respuesta_correcta: "ilusión"
  },
  {
    cancion: "Silent Night",
    letra: "Silent night, holy night, all is calm, all is ____",
    respuesta_correcta: "bright"
  },
  {
    cancion: "Santa Claus Is Coming to Town",
    letra: "You better watch out, you better not cry, you better not pout, I'm telling you ____",
    respuesta_correcta: "why"
  },
  {
    cancion: "Ay del Chiquirritín",
    letra: "Ay del chiquirritín, chiquirriquitín, metidito entre pajas, queridito del ____",
    respuesta_correcta: "alma"
  },
  {
    cancion: "All I Want for Christmas Is You",
    letra: "I don't want a lot for Christmas, there is just one thing I ____",
    respuesta_correcta: "need"
  },
  {
    cancion: "Deck the Halls",
    letra: "Deck the halls with boughs of holly, fa la la la la, la la la ____",
    respuesta_correcta: "la"
  },
  {
    cancion: "Hacia Belén va una Burra",
    letra: "Hacia Belén va una burra, rin, rin, yo me remendaba, yo me ____",
    respuesta_correcta: "remendé"
  },
  {
    cancion: "Let It Snow",
    letra: "Oh, the weather outside is frightful, but the fire is so ____",
    respuesta_correcta: "delightful"
  },
  {
    cancion: "Frosty the Snowman",
    letra: "Frosty the Snowman was a jolly happy soul, with a corncob pipe and a button ____",
    respuesta_correcta: "nose"
  },
  {
    cancion: "La Marimorena",
    letra: "Ande, ande, ande la Marimorena, ande, ande, ande que es la ____",
    respuesta_correcta: "Nochebuena"
  },
  {
    cancion: "Last Christmas",
    letra: "Last Christmas I gave you my heart, but the very next day you gave it ____",
    respuesta_correcta: "away"
  }
];

class MinigameKaraoke {
  constructor(state, onVictoryCallback) {
    this.state = state;
    this.onVictoryCallback = onVictoryCallback;

    // Game Progression
    this.songs = KARAOKE_SONGS;
    this.totalRounds = this.songs.length; // Exactly 20
    this.currentRoundIdx = 0;
    this.phase = 'idle'; // 'idle' | 'answering' | 'break' | 'finished'

    // Anti-Delay / Zero-latency State
    // Stores username -> total score
    this.scores = {};
    // Stores Set of usernames who answered correctly in the active 15s window
    this.roundWinners = new Set();

    // Timing
    this.roundTimer = null;
    this.timeLeft = 15;
    this.breakLeft = 3;
    this.totalWindow = 15;

    // Simulated Chat Users for testing / demo
    this.botNames = [
      'LeonidaPro', 'ViceCityElf', 'FortniteKing', 'NavidadGamer',
      'RudolphSpeed', 'TwitchChallenger', 'SantaSniper', 'GrinchHacker'
    ];
    this.simBotInterval = null;

    // Cache DOM Elements
    this.cacheDOM();
  }

  cacheDOM() {
    this.roundBadge = document.getElementById('karaoke-round-badge');
    this.phaseBadge = document.getElementById('karaoke-phase-badge');
    this.songTitleEl = document.getElementById('karaoke-song-title');
    this.lyricsTextEl = document.getElementById('karaoke-lyrics-text');
    this.statusBannerEl = document.getElementById('karaoke-status-banner');
    
    // Circular Timer
    this.circleProgress = document.getElementById('timer-svg-circle');
    this.timerText = document.getElementById('timer-svg-text');
    this.circleCircumference = 2 * Math.PI * 48; // r = 48 -> ~301.6

    // Leaderboard
    this.leaderboardList = document.getElementById('karaoke-leaderboard-list');
    this.totalPlayersPill = document.getElementById('karaoke-total-players');

    // Chat Feed & Input
    this.chatFeed = document.getElementById('karaoke-chat-feed');
    this.inputUser = document.getElementById('karaoke-input-user');
    this.inputAnswer = document.getElementById('karaoke-input-answer');
    this.btnSend = document.getElementById('karaoke-btn-send');
    this.btnSimBots = document.getElementById('karaoke-btn-sim-bots');
    this.btnStart = document.getElementById('karaoke-btn-start');
    this.btnStartRound = document.getElementById('karaoke-btn-start-round');

    // Bind User Input
    if (this.btnSend && this.inputAnswer) {
      const submitAction = () => {
        const username = (this.inputUser && this.inputUser.value.trim()) || 'Tú (Streamer)';
        const text = this.inputAnswer.value.trim();
        if (text) {
          this.submitAnswer(username, text);
          this.inputAnswer.value = '';
          this.inputAnswer.focus();
        }
      };

      this.btnSend.onclick = (e) => {
        e.preventDefault();
        submitAction();
      };

      this.inputAnswer.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          submitAction();
        }
      };
    }

    // Bind Start Button
    if (this.btnStart) {
      this.btnStart.onclick = (e) => {
        e.preventDefault();
        audio.playClick();
        this.startNewGame();
      };
    }

    // Bind Bot Simulator Button
    if (this.btnSimBots) {
      this.btnSimBots.onclick = (e) => {
        e.preventDefault();
        audio.playClick();
        this.triggerSimulatedChatAnswers();
      };
    }

    // Wire native Twitch WebSocket hits
    twitchChat.initDOM();
    twitchChat.onValidAnswer((displayName, text, userColor) => {
      if (this.phase === 'answering') {
        if (!this.roundWinners.has(displayName)) {
          this.roundWinners.add(displayName);
          this.appendChatLog(displayName, text, true);

          if (this.statusBannerEl) {
            const count = this.roundWinners.size;
            this.statusBannerEl.innerHTML = `<span>🎯</span> <strong>${count}</strong> ${count === 1 ? 'jugador ha acertado' : 'jugadores han acertado'} hasta ahora.`;
          }
        }
      }
    });

    // Expose global hook for Twitch IRC / tmi.js
    window.ariKaraokeSubmitAnswer = (username, text) => {
      this.submitAnswer(username, text);
    };
  }

  /**
   * Normalizes text removing accents, punctuation and case differences
   */
  normalizeText(str) {
    if (!str) return '';
    return str
      .toString()
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "") // removes accents (é -> e, ñ remains n)
      .replace(/[^a-z0-9]/g, "");     // removes punctuation and spaces
  }

  startNewGame() {
    this.currentRoundIdx = 0;
    this.scores = {};
    this.roundWinners.clear();
    this.clearTimers();

    // Reset Chat Feed
    if (this.chatFeed) {
      this.chatFeed.innerHTML = '<div class="chat-log-msg system">⭐ ¡Partida lista! Pulsa "▶ EMPEZAR RONDA 1" para activar el tiempo de respuestas para el chat.</div>';
    }

    this.renderLeaderboard();
    this.prepareRound(0);
  }

  prepareRound(idx) {
    this.currentRoundIdx = idx;
    this.phase = 'waiting';
    this.roundWinners.clear();
    this.timeLeft = 15;
    this.totalWindow = 15;
    this.clearTimers();

    const currentSong = this.songs[idx];

    // Update HUD
    if (this.roundBadge) {
      this.roundBadge.textContent = `RONDA ${idx + 1} / ${this.totalRounds}`;
    }
    if (this.phaseBadge) {
      this.phaseBadge.textContent = `⏸️ ESPERANDO INICIO (RONDA ${idx + 1})`;
      this.phaseBadge.className = 'karaoke-phase-tag phase-break';
    }
    if (this.songTitleEl) {
      this.songTitleEl.innerHTML = `🎵 ${currentSong.cancion}`;
    }

    // Format lyrics with bold glowing blank placeholder
    if (this.lyricsTextEl) {
      const formatted = currentSong.letra.replace(
        /_{2,}/g,
        '<span class="censored-highlight">___________</span>'
      );
      this.lyricsTextEl.innerHTML = `"${formatted}"`;
      this.lyricsTextEl.classList.remove('reveal-correct');
    }

    if (this.statusBannerEl) {
      this.statusBannerEl.innerHTML = `<span>👉</span> Pulsa "<strong>▶ ¡EMPEZAR RONDA ${idx + 1}!</strong>" cuando el chat esté listo para iniciar los 15s de respuestas.`;
      this.statusBannerEl.className = 'karaoke-status-banner status-waiting';
    }

    // Reset circular timer to 15s (stopped)
    this.updateCircleProgress(15, 15);

    // Show Start Round button
    if (this.btnStartRound) {
      this.btnStartRound.style.display = 'inline-flex';
      this.btnStartRound.innerHTML = `<span>▶</span> ¡EMPEZAR RONDA ${idx + 1} / ${this.totalRounds} (15s)!`;
      this.btnStartRound.onclick = (e) => {
        if (e) e.preventDefault();
        audio.playClick();
        this.startCurrentRound();
      };
    }

    // Disable inputs while waiting
    if (this.inputAnswer) this.inputAnswer.disabled = true;
    if (this.btnSend) this.btnSend.disabled = true;
    if (this.btnSimBots) this.btnSimBots.disabled = true;
  }

  startCurrentRound() {
    this.phase = 'answering';
    this.roundWinners.clear();
    this.timeLeft = 15;
    this.totalWindow = 15;

    const currentSong = this.songs[this.currentRoundIdx];

    // Hide Start Button during active answering
    if (this.btnStartRound) {
      this.btnStartRound.style.display = 'none';
    }

    // Enable inputs
    if (this.inputAnswer) {
      this.inputAnswer.disabled = false;
      this.inputAnswer.focus();
    }
    if (this.btnSend) this.btnSend.disabled = false;
    if (this.btnSimBots) this.btnSimBots.disabled = false;

    // Update HUD
    if (this.phaseBadge) {
      this.phaseBadge.textContent = `⚡ TIEMPO PARA RESPONDER (15s)`;
      this.phaseBadge.className = 'karaoke-phase-tag phase-active';
    }

    if (this.statusBannerEl) {
      this.statusBannerEl.innerHTML = `<span>⏳</span> ¡El chat tiene 15 segundos! Todos los que acierten se llevan +1 punto.`;
      this.statusBannerEl.className = 'karaoke-status-banner status-waiting';
    }

    // Sync with native Twitch WebSocket round
    twitchChat.startRound(currentSong.respuesta_correcta);

    // Run circular timer
    this.runAnswerTimer();
  }

  startRound(idx) {
    this.prepareRound(idx);
    this.startCurrentRound();
  }

  runAnswerTimer() {
    this.clearTimers();
    this.updateCircleProgress(this.timeLeft, this.totalWindow);

    this.roundTimer = setInterval(() => {
      this.timeLeft -= 0.1;
      if (this.timeLeft <= 0) {
        this.timeLeft = 0;
        this.updateCircleProgress(0, this.totalWindow);
        this.clearTimers();
        this.finishAnswerWindow();
      } else {
        this.updateCircleProgress(this.timeLeft, this.totalWindow);
      }
    }, 100);
  }

  updateCircleProgress(current, total) {
    const fraction = Math.max(0, current / total);
    const offset = this.circleCircumference * (1 - fraction);

    if (this.circleProgress) {
      this.circleProgress.style.strokeDasharray = `${this.circleCircumference}`;
      this.circleProgress.style.strokeDashoffset = `${offset}`;

      // Color shift
      if (fraction > 0.4) {
        this.circleProgress.style.stroke = 'var(--gta-cyan)';
      } else if (fraction > 0.2) {
        this.circleProgress.style.stroke = 'var(--fn-yellow)';
      } else {
        this.circleProgress.style.stroke = 'var(--xmas-red)';
      }
    }

    if (this.timerText) {
      this.timerText.textContent = `${Math.ceil(current)}s`;
    }
  }

  /**
   * ANTI-DELAY CORE: Evaluates answer. Does NOT reward the fastest person;
   * registers EVERY user who answered correctly within the 15s window.
   */
  submitAnswer(username, text) {
    if (this.phase !== 'answering') return;
    if (!username || !text) return;

    // Process through Twitch chat parser (checks Map & triggers Caja Destacada)
    twitchChat.processChatAnswer(username, text, '#00f0ff');

    const currentSong = this.songs[this.currentRoundIdx];
    const isCorrect = this.normalizeText(text) === this.normalizeText(currentSong.respuesta_correcta);
    if (!isCorrect) {
      this.appendChatLog(username, text, false);
    }
  }

  appendChatLog(username, text, isCorrect) {
    if (!this.chatFeed) return;
    const msg = document.createElement('div');
    msg.className = `chat-log-msg ${isCorrect ? 'correct' : 'wrong'}`;
    msg.innerHTML = `
      <span class="user-badge">${username}:</span>
      <span class="text-body">${text}</span>
      ${isCorrect ? '<span class="score-tag">+1 pto</span>' : ''}
    `;
    this.chatFeed.appendChild(msg);
    this.chatFeed.scrollTop = this.chatFeed.scrollHeight;
  }

  /**
   * Ends 15s window, awards +1 to all winners, updates Leaderboard,
   * reveals answer and presents manual button for next round.
   */
  finishAnswerWindow() {
    this.phase = 'round_summary';
    this.clearTimers();
    twitchChat.endRound();
    const currentSong = this.songs[this.currentRoundIdx];

    // Disable inputs
    if (this.inputAnswer) this.inputAnswer.disabled = true;
    if (this.btnSend) this.btnSend.disabled = true;
    if (this.btnSimBots) this.btnSimBots.disabled = true;

    // Award +1 point to ALL round winners (Zero Latency Anti-Delay)
    this.roundWinners.forEach(username => {
      this.scores[username] = (this.scores[username] || 0) + 1;
    });

    // Update & sort Leaderboard
    this.renderLeaderboard();

    // Reveal answer in the lyrics container
    if (this.lyricsTextEl) {
      const revealed = currentSong.letra.replace(
        /_{2,}/g,
        `<span class="censored-highlight correct-revealed">${currentSong.respuesta_correcta.toUpperCase()}</span>`
      );
      this.lyricsTextEl.innerHTML = `"${revealed}"`;
      this.lyricsTextEl.classList.add('reveal-correct');
    }

    if (this.phaseBadge) {
      this.phaseBadge.textContent = `🛑 RONDA FINALIZADA • RECUENTO`;
      this.phaseBadge.className = 'karaoke-phase-tag phase-break';
    }

    const winnerCount = this.roundWinners.size;
    if (winnerCount > 0) {
      audio.playCorrect();
      if (this.statusBannerEl) {
        this.statusBannerEl.innerHTML = `<span>🎉</span> ¡${winnerCount} ${winnerCount === 1 ? 'usuario acertó' : 'usuarios acertaron'} "<strong>${currentSong.respuesta_correcta.toUpperCase()}</strong>"! Clasificación actualizada.`;
        this.statusBannerEl.className = 'karaoke-status-banner status-won';
      }
    } else {
      audio.playWrong();
      if (this.statusBannerEl) {
        this.statusBannerEl.innerHTML = `<span>❌</span> Nadie acertó. La palabra correcta era: "<strong>${currentSong.respuesta_correcta.toUpperCase()}</strong>".`;
        this.statusBannerEl.className = 'karaoke-status-banner status-none';
      }
    }

    // Present button to start next round when streamer is ready!
    if (this.currentRoundIdx + 1 < this.totalRounds) {
      const nextIdx = this.currentRoundIdx + 1;
      if (this.btnStartRound) {
        this.btnStartRound.style.display = 'inline-flex';
        this.btnStartRound.innerHTML = `<span>▶</span> ¡EMPEZAR RONDA ${nextIdx + 1} / ${this.totalRounds} (15s)!`;
        this.btnStartRound.onclick = (e) => {
          if (e) e.preventDefault();
          audio.playClick();
          this.prepareRound(nextIdx);
          this.startCurrentRound();
        };
      }
    } else {
      // 20 rounds completed
      setTimeout(() => {
        this.finishGame();
      }, 1500);
    }
  }

  stopTimer() {
    this.clearTimers();
    twitchChat.endRound();
    if (this.inputAnswer) this.inputAnswer.disabled = true;
    if (this.btnSend) this.btnSend.disabled = true;
    if (this.btnSimBots) this.btnSimBots.disabled = true;
  }

  renderLeaderboard() {
    if (!this.leaderboardList) return;
    this.leaderboardList.innerHTML = '';

    // Sort users descending by points
    const players = Object.keys(this.scores).map(u => ({
      username: u,
      score: this.scores[u]
    })).sort((a, b) => b.score - a.score);

    if (this.totalPlayersPill) {
      this.totalPlayersPill.textContent = `${players.length} participantes`;
    }

    // Top 5 only
    const top5 = players.slice(0, 5);

    if (top5.length === 0) {
      this.leaderboardList.innerHTML = `
        <div class="leaderboard-empty">
          <span>🎮</span>
          <p>Aún no hay puntos. ¡Escribe en el chat para entrar en el Top 5!</p>
        </div>
      `;
      return;
    }

    const medals = ['👑', '🥈', '🥉', '4º', '5º'];
    const rankClasses = ['rank-first', 'rank-second', 'rank-third', 'rank-other', 'rank-other'];

    top5.forEach((p, idx) => {
      const item = document.createElement('div');
      item.className = `leaderboard-item ${rankClasses[idx]}`;
      item.innerHTML = `
        <div class="lb-left">
          <span class="lb-medal">${medals[idx]}</span>
          <span class="lb-username">${p.username}</span>
        </div>
        <div class="lb-right">
          <span class="lb-points">${p.score} ${p.score === 1 ? 'pto' : 'ptos'}</span>
        </div>
      `;
      this.leaderboardList.appendChild(item);
    });
  }

  finishGame() {
    this.phase = 'finished';
    this.clearTimers();
    twitchChat.endRound();

    const players = Object.keys(this.scores).map(u => ({
      username: u,
      score: this.scores[u]
    })).sort((a, b) => b.score - a.score);

    let winnerUsername = 'Tú (Streamer)';
    let winnerScore = 0;
    let isTied = false;

    if (players.length > 0) {
      const maxScore = players[0].score;
      const tiedLeaders = players.filter(p => p.score === maxScore);

      if (tiedLeaders.length > 1) {
        // Tie-breaker: pick one at random among the tied leaders to avoid conflict
        const randomIndex = Math.floor(Math.random() * tiedLeaders.length);
        winnerUsername = tiedLeaders[randomIndex].username;
        winnerScore = maxScore;
        isTied = true;
      } else {
        winnerUsername = tiedLeaders[0].username;
        winnerScore = maxScore;
      }
    }

    // Unlocking Victory Condition:
    this.state.hasWonMinigame = true;
    this.state.spinsAvailable = 1;
    this.state.minigame2Winner = winnerUsername;

    confetti.blast(200);
    audio.playWinFanfare();

    if (this.onVictoryCallback) {
      this.onVictoryCallback({
        winner: winnerUsername,
        score: winnerScore,
        isTied: isTied
      });
    }
  }

  /**
   * Helper: Simulates 2-4 chat users typing answers (for testing/stream demos)
   */
  triggerSimulatedChatAnswers() {
    if (this.phase !== 'answering') return;
    const currentSong = this.songs[this.currentRoundIdx];

    const count = 2 + Math.floor(Math.random() * 3);
    const chosenBots = [...this.botNames].sort(() => 0.5 - Math.random()).slice(0, count);

    chosenBots.forEach((bot, index) => {
      const delayMs = (index + 1) * (1200 + Math.random() * 2000);
      setTimeout(() => {
        if (this.phase === 'answering') {
          // 80% chance of correct answer, 20% random typo
          const isCorrect = Math.random() > 0.2;
          const answerText = isCorrect ? currentSong.respuesta_correcta : 'navidad';
          this.submitAnswer(bot, answerText);
        }
      }, delayMs);
    });
  }

  clearTimers() {
    if (this.roundTimer) {
      clearInterval(this.roundTimer);
      this.roundTimer = null;
    }
  }
}


// ==========================================
// MODULE: js/modules/minigame3.js
// ==========================================
/**
 * Ari-Navidad Minigame 3 (Día 3): Winterfest Emoji Enigma
 * 25 rondas de acertijos de emojis navideños con botón de inicio de ronda
 * y clasificación oficial por aciertos y velocidad de respuesta.
 */





const EMOJI_QUESTIONS = [
  {
    ronda: 1,
    categoria: "Película Clásica",
    emojis: "🟢 🧌 🎄",
    pista: "Criatura verde y gruñona que roba los regalos en Villa Quién",
    blanks: "_ _   _ _ _ _ _ _",
    respuestas: ["el grinch", "grinch"]
  },
  {
    ronda: 2,
    categoria: "Película Navideña",
    emojis: "👦 🏠 😱",
    pista: "Niño olvidado por su familia que defiende su casa de dos ladrones",
    blanks: "_ _ _ _   _ _   _ _ _ _",
    respuestas: ["solo en casa", "mi pobre angelito", "home alone"]
  },
  {
    ronda: 3,
    categoria: "Personaje Mágico",
    emojis: "🦌 🔴 ❄️",
    pista: "Reno de brillante nariz roja que guía el trineo en la tormenta",
    blanks: "_ _ _ _ _ _ _   _ _   _ _ _ _",
    respuestas: ["rodolfo el reno", "rodolfo", "rudolph"]
  },
  {
    ronda: 4,
    categoria: "Película Animada",
    emojis: "🚂 🎟️ ❄️",
    pista: "Tren misterioso que viaja de noche rumbo al Polo Norte",
    blanks: "_ _ _ _ _   _ _ _ _ _ _ _",
    respuestas: ["polar express", "el expreso polar", "expreso polar"]
  },
  {
    ronda: 5,
    categoria: "Tradición del 6 de Enero",
    emojis: "👑 👑 👑 🐪",
    pista: "Melchor, Gaspar y Baltasar llegan montados en camellos",
    blanks: "_ _ _   _ _ _ _ _   _ _ _ _ _",
    respuestas: ["los reyes magos", "reyes magos", "reyes"]
  },
  {
    ronda: 6,
    categoria: "Película de Culto",
    emojis: "🎃 💀 🎅",
    pista: "Jack Skellington intenta celebrar la Navidad en Ciudad de Halloween",
    blanks: "_ _ _ _ _ _ _ _ _   _ _ _ _ _   _ _   _ _ _ _ _ _ _",
    respuestas: ["pesadilla antes de navidad", "the nightmare before christmas", "pesadilla antes de la navidad"]
  },
  {
    ronda: 7,
    categoria: "Símbolo Invernal",
    emojis: "❄️ ⛄ 🥕",
    pista: "Figura helada con tres bolas de nieve, chistera y nariz de zanahoria",
    blanks: "_ _ _ _ _ _   _ _   _ _ _ _ _",
    respuestas: ["muneco de nieve", "frosty", "snowman"]
  },
  {
    ronda: 8,
    categoria: "Costumbre Nocturna",
    emojis: "🍪 🥛 🎅",
    pista: "Aperitivo tradicional que se deja en la mesita para Papá Noel",
    blanks: "_ _ _ _ _ _ _ _   _   _ _ _ _ _",
    respuestas: ["galletas y leche", "galletas con leche", "leche y galletas", "galletas"]
  },
  {
    ronda: 9,
    categoria: "Villancico / Canción Pop",
    emojis: "🔔 🎶 🪨",
    pista: "Himno navideño bailable al ritmo del rock y los cascabeles",
    blanks: "_ _ _ _ _ _   _ _ _ _   _ _ _ _",
    respuestas: ["jingle bell rock", "jingle bells rock", "jingle bell"]
  },
  {
    ronda: 10,
    categoria: "Decoración Tradicional",
    emojis: "🌟 👶 ⛺",
    pista: "Maqueta con el establo, el niño Jesús, la Virgen y San José",
    blanks: "_ _ _ _ _ _   _ _   _ _ _ _ _",
    respuestas: ["el portal de belen", "portal de belen", "belen", "nacimiento", "pesebre"]
  },
  {
    ronda: 11,
    categoria: "Adorno de la Chimenea",
    emojis: "🧦 🍬 🍫",
    pista: "Prenda de lana colgada donde caen dulces y sorpresas",
    blanks: "_ _ _ _ _ _ _ _   _ _ _ _ _ _ _ _",
    respuestas: ["calcetin navideño", "calcetin de navidad", "calcetin", "bota navideña"]
  },
  {
    ronda: 12,
    categoria: "Gastronomía Festiva",
    emojis: "🍯 🌰 🍫",
    pista: "Dulce navideño de Jijona o Alicante hecho con almendras y miel",
    blanks: "_ _ _ _ _ _",
    respuestas: ["turron", "el turron"]
  },
  {
    ronda: 13,
    categoria: "Rito de Nochevieja",
    emojis: "🍇 🔔 🕛",
    pista: "Se comen doce al compás del reloj en la Puerta del Sol",
    blanks: "_ _ _   _ _   _ _ _ _",
    respuestas: ["las 12 uvas", "las doce uvas", "12 uvas", "uvas de la suerte", "uvas"]
  },
  {
    ronda: 14,
    categoria: "Planta Mágica",
    emojis: "🌿 💋 👩‍❤️‍👨",
    pista: "Costumbre romántica: darse un beso bajo sus ramitas y bayas",
    blanks: "_ _ _ _ _ _ _ _",
    respuestas: ["muerdago", "el muerdago"]
  },
  {
    ronda: 15,
    categoria: "Castigo Navideño",
    emojis: "🪨 😈 🎅",
    pista: "Mineral dulce y oscuro para quienes no se han portado bien",
    blanks: "_ _ _ _ _ _   _ _ _ _ _",
    respuestas: ["carbon dulce", "carbon", "trozo de carbon"]
  },
  {
    ronda: 16,
    categoria: "Personaje del Polo Norte",
    emojis: "🤶 🍪 👗",
    pista: "Amable señora que cuida del taller y hornea deliciosos pasteles",
    blanks: "_ _ _ _   _ _ _ _",
    respuestas: ["mama noel", "senora claus", "mrs claus"]
  },
  {
    ronda: 17,
    categoria: "Ayudantes del Taller",
    emojis: "🧝 🛠️ 🎁",
    pista: "Seres diminutos con gorros puntiagudos que montan los juguetes",
    blanks: "_ _ _   _ _ _ _ _",
    respuestas: ["los elfos", "elfos", "duendes", "los duendes"]
  },
  {
    ronda: 18,
    categoria: "Dulce Rayado",
    emojis: "🍭 🔴 ⚪",
    pista: "Caramelo curvo de menta con franjas espirales rojas y blancas",
    blanks: "_ _ _ _ _ _   _ _   _ _ _ _ _ _ _ _",
    respuestas: ["baston de caramelo", "baston caramelo", "bastoncillo"]
  },
  {
    ronda: 19,
    categoria: "Villancico Popular",
    emojis: "🐟 💧 🌊",
    pista: "Canto donde los animales acuáticos beben por ver a Dios nacer",
    blanks: "_ _ _   _ _ _ _ _   _ _   _ _   _ _ _",
    respuestas: ["los peces en el rio", "peces en el rio", "peces en el río"]
  },
  {
    ronda: 20,
    categoria: "Canción con Instrumento",
    emojis: "🥁 👶 🎶",
    pista: "El niño pobre que no tiene dones y ofrece su 'ropopompom'",
    blanks: "_ _   _ _ _ _ _ _ _ _ _ _ _",
    respuestas: ["el tamborilero", "tamborilero"]
  },
  {
    ronda: 21,
    categoria: "Paquete Sorpresa",
    emojis: "🎁 🏷️ 🎀",
    pista: "Caja envuelta con papel de colores y moño lista para abrir",
    blanks: "_ _ _ _ _ _   _ _   _ _ _ _ _ _ _",
    respuestas: ["regalo de navidad", "regalo", "los regalos"]
  },
  {
    ronda: 22,
    categoria: "Cúspide del Árbol",
    emojis: "🌟 🎄 🔝",
    pista: "Astro que guiaba a los pastores colocado en la copa del abeto",
    blanks: "_ _ _ _ _ _ _ _   _ _   _ _ _ _ _ _ _",
    respuestas: ["estrella de navidad", "la estrella", "estrella"]
  },
  {
    ronda: 23,
    categoria: "Prenda Abrigada",
    emojis: "🧣 🥶 ❄️",
    pista: "Tejido largo de lana para proteger el cuello de la ventisca",
    blanks: "_ _ _ _ _ _ _",
    respuestas: ["bufanda", "la bufanda", "bufanda navideña"]
  },
  {
    ronda: 24,
    categoria: "Postre de Reyes",
    emojis: "🍩 👑 🪙",
    pista: "Bollo circular adornado con frutas escarchadas, rey y haba oculta",
    blanks: "_ _ _ _ _ _   _ _   _ _ _ _ _",
    respuestas: ["roscon de reyes", "roscon", "rosca de reyes"]
  },
  {
    ronda: 25,
    categoria: "Celebración Final",
    emojis: "🎆 🎉 🥂",
    pista: "Fiesta y campanadas que despiden el año con alegría",
    blanks: "_ _ _ _ _ _ _ _ _ _",
    respuestas: ["nochevieja", "fin de ano", "ano nuevo", "año nuevo"]
  }
];

class MinigameEmojiEnigma {
  constructor(state, onVictoryCallback) {
    this.state = state;
    this.onVictoryCallback = onVictoryCallback;

    this.questions = EMOJI_QUESTIONS;
    this.totalRounds = this.questions.length; // Exactly 25
    this.currentRoundIdx = 0;
    this.phase = 'idle'; // 'idle' | 'answering' | 'summary' | 'finished'

    // Scoring & speed metrics: username -> { score, times: [], totalTime, avgTime, fastestTime, speedBonusTotal, totalPoints }
    this.playerStats = {};
    this.roundAcertantes = new Set();

    // Timing
    this.roundTimer = null;
    this.timeLeft = 15;
    this.totalWindow = 15;
    this.roundStartTime = 0;

    // Simulated Bot Pool
    this.botNames = [
      'LeonidaPro', 'ViceCityElf', 'FortniteKing', 'NavidadGamer',
      'RudolphSpeed', 'TwitchChallenger', 'SantaSniper', 'GrinchHacker'
    ];

    this.cacheDOM();
  }

  cacheDOM() {
    this.roundBadge = document.getElementById('m3-round-badge');
    this.phaseBadge = document.getElementById('m3-phase-badge');
    this.categoryEl = document.getElementById('m3-category-pill');
    this.emojisEl = document.getElementById('m3-emojis-display');
    this.hintEl = document.getElementById('m3-hint-text');
    this.blanksEl = document.getElementById('m3-blanks-display');
    this.statusBannerEl = document.getElementById('m3-status-banner');
    this.btnStartRound = document.getElementById('m3-btn-start-round');

    // Circular Timer
    this.circleProgress = document.getElementById('m3-timer-circle');
    this.timerText = document.getElementById('m3-timer-text');
    this.circleCircumference = 2 * Math.PI * 48; // ~301.6

    // Leaderboard
    this.leaderboardList = document.getElementById('m3-leaderboard-list');
    this.totalPlayersPill = document.getElementById('m3-total-players');
    this.btnResetGame = document.getElementById('m3-btn-reset');

    // Chat / Input Dock
    this.chatFeed = document.getElementById('m3-chat-feed');
    this.inputUser = document.getElementById('m3-input-user');
    this.inputAnswer = document.getElementById('m3-input-answer');
    this.btnSend = document.getElementById('m3-btn-send');
    this.btnSimBots = document.getElementById('m3-btn-sim-bots');

    // Event Bindings
    if (this.btnSend && this.inputAnswer) {
      const submitAction = () => {
        const username = (this.inputUser && this.inputUser.value.trim()) || 'Tú (Streamer)';
        const text = this.inputAnswer.value.trim();
        if (text) {
          const elapsedSec = Math.max(0.1, parseFloat(((Date.now() - this.roundStartTime) / 1000).toFixed(2)));
          this.submitAnswer(username, text, elapsedSec);
          this.inputAnswer.value = '';
          this.inputAnswer.focus();
        }
      };

      this.btnSend.onclick = (e) => {
        e.preventDefault();
        submitAction();
      };

      this.inputAnswer.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          submitAction();
        }
      };
    }

    if (this.btnResetGame) {
      this.btnResetGame.onclick = (e) => {
        e.preventDefault();
        audio.playClick();
        this.startNewGame();
      };
    }

    if (this.btnSimBots) {
      this.btnSimBots.onclick = (e) => {
        e.preventDefault();
        audio.playClick();
        this.triggerSimulatedChatAnswers();
      };
    }

    // Connect to global Twitch Chat Bridge
    twitchChat.initDOM();
    twitchChat.onValidAnswer((displayName, text, userColor, elapsedSec) => {
      if (this.phase === 'answering') {
        const speed = elapsedSec || Math.max(0.1, parseFloat(((Date.now() - this.roundStartTime) / 1000).toFixed(2)));
        this.submitAnswer(displayName, text, speed);
      }
    });
  }

  normalizeText(str) {
    if (!str) return '';
    return str
      .toString()
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]/g, "");
  }

  startNewGame() {
    this.currentRoundIdx = 0;
    this.playerStats = {};
    this.roundAcertantes.clear();
    this.clearTimers();

    if (this.chatFeed) {
      this.chatFeed.innerHTML = '<div class="chat-log-msg system">⭐ ¡Día 3 listo! 25 rondas de Emojis Navideños. Pulsa "▶ ¡EMPEZAR RONDA 1!" para iniciar.</div>';
    }

    this.renderLeaderboard();
    this.prepareRound(0);
  }

  prepareRound(idx) {
    this.currentRoundIdx = idx;
    this.phase = 'waiting';
    this.roundAcertantes.clear();
    this.timeLeft = 15;
    this.totalWindow = 15;
    this.clearTimers();

    const q = this.questions[idx];

    if (this.roundBadge) {
      this.roundBadge.textContent = `RONDA ${idx + 1} / ${this.totalRounds}`;
    }
    if (this.phaseBadge) {
      this.phaseBadge.textContent = `⏸️ ESPERANDO INICIO (RONDA ${idx + 1})`;
      this.phaseBadge.className = 'karaoke-phase-tag phase-break';
    }
    if (this.categoryEl) {
      this.categoryEl.textContent = `🎯 ${q.categoria.toUpperCase()}`;
    }
    if (this.emojisEl) {
      this.emojisEl.textContent = q.emojis;
      this.emojisEl.classList.remove('reveal-correct');
    }
    if (this.hintEl) {
      this.hintEl.innerHTML = `💡 <em>Pista:</em> ${q.pista}`;
    }
    if (this.blanksEl) {
      this.blanksEl.textContent = q.blanks;
    }
    if (this.statusBannerEl) {
      this.statusBannerEl.innerHTML = `<span>👉</span> Pulsa "<strong>▶ ¡EMPEZAR RONDA ${idx + 1} / ${this.totalRounds}!</strong>" para iniciar la cuenta atrás de 15 segundos.`;
      this.statusBannerEl.className = 'karaoke-status-banner status-waiting';
    }

    this.updateCircleProgress(15, 15);

    if (this.btnStartRound) {
      this.btnStartRound.style.display = 'inline-flex';
      this.btnStartRound.innerHTML = `<span>▶</span> ¡EMPEZAR RONDA ${idx + 1} / ${this.totalRounds} (15s)!`;
      this.btnStartRound.onclick = (e) => {
        if (e) e.preventDefault();
        audio.playClick();
        this.startCurrentRound();
      };
    }

    if (this.inputAnswer) this.inputAnswer.disabled = true;
    if (this.btnSend) this.btnSend.disabled = true;
    if (this.btnSimBots) this.btnSimBots.disabled = true;
  }

  startCurrentRound() {
    this.phase = 'answering';
    this.roundAcertantes.clear();
    this.timeLeft = 15;
    this.totalWindow = 15;
    this.roundStartTime = Date.now();

    const q = this.questions[this.currentRoundIdx];

    if (this.btnStartRound) {
      this.btnStartRound.style.display = 'none';
    }

    if (this.inputAnswer) {
      this.inputAnswer.disabled = false;
      this.inputAnswer.value = '';
      this.inputAnswer.focus();
    }
    if (this.btnSend) this.btnSend.disabled = false;
    if (this.btnSimBots) this.btnSimBots.disabled = false;

    if (this.phaseBadge) {
      this.phaseBadge.textContent = `⚡ TIEMPO PARA RESPONDER (15s)`;
      this.phaseBadge.className = 'karaoke-phase-tag phase-active';
    }
    if (this.statusBannerEl) {
      this.statusBannerEl.innerHTML = `<span>⏳</span> ¡15 segundos! Descifra los emojis. ¡El más rápido y con más aciertos lidera!`;
      this.statusBannerEl.className = 'karaoke-status-banner status-waiting';
    }

    // Sync Twitch Chat WebSocket with accepted answers array
    twitchChat.startRound(q.respuestas);

    this.runAnswerTimer();
  }

  runAnswerTimer() {
    this.clearTimers();
    this.updateCircleProgress(this.timeLeft, this.totalWindow);

    this.roundTimer = setInterval(() => {
      this.timeLeft -= 0.1;
      if (this.timeLeft <= 0) {
        this.timeLeft = 0;
        this.updateCircleProgress(0, this.totalWindow);
        this.clearTimers();
        this.finishAnswerWindow();
      } else {
        this.updateCircleProgress(this.timeLeft, this.totalWindow);
      }
    }, 100);
  }

  updateCircleProgress(current, total) {
    const fraction = Math.max(0, current / total);
    const offset = this.circleCircumference * (1 - fraction);

    if (this.circleProgress) {
      this.circleProgress.style.strokeDasharray = `${this.circleCircumference}`;
      this.circleProgress.style.strokeDashoffset = `${offset}`;

      if (fraction > 0.4) {
        this.circleProgress.style.stroke = 'var(--gta-cyan)';
      } else if (fraction > 0.2) {
        this.circleProgress.style.stroke = 'var(--fn-yellow)';
      } else {
        this.circleProgress.style.stroke = 'var(--xmas-red)';
      }
    }

    if (this.timerText) {
      this.timerText.textContent = `${Math.ceil(current)}s`;
    }
  }

  submitAnswer(username, text, elapsedSec = null) {
    if (this.phase !== 'answering') return;
    if (!username || !text) return;

    const speed = elapsedSec !== null
      ? elapsedSec
      : Math.max(0.1, parseFloat(((Date.now() - this.roundStartTime) / 1000).toFixed(2)));

    const q = this.questions[this.currentRoundIdx];
    const normText = this.normalizeText(text);
    const isCorrect = q.respuestas.some(r => this.normalizeText(r) === normText);

    if (isCorrect) {
      if (this.roundAcertantes.has(username)) return; // First correct per round
      this.roundAcertantes.add(username);

      // Register or update player stats
      if (!this.playerStats[username]) {
        this.playerStats[username] = {
          username,
          score: 0,
          times: [],
          totalTime: 0,
          avgTime: 0,
          fastestTime: 99,
          speedBonusTotal: 0,
          totalPoints: 0
        };
      }

      const p = this.playerStats[username];
      p.score += 1;
      p.times.push(speed);
      p.totalTime += speed;
      p.avgTime = parseFloat((p.totalTime / p.score).toFixed(2));
      p.fastestTime = Math.min(p.fastestTime, speed);

      // Speed bonus: up to 150 bonus points depending on remaining seconds
      const bonus = Math.max(0, Math.round((15 - speed) * 10));
      p.speedBonusTotal += bonus;
      p.totalPoints = (p.score * 1000) + p.speedBonusTotal;

      this.appendChatLog(username, text, true, speed);
      this.renderLeaderboard();

      if (this.statusBannerEl) {
        const count = this.roundAcertantes.size;
        this.statusBannerEl.innerHTML = `<span>🎯</span> <strong>${count}</strong> ${count === 1 ? 'acierto' : 'aciertos'} en vivo. ¡${username} acertó en <strong>${speed}s</strong>!`;
      }
    } else {
      this.appendChatLog(username, text, false, speed);
    }
  }

  appendChatLog(username, text, isCorrect, speed) {
    if (!this.chatFeed) return;
    const msg = document.createElement('div');
    msg.className = `chat-log-msg ${isCorrect ? 'correct' : 'wrong'}`;
    msg.innerHTML = `
      <span class="user-badge">${username}:</span>
      <span class="text-body">${text}</span>
      ${isCorrect ? `<span class="score-tag">+1 pto ⚡ ${speed}s</span>` : ''}
    `;
    this.chatFeed.appendChild(msg);
    this.chatFeed.scrollTop = this.chatFeed.scrollHeight;
  }

  finishAnswerWindow() {
    this.phase = 'summary';
    this.clearTimers();
    twitchChat.endRound();

    const q = this.questions[this.currentRoundIdx];

    if (this.inputAnswer) this.inputAnswer.disabled = true;
    if (this.btnSend) this.btnSend.disabled = true;
    if (this.btnSimBots) this.btnSimBots.disabled = true;

    // Reveal answer
    if (this.blanksEl) {
      this.blanksEl.innerHTML = `✨ <strong>${q.respuestas[0].toUpperCase()}</strong>`;
      this.blanksEl.style.color = 'var(--fn-yellow)';
    }

    if (this.phaseBadge) {
      this.phaseBadge.textContent = `🛑 RONDA FINALIZADA • RECUENTO`;
      this.phaseBadge.className = 'karaoke-phase-tag phase-break';
    }

    const winnerCount = this.roundAcertantes.size;
    if (winnerCount > 0) {
      audio.playCorrect();
      if (this.statusBannerEl) {
        this.statusBannerEl.innerHTML = `<span>🎉</span> ¡${winnerCount} acertaron "<strong>${q.respuestas[0].toUpperCase()}</strong>"! Puntuación y velocidad actualizadas.`;
        this.statusBannerEl.className = 'karaoke-status-banner status-won';
      }
    } else {
      audio.playWrong();
      if (this.statusBannerEl) {
        this.statusBannerEl.innerHTML = `<span>❌</span> Tiempo agotado. La respuesta correcta era: "<strong>${q.respuestas[0].toUpperCase()}</strong>".`;
        this.statusBannerEl.className = 'karaoke-status-banner status-none';
      }
    }

    this.renderLeaderboard();

    // Prepare next round or finish 25 rounds
    if (this.currentRoundIdx + 1 < this.totalRounds) {
      const nextIdx = this.currentRoundIdx + 1;
      if (this.btnStartRound) {
        this.btnStartRound.style.display = 'inline-flex';
        this.btnStartRound.innerHTML = `<span>▶</span> ¡EMPEZAR RONDA ${nextIdx + 1} / ${this.totalRounds} (15s)!`;
        this.btnStartRound.onclick = (e) => {
          if (e) e.preventDefault();
          audio.playClick();
          this.prepareRound(nextIdx);
          this.startCurrentRound();
        };
      }
    } else {
      setTimeout(() => {
        this.finishGame();
      }, 1600);
    }
  }

  renderLeaderboard() {
    if (!this.leaderboardList) return;
    this.leaderboardList.innerHTML = '';

    const players = Object.values(this.playerStats);

    // Official Sorting: 1st by score (hits), 2nd by speed (lowest avgTime)
    players.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.avgTime !== b.avgTime) return a.avgTime - b.avgTime;
      return a.fastestTime - b.fastestTime;
    });

    if (this.totalPlayersPill) {
      this.totalPlayersPill.textContent = `${players.length} participantes`;
    }

    const top5 = players.slice(0, 5);

    if (top5.length === 0) {
      this.leaderboardList.innerHTML = `
        <div class="leaderboard-empty">
          <span>🔮</span>
          <p>Aún no hay aciertos. ¡Escribe en el chat para entrar en el Top 5!</p>
        </div>
      `;
      return;
    }

    const medals = ['👑', '🥈', '🥉', '4º', '5º'];
    const rankClasses = ['rank-first', 'rank-second', 'rank-third', 'rank-other', 'rank-other'];

    top5.forEach((p, idx) => {
      const item = document.createElement('div');
      item.className = `leaderboard-item ${rankClasses[idx]}`;
      item.innerHTML = `
        <div class="lb-left">
          <span class="lb-medal">${medals[idx]}</span>
          <span class="lb-username">${p.username}</span>
        </div>
        <div class="lb-right" style="display: flex; gap: 8px; align-items: center;">
          <span class="lb-points" title="Aciertos">${p.score}/25</span>
          <span class="lb-speed" style="font-size: 0.78rem; color: var(--gta-cyan); font-weight: 700;">⚡ ${p.avgTime}s</span>
          <span class="lb-badge" style="font-size: 0.72rem; background: rgba(255,230,0,0.2); padding: 2px 6px; border-radius: 4px; color: var(--fn-yellow);">${p.totalPoints} pts</span>
        </div>
      `;
      this.leaderboardList.appendChild(item);
    });
  }

  finishGame() {
    this.phase = 'finished';
    this.clearTimers();
    twitchChat.endRound();

    const players = Object.values(this.playerStats).sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.avgTime - b.avgTime;
    });

    let winner = 'Tú (Streamer)';
    let score = 0;
    let avgSpeed = 0;

    if (players.length > 0) {
      winner = players[0].username;
      score = players[0].score;
      avgSpeed = players[0].avgTime;
    }

    this.state.hasWonMinigame = true;
    this.state.spinsAvailable = 1;
    this.state.minigame3Winner = winner;

    confetti.blast(200);
    audio.playWinFanfare();

    if (this.onVictoryCallback) {
      this.onVictoryCallback({
        winner,
        score,
        avgSpeed,
        gameName: 'Winterfest Emoji'
      });
    }
  }

  triggerSimulatedChatAnswers() {
    if (this.phase !== 'answering') return;
    const q = this.questions[this.currentRoundIdx];

    const count = 2 + Math.floor(Math.random() * 3);
    const chosenBots = [...this.botNames].sort(() => 0.5 - Math.random()).slice(0, count);

    chosenBots.forEach((bot, index) => {
      const delayMs = (index + 1) * (1100 + Math.random() * 2200);
      setTimeout(() => {
        if (this.phase === 'answering') {
          const isCorrect = Math.random() > 0.15;
          const answerText = isCorrect ? q.respuestas[0] : 'navidad';
          const speed = parseFloat((delayMs / 1000).toFixed(2));
          this.submitAnswer(bot, answerText, speed);
        }
      }, delayMs);
    });
  }

  stopTimer() {
    this.clearTimers();
    twitchChat.endRound();
    if (this.inputAnswer) this.inputAnswer.disabled = true;
    if (this.btnSend) this.btnSend.disabled = true;
    if (this.btnSimBots) this.btnSimBots.disabled = true;
  }

  clearTimers() {
    if (this.roundTimer) {
      clearInterval(this.roundTimer);
      this.roundTimer = null;
    }
  }
}


// ==========================================
// MODULE: js/modules/minigame4.js
// ==========================================
/**
 * Ari-Navidad Minigame 4 (Día 4): El Gran Atraco del Grinch - Pistas de Ocean Drive
 * 25 rondas de investigación policial contrarreloj con pistas progresivas,
 * 4 botones cómic de sospechosos, soporte para chat de Twitch,
 * botón para comenzar cada ronda y clasificación por aciertos y rapidez.
 */





const GRINCH_CASES = [
  {
    ronda: 1,
    caso: "Sospechoso de Rojo",
    pistas: [
      "Viste traje rojo aterciopelado y gorro con pompón blanco.",
      "Se cuela por chimeneas estrechas sin dejar huellas en la alfombra.",
      "Se ríe fuertemente exclamando ¡JO, JO, JO! en Nochebuena."
    ],
    opciones: ["Papá Noel", "El Grinch", "Duende Verde", "Tommy Vercetti"],
    correctIndex: 0,
    respuestasValidas: ["papa noel", "santa claus", "santa", "san nicolas"]
  },
  {
    ronda: 2,
    caso: "Fugitivo Peludo Verde",
    pistas: [
      "Pelaje verde lima despeinado y sonrisa maliciosa.",
      "Habita en una fría cueva en lo alto del Monte Crumpit con su perro Max.",
      "Confesó odiar los villancicos y planea robar los regalos del pueblo."
    ],
    opciones: ["El Grinch", "Shrek", "Yeti de Leonida", "El Caco Jones"],
    correctIndex: 0,
    respuestasValidas: ["el grinch", "grinch"]
  },
  {
    ronda: 3,
    caso: "Vehículo Aéreo Sin Motor",
    pistas: [
      "No consume gasolina ni emite humo de escape.",
      "Aterriza a gran velocidad sobre tejados nevados e inclinados.",
      "Es propulsado por un equipo de 8 renos con arneses mágicos."
    ],
    opciones: ["El Trineo Mágico", "Furgoneta Lunar", "Helicóptero Vice", "Choppa Navideño"],
    correctIndex: 0,
    respuestasValidas: ["el trineo magico", "el trineo", "trineo magico", "trineo"]
  },
  {
    ronda: 4,
    caso: "Líder de la Manada",
    pistas: [
      "Sufrió burlas de joven por una peculiaridad en su rostro.",
      "Su hocico desprende un resplandor escarlata que atraviesa la niebla.",
      "Fue reclutado personalmente para liderar el vuelo en la peor ventisca."
    ],
    opciones: ["Rodolfo el Reno", "Bambi", "Cometa", "Trueno"],
    correctIndex: 0,
    respuestasValidas: ["rodolfo el reno", "rodolfo", "rudolph"]
  },
  {
    ronda: 5,
    caso: "Sospechoso Helado",
    pistas: [
      "Su cuerpo está formado por tres enormes esferas congeladas.",
      "Lleva una chistera rota, bufanda de lana y dos ramas por brazos.",
      "Su olfato proviene de una zanahoria fresca colocada como nariz."
    ],
    opciones: ["Muñeco de Nieve", "Olaf", "Espantapájaros", "Glaciar Andante"],
    correctIndex: 0,
    respuestasValidas: ["muneco de nieve", "frosty", "snowman", "el muneco de nieve"]
  },
  {
    ronda: 6,
    caso: "Adorno Circular en Fuga",
    pistas: [
      "Estructura tejida con ramas de pino, acebo y piñas silvestres.",
      "Tiene forma de aro perfecto y suele llevar un gran lazo rojo.",
      "Se cuelga en el exterior de las puertas principales de bienvenida."
    ],
    opciones: ["Corona Navideña", "Guirnalda Festiva", "Lazo Gigante", "Aro Hula Hula"],
    correctIndex: 0,
    respuestasValidas: ["corona navideña", "corona de navidad", "la corona", "corona"]
  },
  {
    ronda: 7,
    caso: "Fugitivo Galleta Veloz",
    pistas: [
      "Horneado con harina dulce, canela y una pizca picante de jengibre.",
      "Lleva ojos de chocolate blanco y botones de caramelo de colores.",
      "Grita a las patrullas: ¡Corred todo lo que queráis, no podéis alcanzarme!"
    ],
    opciones: ["Hombre de Jengibre", "Galleta María", "Muffin de Nieve", "Donut Glaseado"],
    correctIndex: 0,
    respuestasValidas: ["hombre de jengibre", "galleta de jengibre", "gingerbread man", "jengibre"]
  },
  {
    ronda: 8,
    caso: "Instrumento Metálico",
    pistas: [
      "Pieza de bronce o latón en forma de copa invertida.",
      "Posee un badajo interno que golpea al balancearse rítmicamente.",
      "En el villancico suena 'campana sobre campana, y sobre campana una'."
    ],
    opciones: ["Campana Navideña", "Triángulo Musical", "Pandereta", "Cencerro"],
    correctIndex: 0,
    respuestasValidas: ["campana navideña", "campana", "las campanas", "campanas"]
  },
  {
    ronda: 9,
    caso: "Árbol Decorado Desaparecido",
    pistas: [
      "Especie perenne de hojas aciculares y perfume a resina de montaña.",
      "Soporta cientos de luces LED titilantes y bolas de cristal.",
      "Bajo sus ramas bajas suelen amontonarse los paquetes de regalos."
    ],
    opciones: ["Árbol de Navidad", "Palmera de Vice City", "Roble Milenario", "Cactus Festivo"],
    correctIndex: 0,
    respuestasValidas: ["arbol de navidad", "el arbol", "pino navideño", "arbol"]
  },
  {
    ronda: 10,
    caso: "Mineral Falso Sospechoso",
    pistas: [
      "Tiene textura rugosa y apariencia de roca negra procedente de una mina.",
      "En realidad está compuesto de azúcar endurecido y tinte comestible.",
      "Se entrega en un saco a los niños traviesos para darles un escarmiento."
    ],
    opciones: ["Carbón Dulce", "Regaliz Negro", "Piedra Pómez", "Turrón Quemado"],
    correctIndex: 0,
    respuestasValidas: ["carbon dulce", "carbon", "el carbon"]
  },
  {
    ronda: 11,
    caso: "Operario de Taller Diminuto",
    pistas: [
      "Estatura baja, orejas puntiagudas y botines con cascabel en la punta.",
      "Viste chaleco verde y delantal de cuero para trabajar la madera.",
      "Pasa el año entero martilleando juguetes en la fábrica del Ártico."
    ],
    opciones: ["Elfo de Navidad", "Gnomo de Jardín", "Pitufo Festivo", "Duende Travieso"],
    correctIndex: 0,
    respuestasValidas: ["elfo de navidad", "elfo", "los elfos", "duende navideño"]
  },
  {
    ronda: 12,
    caso: "Esfera de Vidrio Mágica",
    pistas: [
      "Domo transparente sellado montado sobre una peana de madera noble.",
      "En su interior alberga un pueblecito en miniatura sumido en calma.",
      "Basta con agitarla boca abajo para provocar una tempestad de copos blancos."
    ],
    opciones: ["Bola de Nieve", "Globo de Fiesta", "Canica Gigante", "Reloj de Cristal"],
    correctIndex: 0,
    respuestasValidas: ["bola de nieve", "esfera de nieve", "la bola de nieve"]
  },
  {
    ronda: 13,
    caso: "Tronco Mágico Sospechoso",
    pistas: [
      "Tronco de leña con barretina roja catalana y dos patas de madera.",
      "Los niños lo tapan con una manta y lo alimentan con cáscaras de naranja.",
      "Se le golpea con un bastón mientras se canta para que defeque golosinas."
    ],
    opciones: ["Tió de Nadal", "Piñata Mexicana", "Tronco de Chimenea", "Muñeco de Madera"],
    correctIndex: 0,
    respuestasValidas: ["tio de nadal", "caga tio", "el tio de nadal", "tio nadal"]
  },
  {
    ronda: 14,
    caso: "Crimen del 28 de Diciembre",
    pistas: [
      "Fecha marcada por bromas telefónicas y noticias insólitas en prensa.",
      "El arma del delito es un monigote de papel blanco recortado.",
      "Se pega sigilosamente en la espalda de la víctima sin que se dé cuenta."
    ],
    opciones: ["Día de los Inocentes", "Noche de Brujas", "Carnaval de Leonida", "April Fools"],
    correctIndex: 0,
    respuestasValidas: ["dia de los inocentes", "los inocentes", "santos inocentes"]
  },
  {
    ronda: 15,
    caso: "Prenda Estrambótica Textil",
    pistas: [
      "Prenda de punto grueso tejida con lana excesivamente calurosa.",
      "Estampados chillones con renos bordados, cascabeles o luces intermitentes.",
      "En todo el mundo se celebran concursos para coronar al modelo más feo."
    ],
    opciones: ["Jersey Navideño Feo", "Chaleco de Lana", "Poncho de Neón", "Bufanda Gigante"],
    correctIndex: 0,
    respuestasValidas: ["jersey navideño feo", "jersey navideño", "ugly sweater", "sueter navideño"]
  },
  {
    ronda: 16,
    caso: "Dulce de Harina y Manteca",
    pistas: [
      "Especialidad andaluza nacida en Estepa a base de harina tostada y almendra.",
      "Se presenta envuelto herméticamente en un fino papel de seda blanco.",
      "Los veteranos recomiendan apretarlo con el puño antes de abrir para no romperlo."
    ],
    opciones: ["El Polvorón", "El Mazapán", "La Rosquilla", "El Mantecado"],
    correctIndex: 0,
    respuestasValidas: ["el polvoron", "polvoron", "mantecado"]
  },
  {
    ronda: 17,
    caso: "Contenedor de Botín Legendario",
    pistas: [
      "Animal andino de papel maché con tonos púrpuras, azules y celestes.",
      "Cae en paracaídas sobre los tejados de la isla de Battle Royale.",
      "Al abrirla estalla en botiquines, pociones de escudo y munición dorada."
    ],
    opciones: ["Llama de Fortnite", "Caja Fuerte Vice", "Cofre del Tesoro", "Drop Militar"],
    correctIndex: 0,
    respuestasValidas: ["llama de fortnite", "llama de suministro", "la llama", "llama"]
  },
  {
    ronda: 18,
    caso: "Demonio Alpino Cornudo",
    pistas: [
      "Criatura legendaria de los bosques alpinos con pelaje oscuro y pezuñas hendidas.",
      "Hace sonar pesadas cadenas de hierro y porta un fajo de varas de abedul.",
      "Persigue a los niños desobedientes en la noche del 5 de diciembre."
    ],
    opciones: ["Krampus", "El Grinch", "Hombre del Saco", "Gárgola Nocturna"],
    correctIndex: 0,
    respuestasValidas: ["krampus", "el krampus"]
  },
  {
    ronda: 19,
    caso: "Artificio Festivo Británico",
    pistas: [
      "Cilindro de cartón envuelto en papel de regalo con forma de caramelo gigante.",
      "Dos personas agarran de cada extremo y tiran con fuerza hasta que parte.",
      "Produce un chasquido detonante y libera una corona de papel, un chiste y un regalo."
    ],
    opciones: ["Christmas Cracker", "Bengala de Fiesta", "Petardo de Feria", "Tubo de Humo"],
    correctIndex: 0,
    respuestasValidas: ["christmas cracker", "cracker", "el cracker"]
  },
  {
    ronda: 20,
    caso: "Bebida Espesa con Nuez Moscada",
    pistas: [
      "Pócima láctea cremosa servida en tazas de cristal esmerilado.",
      "Preparada con leche fresca, yemas batidas, canela y ralladura aromática.",
      "Conocida popularmente en Norteamérica como 'Eggnog' durante las fiestas."
    ],
    opciones: ["Ponche de Huevo", "Chocolate Caliente", "Batido de Menta", "Café Irlandés"],
    correctIndex: 0,
    respuestasValidas: ["ponche de huevo", "eggnog", "el ponche de huevo"]
  },
  {
    ronda: 21,
    caso: "Instrumento Rústico de Barro",
    pistas: [
      "Cuerpo de cerámica esmaltada con una membrana de piel tirante.",
      "Lleva una caña fina en el centro que se frota rítmicamente con la mano húmeda.",
      "Genera un sonido ronco y vibrante imprescindible en villancicos flamencos."
    ],
    opciones: ["La Zambomba", "La Pandereta", "El Almirez", "El Triángulo"],
    correctIndex: 0,
    respuestasValidas: ["la zambomba", "zambomba", "zambombas"]
  },
  {
    ronda: 22,
    caso: "Figura Traviesa del Pesebre",
    pistas: [
      "Personaje tradicional del Belén con barretina catalana y faja roja.",
      "Se oculta intencionadamente detrás de pajares o matas lejos del portal.",
      "Aparece agachado realizando sus necesidades fisiológicas para abonar la tierra."
    ],
    opciones: ["El Caganer", "El Pastorcillo", "El Posadero", "El Paje Real"],
    correctIndex: 0,
    respuestasValidas: ["el caganer", "caganer"]
  },
  {
    ronda: 23,
    caso: "Sorteo Millonario de San Ildefonso",
    pistas: [
      "Acontecimiento multitudinario que paraliza España la mañana del 22 de diciembre.",
      "Dos grandes bombos dorados extraen bolas de madera con números y premios.",
      "Todo el país espera ansioso escuchar el cántico de 'Cuatrocientos mil euros'."
    ],
    opciones: ["Lotería de Navidad", "Sorteo del Niño", "Euromillones", "La Primitiva"],
    correctIndex: 0,
    respuestasValidas: ["loteria de navidad", "la loteria", "el gordo", "loteria"]
  },
  {
    ronda: 24,
    caso: "Cuartel General del Hielo",
    pistas: [
      "Punto más septentrional de la superficie terrestre en medio del océano helado.",
      "Aquí la noche dura seis meses y las auroras boreales iluminan los cielos.",
      "Alberga las pistas de aterrizaje y hangares secretos donde se carga el trineo."
    ],
    opciones: ["El Polo Norte", "La Antártida", "Groenlandia", "Siberia"],
    correctIndex: 0,
    respuestasValidas: ["el polo norte", "polo norte", "north pole"]
  },
  {
    ronda: 25,
    caso: "Monarca de Barba Blanca y Oro",
    pistas: [
      "El más veterano de los tres sabios de oriente que siguieron la estrella.",
      "Viste capa con ribetes de armiño y corona de oro labrado.",
      "Presentó al infante una urna de oro fino en homenaje a su linaje real."
    ],
    opciones: ["Rey Melchor", "Rey Gaspar", "Rey Baltasar", "Emperador César"],
    correctIndex: 0,
    respuestasValidas: ["rey melchor", "melchor", "el rey melchor"]
  }
];

class MinigameGrinchHeist {
  constructor(state, onVictoryCallback) {
    this.state = state;
    this.onVictoryCallback = onVictoryCallback;

    this.cases = GRINCH_CASES;
    this.totalRounds = this.cases.length; // 25
    this.currentRoundIdx = 0;
    this.phase = 'idle';

    // Player stats: username -> { score, times: [], totalTime, avgTime, fastestTime, speedBonusTotal, totalPoints }
    this.playerStats = {};
    this.roundAcertantes = new Set();

    // Timing
    this.roundTimer = null;
    this.timeLeft = 15;
    this.totalWindow = 15;
    this.roundStartTime = 0;

    // Progressive Clue Timers
    this.clueTimers = [];

    // Bot Pool
    this.botNames = [
      'LeonidaPro', 'ViceCityElf', 'FortniteKing', 'NavidadGamer',
      'RudolphSpeed', 'TwitchChallenger', 'SantaSniper', 'GrinchHacker'
    ];

    this.cacheDOM();
  }

  cacheDOM() {
    this.roundBadge = document.getElementById('m4-round-badge');
    this.phaseBadge = document.getElementById('m4-phase-badge');
    this.caseTitleEl = document.getElementById('m4-case-title');
    this.clue1El = document.getElementById('m4-clue-1');
    this.clue2El = document.getElementById('m4-clue-2');
    this.clue3El = document.getElementById('m4-clue-3');
    this.statusBannerEl = document.getElementById('m4-status-banner');
    this.btnStartRound = document.getElementById('m4-btn-start-round');

    // Circular Timer
    this.circleProgress = document.getElementById('m4-timer-circle');
    this.timerText = document.getElementById('m4-timer-text');
    this.circleCircumference = 2 * Math.PI * 48;

    // 4 Comic Option Buttons
    this.optionBtns = [
      document.getElementById('m4-opt-0'),
      document.getElementById('m4-opt-1'),
      document.getElementById('m4-opt-2'),
      document.getElementById('m4-opt-3')
    ];

    // Leaderboard
    this.leaderboardList = document.getElementById('m4-leaderboard-list');
    this.totalPlayersPill = document.getElementById('m4-total-players');
    this.btnResetGame = document.getElementById('m4-btn-reset');

    // Chat / Input Dock
    this.chatFeed = document.getElementById('m4-chat-feed');
    this.inputUser = document.getElementById('m4-input-user');
    this.inputAnswer = document.getElementById('m4-input-answer');
    this.btnSend = document.getElementById('m4-btn-send');
    this.btnSimBots = document.getElementById('m4-btn-sim-bots');

    // Bind Option Clicks
    this.optionBtns.forEach((btn, idx) => {
      if (btn) {
        btn.onclick = (e) => {
          e.preventDefault();
          if (this.phase !== 'answering') return;
          const currentCase = this.cases[this.currentRoundIdx];
          const choiceText = currentCase.opciones[idx];
          const username = (this.inputUser && this.inputUser.value.trim()) || 'Tú (Streamer)';
          const speed = Math.max(0.1, parseFloat(((Date.now() - this.roundStartTime) / 1000).toFixed(2)));
          this.submitAnswer(username, choiceText, speed);
        };
      }
    });

    // Bind Chat Input
    if (this.btnSend && this.inputAnswer) {
      const submitAction = () => {
        const username = (this.inputUser && this.inputUser.value.trim()) || 'Tú (Streamer)';
        const text = this.inputAnswer.value.trim();
        if (text) {
          const speed = Math.max(0.1, parseFloat(((Date.now() - this.roundStartTime) / 1000).toFixed(2)));
          this.submitAnswer(username, text, speed);
          this.inputAnswer.value = '';
          this.inputAnswer.focus();
        }
      };

      this.btnSend.onclick = (e) => {
        e.preventDefault();
        submitAction();
      };

      this.inputAnswer.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          submitAction();
        }
      };
    }

    if (this.btnResetGame) {
      this.btnResetGame.onclick = (e) => {
        e.preventDefault();
        audio.playClick();
        this.startNewGame();
      };
    }

    if (this.btnSimBots) {
      this.btnSimBots.onclick = (e) => {
        e.preventDefault();
        audio.playClick();
        this.triggerSimulatedChatAnswers();
      };
    }

    // Connect to global Twitch Chat Bridge
    twitchChat.initDOM();
    twitchChat.onValidAnswer((displayName, text, userColor, elapsedSec) => {
      if (this.phase === 'answering') {
        const speed = elapsedSec || Math.max(0.1, parseFloat(((Date.now() - this.roundStartTime) / 1000).toFixed(2)));
        this.submitAnswer(displayName, text, speed);
      }
    });
  }

  normalizeText(str) {
    if (!str) return '';
    return str
      .toString()
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]/g, "");
  }

  startNewGame() {
    this.currentRoundIdx = 0;
    this.playerStats = {};
    this.roundAcertantes.clear();
    this.clearTimers();

    if (this.chatFeed) {
      this.chatFeed.innerHTML = '<div class="chat-log-msg system">⭐ ¡Día 4 en marcha! 25 casos del Atraco del Grinch. Pulsa "▶ ¡EMPEZAR RONDA 1!" para iniciar la radio policial.</div>';
    }

    this.renderLeaderboard();
    this.prepareRound(0);
  }

  prepareRound(idx) {
    this.currentRoundIdx = idx;
    this.phase = 'waiting';
    this.roundAcertantes.clear();
    this.timeLeft = 15;
    this.totalWindow = 15;
    this.clearTimers();

    const c = this.cases[idx];

    if (this.roundBadge) {
      this.roundBadge.textContent = `RONDA ${idx + 1} / ${this.totalRounds}`;
    }
    if (this.phaseBadge) {
      this.phaseBadge.textContent = `⏸️ ESPERANDO INICIO (CASO ${idx + 1})`;
      this.phaseBadge.className = 'karaoke-phase-tag phase-break';
    }
    if (this.caseTitleEl) {
      this.caseTitleEl.innerHTML = `🚨 CASO #${idx + 1}: <span style="color: var(--fn-yellow);">${c.caso.toUpperCase()}</span>`;
    }

    // Reset Clue Boxes
    if (this.clue1El) {
      this.clue1El.innerHTML = `<strong>Pista 1:</strong> <em>"Transmisión lista. Esperando inicio de ronda..."</em>`;
      this.clue1El.className = 'police-clue-item clue-pending';
    }
    if (this.clue2El) {
      this.clue2El.innerHTML = `<strong>Pista 2:</strong> <em>[Bloqueada hasta los 4s]</em>`;
      this.clue2El.className = 'police-clue-item clue-locked';
    }
    if (this.clue3El) {
      this.clue3El.innerHTML = `<strong>Pista 3:</strong> <em>[Bloqueada hasta los 8s]</em>`;
      this.clue3El.className = 'police-clue-item clue-locked';
    }

    // Render Option Buttons
    this.optionBtns.forEach((btn, i) => {
      if (btn) {
        btn.disabled = true;
        btn.className = `fn-btn answer-btn opt-style-${i}`;
        const label = btn.querySelector('.btn-answer-text');
        if (label) label.textContent = c.opciones[i];
      }
    });

    if (this.statusBannerEl) {
      this.statusBannerEl.innerHTML = `<span>👉</span> Pulsa "<strong>▶ ¡EMPEZAR RONDA ${idx + 1} / ${this.totalRounds}!</strong>" para activar el escáner de radio y los botones de sospechosos.`;
      this.statusBannerEl.className = 'karaoke-status-banner status-waiting';
    }

    this.updateCircleProgress(15, 15);

    if (this.btnStartRound) {
      this.btnStartRound.style.display = 'inline-flex';
      this.btnStartRound.innerHTML = `<span>▶</span> ¡EMPEZAR RONDA ${idx + 1} / ${this.totalRounds} (15s)!`;
      this.btnStartRound.onclick = (e) => {
        if (e) e.preventDefault();
        audio.playClick();
        this.startCurrentRound();
      };
    }

    if (this.inputAnswer) this.inputAnswer.disabled = true;
    if (this.btnSend) this.btnSend.disabled = true;
    if (this.btnSimBots) this.btnSimBots.disabled = true;
  }

  startCurrentRound() {
    this.phase = 'answering';
    this.roundAcertantes.clear();
    this.timeLeft = 15;
    this.totalWindow = 15;
    this.roundStartTime = Date.now();

    const c = this.cases[this.currentRoundIdx];

    if (this.btnStartRound) {
      this.btnStartRound.style.display = 'none';
    }

    // Enable option buttons
    this.optionBtns.forEach(btn => {
      if (btn) btn.disabled = false;
    });

    if (this.inputAnswer) {
      this.inputAnswer.disabled = false;
      this.inputAnswer.value = '';
      this.inputAnswer.focus();
    }
    if (this.btnSend) this.btnSend.disabled = false;
    if (this.btnSimBots) this.btnSimBots.disabled = false;

    if (this.phaseBadge) {
      this.phaseBadge.textContent = `⚡ TIEMPO PARA RESPONDER (15s)`;
      this.phaseBadge.className = 'karaoke-phase-tag phase-active';
    }
    if (this.statusBannerEl) {
      this.statusBannerEl.innerHTML = `<span>📡</span> ¡Transmisión en directo! Escucha las pistas y pulsa la opción correcta o escríbela en el chat.`;
      this.statusBannerEl.className = 'karaoke-status-banner status-waiting';
    }

    // Trigger Clue 1 immediately
    if (this.clue1El) {
      this.clue1El.innerHTML = `<strong>Pista 1:</strong> "${c.pistas[0]}"`;
      this.clue1El.className = 'police-clue-item clue-revealed';
      audio.playTone(440, 'triangle', 0.08, 0, 0.3);
    }

    // Schedule Progressive Clue 2 at 4 seconds
    const t2 = setTimeout(() => {
      if (this.phase === 'answering' && this.clue2El) {
        this.clue2El.innerHTML = `<strong>Pista 2:</strong> "${c.pistas[1]}"`;
        this.clue2El.className = 'police-clue-item clue-revealed';
        audio.playTone(550, 'triangle', 0.08, 0, 0.35);
      }
    }, 4000);

    // Schedule Progressive Clue 3 at 8 seconds
    const t3 = setTimeout(() => {
      if (this.phase === 'answering' && this.clue3El) {
        this.clue3El.innerHTML = `<strong>Pista 3:</strong> "${c.pistas[2]}"`;
        this.clue3El.className = 'police-clue-item clue-revealed';
        audio.playTone(660, 'triangle', 0.1, 0, 0.4);
      }
    }, 8000);

    this.clueTimers.push(t2, t3);

    // Sync Twitch Chat WebSocket with both exact option name and valid aliases
    const allValidAnswers = [
      c.opciones[c.correctIndex],
      ...c.respuestasValidas
    ];
    twitchChat.startRound(allValidAnswers);

    this.runAnswerTimer();
  }

  runAnswerTimer() {
    this.clearTimers();
    this.updateCircleProgress(this.timeLeft, this.totalWindow);

    this.roundTimer = setInterval(() => {
      this.timeLeft -= 0.1;
      if (this.timeLeft <= 0) {
        this.timeLeft = 0;
        this.updateCircleProgress(0, this.totalWindow);
        this.clearTimers();
        this.finishAnswerWindow();
      } else {
        this.updateCircleProgress(this.timeLeft, this.totalWindow);
      }
    }, 100);
  }

  updateCircleProgress(current, total) {
    const fraction = Math.max(0, current / total);
    const offset = this.circleCircumference * (1 - fraction);

    if (this.circleProgress) {
      this.circleProgress.style.strokeDasharray = `${this.circleCircumference}`;
      this.circleProgress.style.strokeDashoffset = `${offset}`;

      if (fraction > 0.4) {
        this.circleProgress.style.stroke = 'var(--gta-cyan)';
      } else if (fraction > 0.2) {
        this.circleProgress.style.stroke = 'var(--fn-yellow)';
      } else {
        this.circleProgress.style.stroke = 'var(--xmas-red)';
      }
    }

    if (this.timerText) {
      this.timerText.textContent = `${Math.ceil(current)}s`;
    }
  }

  submitAnswer(username, text, elapsedSec = null) {
    if (this.phase !== 'answering') return;
    if (!username || !text) return;

    const speed = elapsedSec !== null
      ? elapsedSec
      : Math.max(0.1, parseFloat(((Date.now() - this.roundStartTime) / 1000).toFixed(2)));

    const c = this.cases[this.currentRoundIdx];
    const normText = this.normalizeText(text);

    const isCorrectOption = normText === this.normalizeText(c.opciones[c.correctIndex]);
    const isCorrectAlias = c.respuestasValidas.some(r => this.normalizeText(r) === normText);
    const isCorrect = isCorrectOption || isCorrectAlias;

    if (isCorrect) {
      if (this.roundAcertantes.has(username)) return;
      this.roundAcertantes.add(username);

      if (!this.playerStats[username]) {
        this.playerStats[username] = {
          username,
          score: 0,
          times: [],
          totalTime: 0,
          avgTime: 0,
          fastestTime: 99,
          speedBonusTotal: 0,
          totalPoints: 0
        };
      }

      const p = this.playerStats[username];
      p.score += 1;
      p.times.push(speed);
      p.totalTime += speed;
      p.avgTime = parseFloat((p.totalTime / p.score).toFixed(2));
      p.fastestTime = Math.min(p.fastestTime, speed);

      // Speed bonus: up to 150 points for lightning-fast reactions
      const bonus = Math.max(0, Math.round((15 - speed) * 10));
      p.speedBonusTotal += bonus;
      p.totalPoints = (p.score * 1000) + p.speedBonusTotal;

      this.appendChatLog(username, text, true, speed);
      this.renderLeaderboard();

      if (this.statusBannerEl) {
        const count = this.roundAcertantes.size;
        this.statusBannerEl.innerHTML = `<span>🎯</span> ¡${count} acertantes! <strong>${username}</strong> identificó al sospechoso en <strong>${speed}s</strong>.`;
      }
    } else {
      this.appendChatLog(username, text, false, speed);
    }
  }

  appendChatLog(username, text, isCorrect, speed) {
    if (!this.chatFeed) return;
    const msg = document.createElement('div');
    msg.className = `chat-log-msg ${isCorrect ? 'correct' : 'wrong'}`;
    msg.innerHTML = `
      <span class="user-badge">${username}:</span>
      <span class="text-body">${text}</span>
      ${isCorrect ? `<span class="score-tag">+1 pto ⚡ ${speed}s</span>` : ''}
    `;
    this.chatFeed.appendChild(msg);
    this.chatFeed.scrollTop = this.chatFeed.scrollHeight;
  }

  finishAnswerWindow() {
    this.phase = 'summary';
    this.clearTimers();
    twitchChat.endRound();

    const c = this.cases[this.currentRoundIdx];

    // Disable buttons
    this.optionBtns.forEach((btn, idx) => {
      if (btn) {
        btn.disabled = true;
        if (idx === c.correctIndex) {
          btn.classList.add('correct-choice-highlight');
        } else {
          btn.classList.add('wrong-choice-faded');
        }
      }
    });

    if (this.inputAnswer) this.inputAnswer.disabled = true;
    if (this.btnSend) this.btnSend.disabled = true;
    if (this.btnSimBots) this.btnSimBots.disabled = true;

    // Reveal full clues
    if (this.clue2El && !this.clue2El.classList.contains('clue-revealed')) {
      this.clue2El.innerHTML = `<strong>Pista 2:</strong> "${c.pistas[1]}"`;
      this.clue2El.className = 'police-clue-item clue-revealed';
    }
    if (this.clue3El && !this.clue3El.classList.contains('clue-revealed')) {
      this.clue3El.innerHTML = `<strong>Pista 3:</strong> "${c.pistas[2]}"`;
      this.clue3El.className = 'police-clue-item clue-revealed';
    }

    if (this.phaseBadge) {
      this.phaseBadge.textContent = `🛑 CASO CERRADO • RECUENTO`;
      this.phaseBadge.className = 'karaoke-phase-tag phase-break';
    }

    const winnerCount = this.roundAcertantes.size;
    const answerName = c.opciones[c.correctIndex];

    if (winnerCount > 0) {
      audio.playCorrect();
      if (this.statusBannerEl) {
        this.statusBannerEl.innerHTML = `<span>🎉</span> ¡${winnerCount} descubrieron a "<strong>${answerName.toUpperCase()}</strong>"! Puntos y velocidad sumados.`;
        this.statusBannerEl.className = 'karaoke-status-banner status-won';
      }
    } else {
      audio.playWrong();
      if (this.statusBannerEl) {
        this.statusBannerEl.innerHTML = `<span>❌</span> El sospechoso huyó. Era: "<strong>${answerName.toUpperCase()}</strong>".`;
        this.statusBannerEl.className = 'karaoke-status-banner status-none';
      }
    }

    this.renderLeaderboard();

    // Prepare next case or finish 25 rounds
    if (this.currentRoundIdx + 1 < this.totalRounds) {
      const nextIdx = this.currentRoundIdx + 1;
      if (this.btnStartRound) {
        this.btnStartRound.style.display = 'inline-flex';
        this.btnStartRound.innerHTML = `<span>▶</span> ¡EMPEZAR RONDA ${nextIdx + 1} / ${this.totalRounds} (15s)!`;
        this.btnStartRound.onclick = (e) => {
          if (e) e.preventDefault();
          audio.playClick();
          this.prepareRound(nextIdx);
          this.startCurrentRound();
        };
      }
    } else {
      setTimeout(() => {
        this.finishGame();
      }, 1600);
    }
  }

  renderLeaderboard() {
    if (!this.leaderboardList) return;
    this.leaderboardList.innerHTML = '';

    const players = Object.values(this.playerStats);

    // Official Sorting: 1st by hits, 2nd by speed (lowest avgTime)
    players.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.avgTime !== b.avgTime) return a.avgTime - b.avgTime;
      return a.fastestTime - b.fastestTime;
    });

    if (this.totalPlayersPill) {
      this.totalPlayersPill.textContent = `${players.length} agentes`;
    }

    const top5 = players.slice(0, 5);

    if (top5.length === 0) {
      this.leaderboardList.innerHTML = `
        <div class="leaderboard-empty">
          <span>🚨</span>
          <p>Aún no hay sospechosos capturados. ¡Responde rápido para liderar el Top 5!</p>
        </div>
      `;
      return;
    }

    const medals = ['👑', '🥈', '🥉', '4º', '5º'];
    const rankClasses = ['rank-first', 'rank-second', 'rank-third', 'rank-other', 'rank-other'];

    top5.forEach((p, idx) => {
      const item = document.createElement('div');
      item.className = `leaderboard-item ${rankClasses[idx]}`;
      item.innerHTML = `
        <div class="lb-left">
          <span class="lb-medal">${medals[idx]}</span>
          <span class="lb-username">${p.username}</span>
        </div>
        <div class="lb-right" style="display: flex; gap: 8px; align-items: center;">
          <span class="lb-points" title="Casos Resueltos">${p.score}/25</span>
          <span class="lb-speed" style="font-size: 0.78rem; color: var(--gta-cyan); font-weight: 700;">⚡ ${p.avgTime}s</span>
          <span class="lb-badge" style="font-size: 0.72rem; background: rgba(255,230,0,0.2); padding: 2px 6px; border-radius: 4px; color: var(--fn-yellow);">${p.totalPoints} pts</span>
        </div>
      `;
      this.leaderboardList.appendChild(item);
    });
  }

  finishGame() {
    this.phase = 'finished';
    this.clearTimers();
    twitchChat.endRound();

    const players = Object.values(this.playerStats).sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.avgTime - b.avgTime;
    });

    let winner = 'Tú (Streamer)';
    let score = 0;
    let avgSpeed = 0;

    if (players.length > 0) {
      winner = players[0].username;
      score = players[0].score;
      avgSpeed = players[0].avgTime;
    }

    this.state.hasWonMinigame = true;
    this.state.spinsAvailable = 1;
    this.state.minigame4Winner = winner;

    confetti.blast(200);
    audio.playWinFanfare();

    if (this.onVictoryCallback) {
      this.onVictoryCallback({
        winner,
        score,
        avgSpeed,
        gameName: 'Atraco del Grinch'
      });
    }
  }

  triggerSimulatedChatAnswers() {
    if (this.phase !== 'answering') return;
    const c = this.cases[this.currentRoundIdx];

    const count = 2 + Math.floor(Math.random() * 3);
    const chosenBots = [...this.botNames].sort(() => 0.5 - Math.random()).slice(0, count);

    chosenBots.forEach((bot, index) => {
      const delayMs = (index + 1) * (1100 + Math.random() * 2200);
      setTimeout(() => {
        if (this.phase === 'answering') {
          const isCorrect = Math.random() > 0.18;
          const answerText = isCorrect ? c.opciones[c.correctIndex] : 'Sospechoso X';
          const speed = parseFloat((delayMs / 1000).toFixed(2));
          this.submitAnswer(bot, answerText, speed);
        }
      }, delayMs);
    });
  }

  stopTimer() {
    this.clearTimers();
    twitchChat.endRound();
    this.clueTimers.forEach(t => clearTimeout(t));
    this.clueTimers = [];
    if (this.inputAnswer) this.inputAnswer.disabled = true;
    if (this.btnSend) this.btnSend.disabled = true;
    if (this.btnSimBots) this.btnSimBots.disabled = true;
    this.optionBtns.forEach(btn => {
      if (btn) btn.disabled = true;
    });
  }

  clearTimers() {
    if (this.roundTimer) {
      clearInterval(this.roundTimer);
      this.roundTimer = null;
    }
    this.clueTimers.forEach(t => clearTimeout(t));
    this.clueTimers = [];
  }
}


// ==========================================
// MODULE: js/modules/minigame5.js
// ==========================================
/**
 * Ari-Navidad Minigame 5 (Día 5): Twitch Showdown - Anagrama de Vice City
 * 25 rondas de anagramas navideños en cubos de neón animados,
 * botón para comenzar cada ronda, soporte para chat de Twitch con WebSockets,
 * y clasificación oficial según el más rápido y el que más acierte.
 */





const ANAGRAM_WORDS = [
  {
    ronda: 1,
    letrasDesordenadas: ["R", "E", "O", "N"],
    solucion: "RENO",
    longitud: "4 Letras",
    pista: "Cuadrúpedo volador con astas mágicas del Polo Norte",
    alias: ["el reno", "renos"]
  },
  {
    ronda: 2,
    letrasDesordenadas: ["N", "E", "I", "V", "E"],
    solucion: "NIEVE",
    longitud: "5 Letras",
    pista: "Manto helado blanco que cae sobre los rascacielos",
    alias: ["la nieve"]
  },
  {
    ronda: 3,
    letrasDesordenadas: ["T", "R", "N", "I", "O", "E"],
    solucion: "TRINEO",
    longitud: "6 Letras",
    pista: "Vehículo rojo volador que surca las nubes en Nochebuena",
    alias: ["el trineo"]
  },
  {
    ronda: 4,
    letrasDesordenadas: ["T", "U", "O", "R", "N", "R"],
    solucion: "TURRON",
    longitud: "6 Letras",
    pista: "Dulce navideño de almendra, miel y clara de huevo",
    alias: ["el turron", "turrón"]
  },
  {
    ronda: 5,
    letrasDesordenadas: ["R", "E", "G", "L", "A", "O"],
    solucion: "REGALO",
    longitud: "6 Letras",
    pista: "Paquete envuelto con cinta y lazo bajo el árbol",
    alias: ["el regalo", "regalos"]
  },
  {
    ronda: 6,
    letrasDesordenadas: ["C", "A", "N", "P", "M", "A", "A", "S"],
    solucion: "CAMPANAS",
    longitud: "8 Letras",
    pista: "Instrumentos de bronce que repican con júbilo navideño",
    alias: ["campana", "las campanas"]
  },
  {
    ronda: 7,
    letrasDesordenadas: ["E", "T", "L", "L", "R", "E", "S", "A"],
    solucion: "ESTRELLA",
    longitud: "8 Letras",
    pista: "Guía brillante de Belén colocada en la copa del abeto",
    alias: ["la estrella"]
  },
  {
    ronda: 8,
    letrasDesordenadas: ["M", "D", "A", "O", "G", "E", "R", "U"],
    solucion: "MUERDAGO",
    longitud: "8 Letras",
    pista: "Planta con bayas bajo la que manda la tradición besarse",
    alias: ["el muerdago", "muérdago"]
  },
  {
    ronda: 9,
    letrasDesordenadas: ["B", "A", "T", "O", "N", "S"],
    solucion: "BASTON",
    longitud: "6 Letras",
    pista: "Caramelo de menta rayado con curva de bastoncillo",
    alias: ["el baston", "bastón", "baston de caramelo"]
  },
  {
    ronda: 10,
    letrasDesordenadas: ["P", "O", "V", "O", "R", "O", "N", "L"],
    solucion: "POLVORON",
    longitud: "8 Letras",
    pista: "Dulce tradicional de canela que se deshace en la boca",
    alias: ["el polvoron", "polvorón"]
  },
  {
    ronda: 11,
    letrasDesordenadas: ["C", "I", "E", "A", "M", "N", "H", "E"],
    solucion: "CHIMENEA",
    longitud: "8 Letras",
    pista: "Conducto por donde descienden los regalos al calor del hogar",
    alias: ["la chimenea"]
  },
  {
    ronda: 12,
    letrasDesordenadas: ["B", "M", "Z", "A", "M", "O", "B", "A"],
    solucion: "ZAMBOMBA",
    longitud: "8 Letras",
    pista: "Instrumento típico que se frota con caña en villancicos",
    alias: ["la zambomba"]
  },
  {
    ronda: 13,
    letrasDesordenadas: ["B", "L", "E", "E", "N"],
    solucion: "BELEN",
    longitud: "5 Letras",
    pista: "Maqueta con el establo, pastorcillos y el pesebre",
    alias: ["el belen", "belén", "portal de belen"]
  },
  {
    ronda: 14,
    letrasDesordenadas: ["G", "I", "U", "N", "R", "A", "L", "D", "A"],
    solucion: "GUIRNALDA",
    longitud: "9 Letras",
    pista: "Corona o cinta festiva llena de luces y hojas verdes",
    alias: ["la guirnalda", "guirnaldas"]
  },
  {
    ronda: 15,
    letrasDesordenadas: ["A", "U", "I", "D", "A", "G", "L", "N", "O"],
    solucion: "AGUINALDO",
    longitud: "9 Letras",
    pista: "Regalo monetario que se pide cantando de puerta en puerta",
    alias: ["el aguinaldo"]
  },
  {
    ronda: 16,
    letrasDesordenadas: ["R", "S", "C", "O", "O", "N"],
    solucion: "ROSCON",
    longitud: "6 Letras",
    pista: "Bollo redondo de Reyes relleno de nata con rey o haba",
    alias: ["el roscon", "roscón", "roscon de reyes"]
  },
  {
    ronda: 17,
    letrasDesordenadas: ["P", "A", "P", "A", "N", "O", "E", "L"],
    solucion: "PAPANOEL",
    longitud: "8 Letras",
    pista: "El señor bondadoso de barba blanca y traje rojo",
    alias: ["papa noel", "santa claus", "santa"]
  },
  {
    ronda: 18,
    letrasDesordenadas: ["F", "O", "R", "T", "N", "I", "T", "E"],
    solucion: "FORTNITE",
    longitud: "8 Letras",
    pista: "El famoso Battle Royale donde se celebra el Winterfest",
    alias: ["juego fortnite"]
  },
  {
    ronda: 19,
    letrasDesordenadas: ["G", "A", "S", "P", "A", "R"],
    solucion: "GASPAR",
    longitud: "6 Letras",
    pista: "Rey mago de cabellos castaños que ofrece incienso",
    alias: ["rey gaspar", "el rey gaspar"]
  },
  {
    ronda: 20,
    letrasDesordenadas: ["B", "A", "L", "T", "A", "S", "A", "R"],
    solucion: "BALTASAR",
    longitud: "8 Letras",
    pista: "Rey mago sabio que entrega la preciada mirra aromática",
    alias: ["rey baltasar", "el rey baltasar"]
  },
  {
    ronda: 21,
    letrasDesordenadas: ["P", "A", "N", "D", "E", "R", "E", "T", "A"],
    solucion: "PANDERETA",
    longitud: "9 Letras",
    pista: "Aro con sonajas metálicas que se golpea al ritmo de villancicos",
    alias: ["la pandereta"]
  },
  {
    ronda: 22,
    letrasDesordenadas: ["N", "O", "C", "H", "E", "B", "U", "E", "N", "A"],
    solucion: "NOCHEBUENA",
    longitud: "10 Letras",
    pista: "Mágica cena del 24 de diciembre en familia",
    alias: ["la nochebuena"]
  },
  {
    ronda: 23,
    letrasDesordenadas: ["N", "O", "C", "H", "E", "V", "I", "E", "J", "A"],
    solucion: "NOCHEVIEJA",
    longitud: "10 Letras",
    pista: "Cena y fiesta del 31 de diciembre con las 12 uvas",
    alias: ["la nochevieja", "fin de año", "fin de ano"]
  },
  {
    ronda: 24,
    letrasDesordenadas: ["M", "A", "Z", "A", "P", "A", "N"],
    solucion: "MAZAPAN",
    longitud: "7 Letras",
    pista: "Delicada figurita horneada de almendra molida y azúcar",
    alias: ["el mazapan", "mazapán"]
  },
  {
    ronda: 25,
    letrasDesordenadas: ["V", "I", "C", "E", "C", "I", "T", "Y"],
    solucion: "VICECITY",
    longitud: "8 Letras",
    pista: "La metrópolis iluminada por neones y palmeras de Leonida",
    alias: ["vice city", "gta vice city", "leonida"]
  }
];

class MinigameTwitchShowdown {
  constructor(state, onVictoryCallback) {
    this.state = state;
    this.onVictoryCallback = onVictoryCallback;

    this.words = ANAGRAM_WORDS;
    this.totalRounds = this.words.length; // 25
    this.currentRoundIdx = 0;
    this.phase = 'idle';

    // Player stats: username -> { score, times: [], totalTime, avgTime, fastestTime, speedBonusTotal, totalPoints }
    this.playerStats = {};
    this.roundAcertantes = new Set();

    // Timing
    this.roundTimer = null;
    this.timeLeft = 15;
    this.totalWindow = 15;
    this.roundStartTime = 0;

    // Simulated Chat Bots
    this.botNames = [
      'LeonidaPro', 'ViceCityElf', 'FortniteKing', 'NavidadGamer',
      'RudolphSpeed', 'TwitchChallenger', 'SantaSniper', 'GrinchHacker'
    ];

    this.cacheDOM();
  }

  cacheDOM() {
    this.roundBadge = document.getElementById('m5-round-badge');
    this.phaseBadge = document.getElementById('m5-phase-badge');
    this.lengthPill = document.getElementById('m5-length-pill');
    this.tilesContainer = document.getElementById('m5-tiles-container');
    this.hintEl = document.getElementById('m5-hint-text');
    this.statusBannerEl = document.getElementById('m5-status-banner');
    this.btnStartRound = document.getElementById('m5-btn-start-round');

    // Circular Timer
    this.circleProgress = document.getElementById('m5-timer-circle');
    this.timerText = document.getElementById('m5-timer-text');
    this.circleCircumference = 2 * Math.PI * 48;

    // Leaderboard
    this.leaderboardList = document.getElementById('m5-leaderboard-list');
    this.totalPlayersPill = document.getElementById('m5-total-players');
    this.btnResetGame = document.getElementById('m5-btn-reset');

    // Chat / Input Dock
    this.chatFeed = document.getElementById('m5-chat-feed');
    this.inputUser = document.getElementById('m5-input-user');
    this.inputAnswer = document.getElementById('m5-input-answer');
    this.btnSend = document.getElementById('m5-btn-send');
    this.btnSimBots = document.getElementById('m5-btn-sim-bots');

    if (this.btnSend && this.inputAnswer) {
      const submitAction = () => {
        const username = (this.inputUser && this.inputUser.value.trim()) || 'Tú (Streamer)';
        const text = this.inputAnswer.value.trim();
        if (text) {
          const speed = Math.max(0.1, parseFloat(((Date.now() - this.roundStartTime) / 1000).toFixed(2)));
          this.submitAnswer(username, text, speed);
          this.inputAnswer.value = '';
          this.inputAnswer.focus();
        }
      };

      this.btnSend.onclick = (e) => {
        e.preventDefault();
        submitAction();
      };

      this.inputAnswer.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          submitAction();
        }
      };
    }

    if (this.btnResetGame) {
      this.btnResetGame.onclick = (e) => {
        e.preventDefault();
        audio.playClick();
        this.startNewGame();
      };
    }

    if (this.btnSimBots) {
      this.btnSimBots.onclick = (e) => {
        e.preventDefault();
        audio.playClick();
        this.triggerSimulatedChatAnswers();
      };
    }

    // Connect to global Twitch Chat Bridge
    twitchChat.initDOM();
    twitchChat.onValidAnswer((displayName, text, userColor, elapsedSec) => {
      if (this.phase === 'answering') {
        const speed = elapsedSec || Math.max(0.1, parseFloat(((Date.now() - this.roundStartTime) / 1000).toFixed(2)));
        this.submitAnswer(displayName, text, speed);
      }
    });
  }

  normalizeText(str) {
    if (!str) return '';
    return str
      .toString()
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]/g, "");
  }

  startNewGame() {
    this.currentRoundIdx = 0;
    this.playerStats = {};
    this.roundAcertantes.clear();
    this.clearTimers();

    if (this.chatFeed) {
      this.chatFeed.innerHTML = '<div class="chat-log-msg system">⭐ ¡Día 5 Showdown! 25 rondas de Anagramas de Neón. Pulsa "▶ ¡EMPEZAR RONDA 1!" para desordenar las letras.</div>';
    }

    this.renderLeaderboard();
    this.prepareRound(0);
  }

  prepareRound(idx) {
    this.currentRoundIdx = idx;
    this.phase = 'waiting';
    this.roundAcertantes.clear();
    this.timeLeft = 15;
    this.totalWindow = 15;
    this.clearTimers();

    const item = this.words[idx];

    if (this.roundBadge) {
      this.roundBadge.textContent = `RONDA ${idx + 1} / ${this.totalRounds}`;
    }
    if (this.phaseBadge) {
      this.phaseBadge.textContent = `⏸️ ESPERANDO INICIO (ANAGRAMA ${idx + 1})`;
      this.phaseBadge.className = 'karaoke-phase-tag phase-break';
    }
    if (this.lengthPill) {
      this.lengthPill.textContent = `🔤 ${item.longitud.toUpperCase()}`;
    }

    // Render scrambled tiles
    if (this.tilesContainer) {
      this.tilesContainer.innerHTML = '';
      item.letrasDesordenadas.forEach((letra) => {
        const tile = document.createElement('div');
        tile.className = 'anagram-neon-tile';
        tile.textContent = letra;
        this.tilesContainer.appendChild(tile);
      });
    }

    if (this.hintEl) {
      this.hintEl.innerHTML = `💡 <em>Pista:</em> ${item.pista}`;
    }

    if (this.statusBannerEl) {
      this.statusBannerEl.innerHTML = `<span>👉</span> Pulsa "<strong>▶ ¡EMPEZAR RONDA ${idx + 1} / ${this.totalRounds}!</strong>" para iniciar los 15s del Anagrama de Neón.`;
      this.statusBannerEl.className = 'karaoke-status-banner status-waiting';
    }

    this.updateCircleProgress(15, 15);

    if (this.btnStartRound) {
      this.btnStartRound.style.display = 'inline-flex';
      this.btnStartRound.innerHTML = `<span>▶</span> ¡EMPEZAR RONDA ${idx + 1} / ${this.totalRounds} (15s)!`;
      this.btnStartRound.onclick = (e) => {
        if (e) e.preventDefault();
        audio.playClick();
        this.startCurrentRound();
      };
    }

    if (this.inputAnswer) this.inputAnswer.disabled = true;
    if (this.btnSend) this.btnSend.disabled = true;
    if (this.btnSimBots) this.btnSimBots.disabled = true;
  }

  startCurrentRound() {
    this.phase = 'answering';
    this.roundAcertantes.clear();
    this.timeLeft = 15;
    this.totalWindow = 15;
    this.roundStartTime = Date.now();

    const item = this.words[this.currentRoundIdx];

    if (this.btnStartRound) {
      this.btnStartRound.style.display = 'none';
    }

    if (this.inputAnswer) {
      this.inputAnswer.disabled = false;
      this.inputAnswer.value = '';
      this.inputAnswer.focus();
    }
    if (this.btnSend) this.btnSend.disabled = false;
    if (this.btnSimBots) this.btnSimBots.disabled = false;

    if (this.phaseBadge) {
      this.phaseBadge.textContent = `⚡ TIEMPO PARA RESPONDER (15s)`;
      this.phaseBadge.className = 'karaoke-phase-tag phase-active';
    }
    if (this.statusBannerEl) {
      this.statusBannerEl.innerHTML = `<span>⏳</span> ¡15 segundos! Ordena mentalmente las letras y escribe la palabra en el chat.`;
      this.statusBannerEl.className = 'karaoke-status-banner status-waiting';
    }

    // Sync Twitch Chat WebSocket with solution and aliases
    const validTargets = [item.solucion, ...(item.alias || [])];
    twitchChat.startRound(validTargets);

    this.runAnswerTimer();
  }

  runAnswerTimer() {
    this.clearTimers();
    this.updateCircleProgress(this.timeLeft, this.totalWindow);

    this.roundTimer = setInterval(() => {
      this.timeLeft -= 0.1;
      if (this.timeLeft <= 0) {
        this.timeLeft = 0;
        this.updateCircleProgress(0, this.totalWindow);
        this.clearTimers();
        this.finishAnswerWindow();
      } else {
        this.updateCircleProgress(this.timeLeft, this.totalWindow);
      }
    }, 100);
  }

  updateCircleProgress(current, total) {
    const fraction = Math.max(0, current / total);
    const offset = this.circleCircumference * (1 - fraction);

    if (this.circleProgress) {
      this.circleProgress.style.strokeDasharray = `${this.circleCircumference}`;
      this.circleProgress.style.strokeDashoffset = `${offset}`;

      if (fraction > 0.4) {
        this.circleProgress.style.stroke = 'var(--gta-cyan)';
      } else if (fraction > 0.2) {
        this.circleProgress.style.stroke = 'var(--fn-yellow)';
      } else {
        this.circleProgress.style.stroke = 'var(--xmas-red)';
      }
    }

    if (this.timerText) {
      this.timerText.textContent = `${Math.ceil(current)}s`;
    }
  }

  submitAnswer(username, text, elapsedSec = null) {
    if (this.phase !== 'answering') return;
    if (!username || !text) return;

    const speed = elapsedSec !== null
      ? elapsedSec
      : Math.max(0.1, parseFloat(((Date.now() - this.roundStartTime) / 1000).toFixed(2)));

    const item = this.words[this.currentRoundIdx];
    const normText = this.normalizeText(text);

    const isMatch = normText === this.normalizeText(item.solucion) ||
      (item.alias && item.alias.some(a => this.normalizeText(a) === normText));

    if (isMatch) {
      if (this.roundAcertantes.has(username)) return;
      this.roundAcertantes.add(username);

      if (!this.playerStats[username]) {
        this.playerStats[username] = {
          username,
          score: 0,
          times: [],
          totalTime: 0,
          avgTime: 0,
          fastestTime: 99,
          speedBonusTotal: 0,
          totalPoints: 0
        };
      }

      const p = this.playerStats[username];
      p.score += 1;
      p.times.push(speed);
      p.totalTime += speed;
      p.avgTime = parseFloat((p.totalTime / p.score).toFixed(2));
      p.fastestTime = Math.min(p.fastestTime, speed);

      // Speed bonus: up to 150 points for fastest responses
      const bonus = Math.max(0, Math.round((15 - speed) * 10));
      p.speedBonusTotal += bonus;
      p.totalPoints = (p.score * 1000) + p.speedBonusTotal;

      this.appendChatLog(username, text, true, speed);
      this.renderLeaderboard();

      if (this.statusBannerEl) {
        const count = this.roundAcertantes.size;
        this.statusBannerEl.innerHTML = `<span>🎯</span> ¡${count} acertantes! <strong>${username}</strong> descifró el anagrama en <strong>${speed}s</strong>.`;
      }
    } else {
      this.appendChatLog(username, text, false, speed);
    }
  }

  appendChatLog(username, text, isCorrect, speed) {
    if (!this.chatFeed) return;
    const msg = document.createElement('div');
    msg.className = `chat-log-msg ${isCorrect ? 'correct' : 'wrong'}`;
    msg.innerHTML = `
      <span class="user-badge">${username}:</span>
      <span class="text-body">${text}</span>
      ${isCorrect ? `<span class="score-tag">+1 pto ⚡ ${speed}s</span>` : ''}
    `;
    this.chatFeed.appendChild(msg);
    this.chatFeed.scrollTop = this.chatFeed.scrollHeight;
  }

  finishAnswerWindow() {
    this.phase = 'summary';
    this.clearTimers();
    twitchChat.endRound();

    const item = this.words[this.currentRoundIdx];

    if (this.inputAnswer) this.inputAnswer.disabled = true;
    if (this.btnSend) this.btnSend.disabled = true;
    if (this.btnSimBots) this.btnSimBots.disabled = true;

    // Rearrange tiles in correct order with victory glow
    if (this.tilesContainer) {
      this.tilesContainer.innerHTML = '';
      const letters = item.solucion.split('');
      letters.forEach(l => {
        const tile = document.createElement('div');
        tile.className = 'anagram-neon-tile tile-solved';
        tile.textContent = l;
        this.tilesContainer.appendChild(tile);
      });
    }

    if (this.phaseBadge) {
      this.phaseBadge.textContent = `🛑 RONDA FINALIZADA • RECUENTO`;
      this.phaseBadge.className = 'karaoke-phase-tag phase-break';
    }

    const winnerCount = this.roundAcertantes.size;
    if (winnerCount > 0) {
      audio.playCorrect();
      if (this.statusBannerEl) {
        this.statusBannerEl.innerHTML = `<span>🎉</span> ¡${winnerCount} descubrieron "<strong>${item.solucion}</strong>"! Puntuación y velocidad actualizadas.`;
        this.statusBannerEl.className = 'karaoke-status-banner status-won';
      }
    } else {
      audio.playWrong();
      if (this.statusBannerEl) {
        this.statusBannerEl.innerHTML = `<span>❌</span> Se acabó el tiempo. La palabra oculta era: "<strong>${item.solucion}</strong>".`;
        this.statusBannerEl.className = 'karaoke-status-banner status-none';
      }
    }

    this.renderLeaderboard();

    // Prepare next round or finish 25 rounds
    if (this.currentRoundIdx + 1 < this.totalRounds) {
      const nextIdx = this.currentRoundIdx + 1;
      if (this.btnStartRound) {
        this.btnStartRound.style.display = 'inline-flex';
        this.btnStartRound.innerHTML = `<span>▶</span> ¡EMPEZAR RONDA ${nextIdx + 1} / ${this.totalRounds} (15s)!`;
        this.btnStartRound.onclick = (e) => {
          if (e) e.preventDefault();
          audio.playClick();
          this.prepareRound(nextIdx);
          this.startCurrentRound();
        };
      }
    } else {
      setTimeout(() => {
        this.finishGame();
      }, 1600);
    }
  }

  renderLeaderboard() {
    if (!this.leaderboardList) return;
    this.leaderboardList.innerHTML = '';

    const players = Object.values(this.playerStats);

    // Official Sorting: 1st by hits, 2nd by speed (lowest avgTime)
    players.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.avgTime !== b.avgTime) return a.avgTime - b.avgTime;
      return a.fastestTime - b.fastestTime;
    });

    if (this.totalPlayersPill) {
      this.totalPlayersPill.textContent = `${players.length} concursantes`;
    }

    const top5 = players.slice(0, 5);

    if (top5.length === 0) {
      this.leaderboardList.innerHTML = `
        <div class="leaderboard-empty">
          <span>🔤</span>
          <p>Aún no hay anagramas resueltos. ¡Escribe la palabra para entrar en el Top 5!</p>
        </div>
      `;
      return;
    }

    const medals = ['👑', '🥈', '🥉', '4º', '5º'];
    const rankClasses = ['rank-first', 'rank-second', 'rank-third', 'rank-other', 'rank-other'];

    top5.forEach((p, idx) => {
      const item = document.createElement('div');
      item.className = `leaderboard-item ${rankClasses[idx]}`;
      item.innerHTML = `
        <div class="lb-left">
          <span class="lb-medal">${medals[idx]}</span>
          <span class="lb-username">${p.username}</span>
        </div>
        <div class="lb-right" style="display: flex; gap: 8px; align-items: center;">
          <span class="lb-points" title="Palabras Descifradas">${p.score}/25</span>
          <span class="lb-speed" style="font-size: 0.78rem; color: var(--gta-cyan); font-weight: 700;">⚡ ${p.avgTime}s</span>
          <span class="lb-badge" style="font-size: 0.72rem; background: rgba(255,230,0,0.2); padding: 2px 6px; border-radius: 4px; color: var(--fn-yellow);">${p.totalPoints} pts</span>
        </div>
      `;
      this.leaderboardList.appendChild(item);
    });
  }

  finishGame() {
    this.phase = 'finished';
    this.clearTimers();
    twitchChat.endRound();

    const players = Object.values(this.playerStats).sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.avgTime - b.avgTime;
    });

    let winner = 'Tú (Streamer)';
    let score = 0;
    let avgSpeed = 0;

    if (players.length > 0) {
      winner = players[0].username;
      score = players[0].score;
      avgSpeed = players[0].avgTime;
    }

    this.state.hasWonMinigame = true;
    this.state.spinsAvailable = 1;
    this.state.minigame5Winner = winner;

    confetti.blast(200);
    audio.playWinFanfare();

    if (this.onVictoryCallback) {
      this.onVictoryCallback({
        winner,
        score,
        avgSpeed,
        gameName: 'Twitch Anagrama'
      });
    }
  }

  triggerSimulatedChatAnswers() {
    if (this.phase !== 'answering') return;
    const item = this.words[this.currentRoundIdx];

    const count = 2 + Math.floor(Math.random() * 3);
    const chosenBots = [...this.botNames].sort(() => 0.5 - Math.random()).slice(0, count);

    chosenBots.forEach((bot, index) => {
      const delayMs = (index + 1) * (1100 + Math.random() * 2200);
      setTimeout(() => {
        if (this.phase === 'answering') {
          const isCorrect = Math.random() > 0.15;
          const answerText = isCorrect ? item.solucion : 'PalabraErronea';
          const speed = parseFloat((delayMs / 1000).toFixed(2));
          this.submitAnswer(bot, answerText, speed);
        }
      }, delayMs);
    });
  }

  stopTimer() {
    this.clearTimers();
    twitchChat.endRound();
    if (this.inputAnswer) this.inputAnswer.disabled = true;
    if (this.btnSend) this.btnSend.disabled = true;
    if (this.btnSimBots) this.btnSimBots.disabled = true;
  }

  clearTimers() {
    if (this.roundTimer) {
      clearInterval(this.roundTimer);
      this.roundTimer = null;
    }
  }
}


// ==========================================
// MODULE: js/main.js
// ==========================================
/**
 * Ari-Navidad Application Entry Point
 * Coordinates global state, SPA views, Web Audio synthesizer, falling snow,
 * Minigames 1, 2, 3, 4 & 5 validation and Christmas Roulette mechanics.
 */
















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


})();
