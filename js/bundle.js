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
    if (this.audio && typeof this.audio.playWinFanfare === 'function') {
      this.audio.playWinFanfare();
    }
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
// MODULE: js/modules/games/game01-cancion.js
// ==========================================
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

class Game01AdivinaCancion extends BaseMinigame {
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


// ==========================================
// MODULE: js/modules/games/game02-karaoke.js
// ==========================================
/**
 * Minijuego 02: Karaoke Navideño Vice City (Chat-Powered Lyric Stage)
 * ---------------------------------------------------------------------------
 * Basado en las 20 canciones navideñas de canciones_navidad.txt.
 * - Las palabras escritas en #imarixu (sin comandos ! ni /) van rellenando
 *   palabras clave de la estrofa, subiendo el Combo y disparando focos/ondas
 *   en el escenario Canvas 60 FPS, hasta completar la palabra final oculta!
 */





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

class Game02KaraokeNavideno extends BaseMinigame {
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


// ==========================================
// MODULE: js/modules/games/game03-emoji.js
// ==========================================
/**
 * Minijuego 03: Winterfest Emoji Enigma (Chat Summoning & Pairing)
 * ---------------------------------------------------------------------------
 * - Cada palabra relevante escrita en #imarixu (sin comandos ! ni /) invoca
 *   un emoji/reliquia en la órbita del Canvas 60 FPS, enlaza pistas con el
 *   enigma central y desbloquea letras de la respuesta (+20 pts).
 * - Escribir la solución exacta resuelve el enigma (+100 pts + bonus rapidez).
 */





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

class Game03WinterfestEmoji extends BaseMinigame {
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


// ==========================================
// MODULE: js/modules/games/game04-grinch.js
// ==========================================
/**
 * Minijuego 04: El Gran Atraco del Grinch (Vault Heist en Canvas 60 FPS)
 * ---------------------------------------------------------------------------
 * - El chat de #imarixu coordina un atraco navideño con palabras normales
 *   (sin comandos ! ni /):
 *   * Palabras de BOTÍN/ABRIR (abrir, caja, botin, llave, oro, tesoro, regalo):
 *     fuerzan las cajas fuertes navideñas antes de que acabe el tiempo.
 *   * Palabras de SIGILO/ALARMA (sigilo, silencio, distraer, humo, apagar,
 *     cortar, sombra, hackear): reducen la alarma láser y desbloquean cierres.
 *   * Palabras de FUGA (turbo, trineo, fuga): aceleran el golpe con bonus.
 */





const G04_LOOT_WORDS = new Set([
  'abrir', 'caja', 'cajas', 'botin', 'regalo', 'regalos', 'oro', 'llave',
  'forzar', 'tesoro', 'cofre', 'saquear', 'robar', 'boveda', 'diamante'
]);

const G04_STEALTH_WORDS = new Set([
  'sigilo', 'silencio', 'distraer', 'humo', 'apagar', 'cortar',
  'sombra', 'esconder', 'calma', 'hackear', 'desactivar', 'alarma', 'laser'
]);

const G04_ESCAPE_WORDS = new Set([
  'trineo', 'turbo', 'correr', 'escape', 'fuga', 'rapido'
]);

const G04_VAULT_TIERS = [
  { name: 'Caja Festiva', icon: '🎁', color: '#00f0ff', loot: 150 },
  { name: 'Bóveda Neón', icon: '💎', color: '#ff007f', loot: 250 },
  { name: 'Cofre Dorado', icon: '👑', color: '#ffe600', loot: 400 }
];

class Game04AtracoGrinch extends BaseMinigame {
  mount() {
    super.mount();
    this.duration = 75;
    this.targetSafes = 6;
    this._resetState();
    this._buildUI();
    this._setupCanvas();
    this._bindEvents();
    this._syncChatContext();
    this.startLoop((dt) => this._tickAndRender(dt));
  }

  _resetState() {
    this.phase = 'playing'; // playing | won | lost
    this.timeLeft = this.duration;
    this.alarm = 12; // 0..100
    this.lockdownTimer = 0;
    this.stealthSmokeTimer = 0;
    this.safesOpened = 0;
    this.totalLoot = 0;
    this.activeSafeIdx = 0;
    this.safes = [0, 1, 2].map((slot) => this._makeSafe(slot));
    this.playerScores = new Map();
    this.fx = [];
    this.grinchX = 0.5;
    this.targetGrinchX = 0.22;
    this.animTime = 0;
  }

  _makeSafe(slot) {
    const tier = G04_VAULT_TIERS[Math.min(G04_VAULT_TIERS.length - 1, Math.floor((this.safesOpened + slot) / 2))];
    return {
      slot,
      name: tier.name,
      icon: tier.icon,
      color: tier.color,
      loot: tier.loot,
      progress: 0, // 0..100
      shake: 0,
      flash: 0
    };
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">🚨 REGLAS</span>
          <span>Abre <strong>${this.targetSafes} cajas</strong> antes de que acabe el tiempo: escribe <strong>abrir / caja / llave / botin</strong> para forzar cajas y <strong>sigilo / humo / distraer / apagar</strong> para frenar las alarmas láser.</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">CAJAS ABIERTAS</span>
            <span class="chip-val green" data-role="safes">0 / ${this.targetSafes}</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">ALARMA LÁSER</span>
            <span class="chip-val pink" data-role="alarm">12%</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">BOTÍN TOTAL</span>
            <span class="chip-val gold" data-role="loot">$0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">TIEMPO</span>
            <span class="chip-val cyan" data-role="timer">${this.duration}s</span>
          </div>
        </div>

        <div class="ag-alarm-meter-wrap">
          <span class="ag-meter-label" data-role="alarm-label">🛡️ SIGILO ACTIVO · LÁSERES CONTROLADOS</span>
          <div class="ag-timer-bar ag-alarm-bar"><div class="ag-alarm-fill" data-role="alarm-fill" style="width: 12%"></div></div>
        </div>

        <div class="ag-canvas-wrap ag-canvas-tall" data-role="canvas-wrap"></div>

        <div class="ag-status-line" data-role="status">🥷 ¡Atraco en marcha! Escribe "abrir", "llave" o "sigilo", "humo" en #imarixu.</div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-gold" data-role="btn-crack"><span>🔓</span> Forzar Caja</button>
            <button type="button" class="fn-btn fn-btn-cyan" data-role="btn-smoke"><span>🌫️</span> Humo Sigilo</button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elSafes = q('safes');
    this.elAlarm = q('alarm');
    this.elAlarmLabel = q('alarm-label');
    this.elAlarmFill = q('alarm-fill');
    this.elLoot = q('loot');
    this.elTimer = q('timer');
    this.elStatus = q('status');
    this.elLeaderboard = q('leaderboard');
    this.btnCrack = q('btn-crack');
    this.btnSmoke = q('btn-smoke');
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
    const grad = g.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, '#0d0720');
    grad.addColorStop(0.65, '#190c30');
    grad.addColorStop(1, '#080412');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);

    // Vault floor metal grid
    const floorY = height * 0.72;
    g.fillStyle = 'rgba(0, 240, 255, 0.06)';
    g.fillRect(0, floorY, width, height - floorY);
    g.strokeStyle = 'rgba(255, 0, 127, 0.28)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(0, floorY);
    g.lineTo(width, floorY);
    g.stroke();

    // Vault wall security stripes
    g.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    g.lineWidth = 1;
    g.beginPath();
    for (let x = 32; x < width; x += 64) {
      g.moveTo(x, 0);
      g.lineTo(x, floorY);
    }
    g.stroke();
    this._bgCache = bg;
  }

  _syncChatContext() {
    this.updateChatContext({
      chatHint: 'Botín: abrir, caja, llave, oro · Sigilo/Alarmas: sigilo, humo, distraer, apagar.',
      keywords: ['abrir', 'llave', 'botin', 'sigilo', 'humo', 'distraer'],
      simPhrases: ['abrir caja', 'sigilo', 'llave oro', 'humo distraer', 'apagar alarma', 'botin regalo', 'turbo trineo']
    });
  }

  _bindEvents() {
    this.scope.on(this.btnCrack, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      this._applyLootAction('Tú (Streamer)', '#ffd700', 'abrir', null);
    });

    this.scope.on(this.btnSmoke, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      this._applyStealthAction('Tú (Streamer)', '#00f0ff', 'humo', null);
    });

    this.scope.onChatEvent((payload) => {
      if (this.phase !== 'playing') return;
      const stealthWord = payload.words.find((w) => G04_STEALTH_WORDS.has(w));
      const lootWord = payload.words.find((w) => G04_LOOT_WORDS.has(w));
      const escapeWord = payload.words.find((w) => G04_ESCAPE_WORDS.has(w));

      if (stealthWord) {
        this._applyStealthAction(payload.displayName, payload.userColor, stealthWord, payload);
      } else if (lootWord) {
        this._applyLootAction(payload.displayName, payload.userColor, lootWord, payload);
      } else if (escapeWord) {
        this._applyEscapeBoost(payload.displayName, payload.userColor, escapeWord, payload);
      }
    });
  }

  _applyStealthAction(user, color, word, payload) {
    this.alarm = Math.max(0, this.alarm - 18);
    this.stealthSmokeTimer = Math.min(6, this.stealthSmokeTimer + 3.2);
    if (this.lockdownTimer > 0) {
      this.lockdownTimer = 0;
      if (this.elStatus) this.elStatus.textContent = `🥷 ¡${user} desactivó el bloqueo con "${word}"! ¡Seguid abriendo cajas!`;
    } else if (this.elStatus) {
      this.elStatus.textContent = `🌫️ ${user} distrajo las alarmas con "${word}" (-18% alerta · Humo activo).`;
    }

    const pts = 25;
    this._awardPoints(user, color, pts);
    this.audio.playTone(520, 'sine', 0.09, 0, 0.28);
    if (payload) {
      this.markChatHit(payload, { matchedWords: [word], tag: '🥷 SIGILO -18%', accent: 'cyan' });
    }
    this._spawnFx(`🌫️ ${word.toUpperCase()}`, '#00f0ff', 0.5);
    this._updateHUD();
    this._renderLeaderboard();
  }

  _applyLootAction(user, color, word, payload) {
    if (this.lockdownTimer > 0) {
      this._spawnFx('🚨 BLOQUEO: USA SIGILO', '#ff1e42', 0.5);
      if (payload) {
        this.markChatHit(payload, { matchedWords: [word], tag: '🚨 ALARMA', accent: 'pink' });
      }
      return;
    }

    const safe = this.safes[this.activeSafeIdx];
    const power = this.stealthSmokeTimer > 0 ? 28 : 22;
    safe.progress = Math.min(100, safe.progress + power);
    safe.shake = 0.25;
    safe.flash = 0.3;
    this.targetGrinchX = 0.22 + this.activeSafeIdx * 0.28;

    // Opening generates alarm noise unless covered by stealth smoke
    if (this.stealthSmokeTimer <= 0) {
      this.alarm = Math.min(100, this.alarm + 6);
    }

    if (safe.progress >= 100) {
      this.safesOpened++;
      const jackpot = safe.loot;
      this.totalLoot += jackpot;
      this._awardPoints(user, color, 120);
      this.audio.playCorrect();
      this.confetti.blast(45);
      if (payload) {
        this.markChatHit(payload, { matchedWords: [word], tag: `💰 +$${jackpot}`, accent: 'gold' });
      }
      this._spawnFx(`💰 ${safe.icon} +$${jackpot}!`, '#ffe600', this.targetGrinchX);
      if (this.elStatus) {
        this.elStatus.textContent = `💎 ¡${user} abrió ${safe.name} (+$${jackpot})! Lleváis ${this.safesOpened}/${this.targetSafes} cajas.`;
      }

      // Replace safe with new vault & move target to next slot
      this.safes[this.activeSafeIdx] = this._makeSafe(this.activeSafeIdx);
      this.activeSafeIdx = (this.activeSafeIdx + 1) % this.safes.length;

      if (this.safesOpened >= this.targetSafes) {
        this._finishHeist(true);
      }
    } else {
      this._awardPoints(user, color, 20);
      this.audio.playTone(760, 'triangle', 0.07, 0, 0.25);
      if (payload) {
        this.markChatHit(payload, { matchedWords: [word], tag: `🔓 ${Math.round(safe.progress)}%`, accent: 'gold' });
      }
      this._spawnFx(`🔓 +${power}%`, safe.color, this.targetGrinchX);
    }

    if (this.alarm >= 100) {
      this._triggerLockdown();
    }

    this._updateHUD();
    this._renderLeaderboard();
  }

  _applyEscapeBoost(user, color, word, payload) {
    if (this.lockdownTimer > 0) return;
    const safe = this.safes[this.activeSafeIdx];
    safe.progress = Math.min(99, safe.progress + 14);
    safe.flash = 0.25;
    this.timeLeft = Math.min(this.duration, this.timeLeft + 1.5);
    this._awardPoints(user, color, 15);
    this.audio.playTone(880, 'triangle', 0.07, 0, 0.22);
    if (payload) {
      this.markChatHit(payload, { matchedWords: [word], tag: '⚡ TURBO +1.5s', accent: 'pink' });
    }
    this._spawnFx(`⚡ ${word.toUpperCase()}`, '#ff007f', 0.22 + this.activeSafeIdx * 0.28);
    this._updateHUD();
    this._renderLeaderboard();
  }

  _triggerLockdown() {
    this.lockdownTimer = 5.5;
    this.alarm = 100;
    this.audio.playWrong();
    if (this.elStatus) {
      this.elStatus.textContent = '🚨 ¡ALARMA DISPARADA! Escribid "sigilo", "humo" o "apagar" en #imarixu para cortar el bloqueo.';
    }
  }

  _finishHeist(won) {
    if (this.phase !== 'playing') return;
    this.phase = won ? 'won' : 'lost';
    const top = this._getTopPlayers(1)[0];
    const mvp = top ? top.name : 'Banda de #imarixu';

    if (won) {
      if (this.elStatus) {
        this.elStatus.textContent = `👑 ¡ATRACO COMPLETADO! ${this.safesOpened} cajas saqueadas ($${this.totalLoot}) · MVP: ${mvp}`;
      }
      this.triggerVictory({ winner: mvp, score: this.safesOpened, avgSpeed: '0.9' });
    } else {
      this.audio.playWrong();
      if (this.elStatus) {
        this.elStatus.textContent = `⏰ ¡Llegó la policía de Leonida! Abristeis ${this.safesOpened}/${this.targetSafes} cajas ($${this.totalLoot}). Pulsa Reiniciar.`;
      }
    }
  }

  _awardPoints(name, color, pts) {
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
    if (this.elSafes) this.elSafes.textContent = `${this.safesOpened} / ${this.targetSafes}`;
    if (this.elAlarm) this.elAlarm.textContent = `${Math.round(this.alarm)}%`;
    if (this.elLoot) this.elLoot.textContent = `$${this.totalLoot}`;
    if (this.elAlarmFill) {
      this.elAlarmFill.style.width = `${Math.min(100, Math.max(0, this.alarm))}%`;
      this.elAlarmFill.classList.toggle('is-danger', this.alarm >= 70);
    }
    if (this.elAlarmLabel) {
      if (this.lockdownTimer > 0) {
        this.elAlarmLabel.textContent = `🚨 BLOQUEO ACTIVO (${this.lockdownTimer.toFixed(1)}s) — ¡ESCRIBE SIGILO / HUMO!`;
      } else if (this.stealthSmokeTimer > 0) {
        this.elAlarmLabel.textContent = `🌫️ CORTINA DE HUMO (${this.stealthSmokeTimer.toFixed(1)}s) — ¡SIN RUIDO DE ALARMA!`;
      } else {
        this.elAlarmLabel.textContent = this.alarm >= 70
          ? '⚠️ ALERTA ALTA — ¡DISTRÁELOS CON SIGILO / APAGAR!'
          : '🛡️ SIGILO CONTROLADO · LÁSERES EN PATRULLA';
      }
    }
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = this._getTopPlayers(4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">🥷 Banda en vivo: escribe abrir, llave o sigilo...</span>';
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

  _spawnFx(text, color, normX) {
    const maxFx = perfManager.isFluid() ? 10 : 24;
    if (this.fx.length >= maxFx) this.fx.shift();
    this.fx.push({
      text,
      color,
      normX,
      yOffset: 0,
      life: 1.5,
      maxLife: 1.5
    });
  }

  _tickAndRender(dt) {
    this.animTime += dt;

    if (this.phase === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (this.elTimer) this.elTimer.textContent = `${Math.ceil(this.timeLeft)}s`;

      if (this.stealthSmokeTimer > 0) {
        this.stealthSmokeTimer = Math.max(0, this.stealthSmokeTimer - dt);
      } else if (this.lockdownTimer <= 0) {
        // Gentle passive laser sweep tension
        this.alarm = Math.min(100, this.alarm + dt * 2.1);
        if (this.alarm >= 100) this._triggerLockdown();
      }

      if (this.lockdownTimer > 0) {
        this.lockdownTimer = Math.max(0, this.lockdownTimer - dt);
        if (this.lockdownTimer === 0) {
          this.alarm = 55;
        }
      }

      if (this.timeLeft <= 0) {
        this._finishHeist(false);
      }

      this._updateHUD();
    }

    this.grinchX += (this.targetGrinchX - this.grinchX) * Math.min(1, dt * 6);

    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    const floorY = height * 0.72;

    // 1. Security Laser Beams (dimmed during Stealth Smoke, red pulsing during Lockdown)
    const laserAlpha = this.stealthSmokeTimer > 0 ? 0.14 : (this.lockdownTimer > 0 ? 0.85 : 0.45);
    const sweepSpeed = 1.2 + (this.alarm / 100) * 2.2;
    ctx.lineWidth = this.lockdownTimer > 0 ? 3.5 : 2;
    for (let i = 0; i < 2; i++) {
      const originX = i === 0 ? 26 : width - 26;
      const targetX = width * (0.5 + Math.sin(this.animTime * sweepSpeed + i * 2.4) * 0.44);
      ctx.strokeStyle = i === 0 ? `rgba(255, 30, 66, ${laserAlpha})` : `rgba(0, 170, 255, ${laserAlpha})`;
      ctx.beginPath();
      ctx.moveTo(originX, 14);
      ctx.lineTo(targetX, floorY + 20);
      ctx.stroke();
    }

    // Stealth smoke haze overlay
    if (this.stealthSmokeTimer > 0) {
      ctx.fillStyle = 'rgba(0, 240, 255, 0.08)';
      ctx.fillRect(0, 0, width, height);
    }

    // 2. Draw 3 Christmas Vault Safes
    for (let i = 0; i < this.safes.length; i++) {
      const s = this.safes[i];
      if (s.shake > 0) s.shake = Math.max(0, s.shake - dt);
      if (s.flash > 0) s.flash = Math.max(0, s.flash - dt);

      const isTarget = i === this.activeSafeIdx;
      const sx = width * (0.22 + i * 0.28) + (s.shake > 0 ? Math.sin(this.animTime * 50) * 4 : 0);
      const sy = floorY - 56;
      const boxW = Math.min(132, width * 0.22);
      const boxH = 92;

      // Safe chassis
      ctx.fillStyle = s.flash > 0 ? 'rgba(255, 230, 0, 0.28)' : 'rgba(18, 9, 36, 0.94)';
      ctx.strokeStyle = isTarget ? s.color : 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = isTarget ? 3.2 : 1.5;
      ctx.beginPath();
      ctx.roundRect(sx - boxW * 0.5, sy - boxH * 0.5, boxW, boxH, 14);
      ctx.fill();
      ctx.stroke();

      // Active target marker
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (isTarget) {
        ctx.font = '700 11px "Rajdhani", sans-serif';
        ctx.fillStyle = '#ffe600';
        ctx.fillText('▼ OBJETIVO ACTIVO ▼', sx, sy - boxH * 0.5 - 12);
      }

      // Safe icon & progress arc
      ctx.font = '32px sans-serif';
      ctx.fillText(s.icon, sx, sy - 6);

      // Lock progress bar inside safe
      const barW = boxW - 24;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
      ctx.fillRect(sx - barW * 0.5, sy + 24, barW, 10);
      ctx.fillStyle = s.color;
      ctx.fillRect(sx - barW * 0.5, sy + 24, barW * (s.progress / 100), 10);

      ctx.font = '700 11px "Rajdhani", sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(`${s.name} · ${Math.round(s.progress)}%`, sx, sy + boxH * 0.5 + 14);
    }

    // 3. Sneaky Grinch Character moving to active safe
    const gx = width * this.grinchX;
    const gy = floorY + 34 + Math.sin(this.animTime * 6) * 3;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '34px sans-serif';
    ctx.fillText(this.stealthSmokeTimer > 0 ? '🥷' : '🧌', gx, gy);

    // 4. Floating chat action FX
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i];
      f.life -= dt;
      if (f.life <= 0) {
        this.fx.splice(i, 1);
        continue;
      }
      f.yOffset += dt * 46;
      ctx.globalAlpha = Math.max(0, f.life / f.maxLife);
      ctx.font = '700 16px "Luckiest Guy", sans-serif';
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, width * f.normX, floorY - 88 - f.yOffset);
    }
    ctx.globalAlpha = 1;
  }

  reset() {
    this._resetState();
    this._updateHUD();
    this._renderLeaderboard();
    if (this.elStatus) {
      this.elStatus.textContent = '🥷 ¡Nuevo atraco! Escribe "abrir", "llave" o "sigilo", "humo" en #imarixu.';
    }
  }
}

gameRegistry.register('game-04', Game04AtracoGrinch, {
  implemented: true,
  description: 'Atraco cooperativo en bóveda Canvas: el chat escribe palabras de botín para abrir cajas y sigilo para frenar alarmas.',
  chatHint: 'Abrir cajas: abrir, caja, llave, oro · Alarmas: sigilo, humo, distraer, apagar.',
  keywords: ['abrir', 'llave', 'botin', 'sigilo', 'humo', 'distraer'],
  instructions: [
    '<strong>Abre 6 Cajas antes del tiempo límite:</strong> Escribe <em>abrir, caja, llave, botin, oro</em> en <strong>#imarixu</strong> para forzar la bóveda activa.',
    '<strong>Controla la Alarma Láser:</strong> Si la alerta sube, escribe <em>sigilo, humo, silencio, distraer, apagar</em> para enfriar los láseres y crear cortina de humo.',
    '<strong>Sin Comandos:</strong> Todo funciona con palabras normales del chat y marcador de banda en directo.'
  ]
});


// ==========================================
// MODULE: js/modules/games/game05-anagrama.js
// ==========================================
/**
 * Minijuego 05: Twitch Anagrama (Neon Letter Forge en Canvas 60 FPS)
 * ---------------------------------------------------------------------------
 * - Las palabras normales que llegan de #imarixu (sin comandos ! ni /)
 *   van encajando/descifrando piezas y letras de la palabra desordenada
 *   en el tablero Canvas (+15 pts por pieza), o resuelven el anagrama
 *   completo al instante (+100 pts + bonus de velocidad).
 */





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

class Game05TwitchAnagrama extends BaseMinigame {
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


// ==========================================
// MODULE: js/modules/games/game06-lluvia-regalos.js
// ==========================================
/**
 * Minijuego 06: Lluvia de Regalos en Leonida (Chat-Controlled Drops · 60 FPS)
 * ---------------------------------------------------------------------------
 * - Las palabras normales que escribe el chat de #imarixu (sin comandos ! ni /)
 *   determinan DÓNDE caen los paquetes (izquierda, centro, derecha) y QUÉ tipo
 *   de regalo o bonificación aparece:
 *   * oro / dorado / vip / estrella -> Regalo Legendario (+100 pts)
 *   * iman / turbo / doble / escudo -> Power-Up Imán/x2 (6s)
 *   * carbon / grinch / bomba       -> Carbón travieso (-40 pts)
 *   * Cualquier otra palabra normal -> Paquete navideño con la palabra (+35 pts)
 * - Control del trineo con ratón/táctil o flechas/A-D.
 */





const G06_LEFT_WORDS = new Set(['izquierda', 'izq', 'oeste', 'lado1', 'l1']);
const G06_CENTER_WORDS = new Set(['centro', 'medio', 'mitad', 'arriba', 'c']);
const G06_RIGHT_WORDS = new Set(['derecha', 'der', 'este', 'lado3', 'l3']);

const G06_GOLD_WORDS = new Set(['oro', 'dorado', 'vip', 'estrella', 'sub', 'mitico', 'legendario', 'premio', 'ticket']);
const G06_BOOST_WORDS = new Set(['iman', 'turbo', 'doble', 'escudo', 'rapido', 'boost', 'magia']);
const G06_COAL_WORDS = new Set(['carbon', 'grinch', 'bomba', 'troll', 'trampa', 'hielo', 'malo']);

class Game06LluviaRegalos extends BaseMinigame {
  mount() {
    super.mount();
    this.duration = 60;
    this.targetScore = 750;
    this._resetState();
    this._buildUI();
    this._setupCanvas();
    this._bindEvents();
    this._syncChatContext();
    this.startLoop((dt) => this._tickAndRender(dt));
  }

  _resetState() {
    this.phase = 'playing'; // playing | finished
    this.timeLeft = this.duration;
    this.score = 0;
    this.caughtCount = 0;
    this.combo = 1;
    this.magnetTimer = 0;
    this.doubleTimer = 0;
    this.sledX = 0.5; // normalized 0..1
    this.sledTargetX = 0.5;
    this.keys = { left: false, right: false };
    this.drops = [];
    this.popups = [];
    this.playerScores = new Map();
    this.ambientSpawnTimer = 0.6;
    this.animTime = 0;
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">🎁 REGLAS</span>
          <span>Mueve el saco (<strong>ratón / ← → / A-D</strong>). El chat de <strong>#imarixu</strong> decide zona (<em>izquierda, centro, derecha</em>) y tipo de caída (<em>oro, iman, doble, regalo, carbon</em>). ¡Meta: <strong>${this.targetScore} pts</strong>!</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">PUNTOS (META ${this.targetScore})</span>
            <span class="chip-val gold" data-role="score">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">ATRAPADOS</span>
            <span class="chip-val green" data-role="caught">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">COMBO / BOOST</span>
            <span class="chip-val cyan" data-role="boost">x1</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">TIEMPO</span>
            <span class="chip-val pink" data-role="timer">${this.duration}s</span>
          </div>
        </div>

        <div class="ag-timer-bar"><div class="ag-timer-fill" data-role="timer-fill"></div></div>

        <div class="ag-canvas-wrap ag-canvas-tall" data-role="canvas-wrap"></div>

        <div class="ag-status-line" data-role="status">🎁 ¡Lluvia abierta! Escribe zona y regalo en #imarixu (ej: "izquierda oro", "centro iman", "derecha regalo").</div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-gold" data-role="btn-drop-gold"><span>👑</span> Soltar Oro</button>
            <button type="button" class="fn-btn fn-btn-cyan" data-role="btn-drop-magnet"><span>🧲</span> Soltar Imán</button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elScore = q('score');
    this.elCaught = q('caught');
    this.elBoost = q('boost');
    this.elTimer = q('timer');
    this.elTimerFill = q('timer-fill');
    this.elStatus = q('status');
    this.elLeaderboard = q('leaderboard');
    this.btnDropGold = q('btn-drop-gold');
    this.btnDropMagnet = q('btn-drop-magnet');
  }

  _setupCanvas() {
    const wrap = this.container.querySelector('[data-role="canvas-wrap"]');
    this._bgCache = null;
    this.canvasCtrl = this.createResponsiveCanvas(wrap, {
      minHeight: 330,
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
    grad.addColorStop(0, '#0c0424');
    grad.addColorStop(0.58, '#230a3e');
    grad.addColorStop(1, '#10041e');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);

    // Subtle 3-zone guide dividers (Izquierda / Centro / Derecha)
    g.strokeStyle = 'rgba(0, 240, 255, 0.14)';
    g.setLineDash([6, 8]);
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(width / 3, 28);
    g.lineTo(width / 3, height - 38);
    g.moveTo((width * 2) / 3, 28);
    g.lineTo((width * 2) / 3, height - 38);
    g.stroke();
    g.setLineDash([]);

    // Zone labels at top
    g.textAlign = 'center';
    g.font = '700 11px "Rajdhani", sans-serif';
    g.fillStyle = 'rgba(186, 249, 255, 0.55)';
    g.fillText('⬅ IZQUIERDA', width / 6, 18);
    g.fillText('⬇ CENTRO', width / 2, 18);
    g.fillText('DERECHA ➡', (width * 5) / 6, 18);

    // Leonida neon skyline silhouette at bottom
    const baseY = height - 26;
    g.fillStyle = 'rgba(10, 4, 24, 0.85)';
    for (let x = 0; x < width; x += 42) {
      const bh = 22 + ((x * 17) % 38);
      g.fillRect(x, baseY - bh, 34, bh + 26);
    }
    g.fillStyle = 'rgba(255, 0, 127, 0.45)';
    g.fillRect(0, height - 26, width, 2);

    this._bgCache = bg;
  }

  _syncChatContext() {
    this.updateChatContext({
      chatHint: 'Zona: izquierda, centro, derecha · Tipo: oro, iman, doble, regalo, carbon.',
      keywords: ['izquierda', 'centro', 'derecha', 'oro', 'iman', 'carbon'],
      simPhrases: ['izquierda oro', 'centro regalo', 'derecha iman', 'centro doble', 'izquierda regalo', 'derecha carbon', 'estrella centro']
    });
  }

  _bindEvents() {
    const canvas = this.canvasCtrl.canvas;

    const updatePointer = (clientX) => {
      if (this.phase !== 'playing') return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0) return;
      const nx = (clientX - rect.left) / rect.width;
      this.sledTargetX = Math.max(0.08, Math.min(0.92, nx));
    };

    this.scope.on(canvas, 'mousemove', (e) => updatePointer(e.clientX));
    this.scope.on(canvas, 'touchmove', (e) => {
      if (e.touches && e.touches[0]) updatePointer(e.touches[0].clientX);
    }, { passive: true });

    this.scope.on(window, 'keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') this.keys.left = true;
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') this.keys.right = true;
    });
    this.scope.on(window, 'keyup', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') this.keys.left = false;
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') this.keys.right = false;
    });

    this.scope.on(this.btnDropGold, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      this._spawnDrop({ kind: 'gold', zone: 'random', label: 'ORO', author: 'Streamer', color: '#ffe600' });
    });

    this.scope.on(this.btnDropMagnet, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      this._spawnDrop({ kind: 'boost', zone: 'center', label: 'IMÁN', author: 'Streamer', color: '#00f0ff' });
    });

    this.scope.onChatEvent((payload) => {
      if (this.phase !== 'playing') return;
      this._handleChatDrop(payload);
    });
  }

  _handleChatDrop(payload) {
    let zone = 'hash';
    if (payload.words.some((w) => G06_LEFT_WORDS.has(w))) zone = 'left';
    else if (payload.words.some((w) => G06_RIGHT_WORDS.has(w))) zone = 'right';
    else if (payload.words.some((w) => G06_CENTER_WORDS.has(w))) zone = 'center';

    let kind = 'gift';
    let tag = '🎁 PAQUETE';
    let accent = 'cyan';

    if (payload.words.some((w) => G06_GOLD_WORDS.has(w))) {
      kind = 'gold';
      tag = '👑 ORO +100';
      accent = 'gold';
    } else if (payload.words.some((w) => G06_BOOST_WORDS.has(w))) {
      kind = 'boost';
      tag = '🧲 POWER-UP';
      accent = 'cyan';
    } else if (payload.words.some((w) => G06_COAL_WORDS.has(w))) {
      kind = 'coal';
      tag = '🪨 CARBÓN';
      accent = 'pink';
    }

    this._spawnDrop({
      kind,
      zone,
      label: payload.primaryWord.toUpperCase().slice(0, 10),
      author: payload.displayName,
      color: payload.userColor || '#00f0ff'
    });

    this._awardContributor(payload.displayName, payload.userColor, kind === 'gold' ? 30 : (kind === 'boost' ? 25 : 15));
    this.markChatHit(payload, {
      matchedWords: payload.words.slice(0, 2),
      tag,
      accent
    });
    this._renderLeaderboard();
  }

  _spawnDrop({ kind, zone, label, author, color }) {
    const maxDrops = perfManager.isFluid() ? 16 : 28;
    if (this.drops.length >= maxDrops) this.drops.shift();

    let normX = 0.12 + Math.random() * 0.76;
    if (zone === 'left') normX = 0.09 + Math.random() * 0.21;
    else if (zone === 'center') normX = 0.39 + Math.random() * 0.22;
    else if (zone === 'right') normX = 0.70 + Math.random() * 0.21;
    else if (zone === 'hash' && label) {
      let h = 0;
      for (let i = 0; i < label.length; i++) h = (h * 31 + label.charCodeAt(i)) % 100;
      normX = 0.1 + (h / 100) * 0.8;
    }

    const styles = {
      gift: { icon: '🎁', pts: 35, speed: 150 + Math.random() * 55, stroke: '#ff007f', r: 21 },
      gold: { icon: '👑', pts: 100, speed: 185 + Math.random() * 55, stroke: '#ffe600', r: 23 },
      boost: { icon: '🧲', pts: 45, speed: 165 + Math.random() * 45, stroke: '#00f0ff', r: 22 },
      coal: { icon: '🪨', pts: -40, speed: 195 + Math.random() * 65, stroke: '#ff1e42', r: 20 }
    };
    const st = styles[kind] || styles.gift;

    this.drops.push({
      kind,
      icon: st.icon,
      pts: st.pts,
      stroke: st.stroke,
      r: st.r,
      x: normX,
      y: -20,
      vy: st.speed,
      swayPhase: Math.random() * Math.PI * 2,
      label,
      author,
      color
    });
  }

  _awardContributor(name, color, pts) {
    const key = name.toLowerCase();
    const cur = this.playerScores.get(key) || { name, color: color || '#00f0ff', score: 0 };
    cur.score += pts;
    cur.name = name;
    this.playerScores.set(key, cur);
  }

  _addPopup(text, color, x, y) {
    const maxP = perfManager.isFluid() ? 10 : 20;
    if (this.popups.length >= maxP) this.popups.shift();
    this.popups.push({ text, color, x, y, life: 1.15, maxLife: 1.15 });
  }

  _updateHUD() {
    if (this.elScore) this.elScore.textContent = String(this.score);
    if (this.elCaught) this.elCaught.textContent = String(this.caughtCount);
    if (this.elBoost) {
      const buffs = [];
      if (this.magnetTimer > 0) buffs.push(`🧲${Math.ceil(this.magnetTimer)}s`);
      if (this.doubleTimer > 0) buffs.push(`x2`);
      this.elBoost.textContent = buffs.length ? `x${this.combo} · ${buffs.join(' ')}` : `x${this.combo}`;
    }
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score).slice(0, 4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">🎁 Chat lanzador: escribe zona + regalo...</span>';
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

  _finishGame() {
    this.phase = 'finished';
    const won = this.score >= this.targetScore;
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score)[0];
    const mvp = top ? top.name : 'Chat de #imarixu';

    if (won) {
      if (this.elStatus) this.elStatus.textContent = `🎉 ¡LLUVIA SUPERADA! ${this.score} pts (${this.caughtCount} regalos) · MVP del chat: ${mvp}`;
      this.triggerVictory({ winner: mvp, score: this.score, avgSpeed: '0.8' });
    } else {
      this.audio.playWrong();
      if (this.elStatus) this.elStatus.textContent = `⏰ Tiempo agotado: ${this.score}/${this.targetScore} pts. ¡Pulsa Reiniciar para otra lluvia!`;
    }
  }

  _tickAndRender(dt) {
    this.animTime += dt;
    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    if (this.phase === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      const pct = (this.timeLeft / this.duration) * 100;
      if (this.elTimer) this.elTimer.textContent = `${Math.ceil(this.timeLeft)}s`;
      if (this.elTimerFill) {
        this.elTimerFill.style.width = `${pct}%`;
        this.elTimerFill.classList.toggle('is-urgent', pct < 25);
      }

      if (this.magnetTimer > 0) this.magnetTimer = Math.max(0, this.magnetTimer - dt);
      if (this.doubleTimer > 0) this.doubleTimer = Math.max(0, this.doubleTimer - dt);

      // Keyboard movement
      const keySpeed = 0.88 * dt;
      if (this.keys.left) this.sledTargetX = Math.max(0.08, this.sledTargetX - keySpeed);
      if (this.keys.right) this.sledTargetX = Math.min(0.92, this.sledTargetX + keySpeed);
      this.sledX += (this.sledTargetX - this.sledX) * Math.min(1, dt * 14);

      // Gentle ambient gift trickle so solo testing is also lively
      this.ambientSpawnTimer -= dt;
      if (this.ambientSpawnTimer <= 0 && this.drops.length < 4) {
        this.ambientSpawnTimer = 1.45;
        this._spawnDrop({
          kind: Math.random() < 0.16 ? 'coal' : (Math.random() < 0.2 ? 'gold' : 'gift'),
          zone: 'random',
          label: 'LEONIDA',
          author: 'Santa',
          color: '#00f0ff'
        });
      }

      if (this.timeLeft <= 0) {
        this._finishGame();
      }
      this._updateHUD();
    }

    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    const sledPxX = this.sledX * width;
    const sledPxY = height - 42;
    const catchW = 86;

    // Update & draw drops
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.y += d.vy * dt;
      let px = d.x * width + Math.sin(this.animTime * 2.5 + d.swayPhase) * 8;

      // Magnet pulls non-coal gifts toward sled
      if (this.magnetTimer > 0 && d.kind !== 'coal' && d.y > 40) {
        const dx = sledPxX - px;
        if (Math.abs(dx) < 220) {
          d.x += Math.sign(dx) * Math.min(Math.abs(dx), 260 * dt) / width;
          px = d.x * width;
        }
      }

      // Collision with sled
      if (this.phase === 'playing' && Math.abs(d.y - sledPxY) < 30 && Math.abs(px - sledPxX) < catchW * 0.56) {
        if (d.kind === 'coal') {
          this.score = Math.max(0, this.score + d.pts);
          this.combo = 1;
          this.audio.playWrong();
          this._addPopup('🪨 -40 CARBÓN!', '#ff1e42', px, sledPxY - 26);
        } else {
          const mult = (this.doubleTimer > 0 ? 2 : 1);
          const gained = d.pts * mult;
          this.score += gained;
          this.caughtCount++;
          this.combo = Math.min(5, this.combo + 1);
          if (d.kind === 'boost') {
            this.magnetTimer = 6.0;
            this.doubleTimer = 6.0;
            this.audio.playCorrect();
            this._addPopup('🧲 IMÁN + x2!', '#00f0ff', px, sledPxY - 26);
          } else {
            this.audio.playTone(d.kind === 'gold' ? 920 : 680, 'triangle', 0.08, 0, 0.3);
            this._addPopup(`+${gained} ${d.icon}`, d.stroke, px, sledPxY - 26);
          }
          if (this.score >= this.targetScore) {
            this.drops.splice(i, 1);
            this._finishGame();
            break;
          }
        }
        this.drops.splice(i, 1);
        continue;
      }

      if (d.y > height + 30) {
        this.drops.splice(i, 1);
        continue;
      }

      // Draw drop bubble
      ctx.fillStyle = 'rgba(14, 6, 30, 0.88)';
      ctx.strokeStyle = d.stroke;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(px, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = '20px sans-serif';
      ctx.fillText(d.icon, px, d.y + 1);

      ctx.font = '700 10px "Rajdhani", sans-serif';
      ctx.fillStyle = d.stroke;
      ctx.fillText(d.label, px, d.y - d.r - 8);
    }

    // Draw Sled Catcher
    if (this.magnetTimer > 0) {
      ctx.strokeStyle = 'rgba(0, 240, 255, 0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sledPxX, sledPxY, 54 + Math.sin(this.animTime * 8) * 4, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(255, 0, 127, 0.9)';
    ctx.strokeStyle = '#ffe600';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(sledPxX - catchW * 0.5, sledPxY - 14, catchW, 28, 12);
    ctx.fill();
    ctx.stroke();

    ctx.font = '24px sans-serif';
    ctx.fillText('🛷', sledPxX, sledPxY - 2);

    // Draw popups
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.popups.splice(i, 1);
        continue;
      }
      p.y -= 42 * dt;
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.font = '700 16px "Luckiest Guy", sans-serif';
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y);
    }
    ctx.globalAlpha = 1;
  }

  reset() {
    this._resetState();
    this._updateHUD();
    this._renderLeaderboard();
    if (this.elStatus) {
      this.elStatus.textContent = '🎁 ¡Nueva lluvia de regalos! Escribe izquierda/centro/derecha + oro/iman/regalo/carbon.';
    }
  }
}

gameRegistry.register('game-06', Game06LluviaRegalos, {
  title: 'Lluvia de Regalos',
  subtitle: 'en Leonida',
  icon: '🎁',
  category: 'Arcade Canvas',
  accent: 'gold',
  implemented: true,
  chatMode: 'Las palabras del chat eligen zona y tipo de regalo o bonificación',
  description: 'Atrapa paquetes sobre Vice City mientras el chat decide dónde caen y si son oro, imán o carbón.',
  chatHint: 'Zona: izquierda, centro, derecha · Tipo: oro, iman, doble, regalo, carbon.',
  keywords: ['izquierda', 'centro', 'derecha', 'oro', 'iman', 'carbon'],
  instructions: [
    '<strong>Controla el Trineo:</strong> Muévete con el ratón, pantalla táctil o teclas <strong>← → / A-D</strong> para atrapar paquetes.',
    '<strong>El Chat Controla el Cielo:</strong> Escribir <em>izquierda, centro, derecha</em> marca la zona; <em>oro/vip</em> lanza regalos legendarios (+100), <em>iman/doble</em> lanza Power-Ups y <em>carbon</em> lanza trampas.',
    '<strong>Objetivo:</strong> Supera los <strong>750 puntos</strong> en 60 segundos para desbloquear tu tirada.'
  ]
});


// ==========================================
// MODULE: js/modules/games/game07-defensa-arbol.js
// ==========================================
/**
 * Minijuego 07: Defensa del Árbol Neón (Chat Tower Defense · 60 FPS)
 * ---------------------------------------------------------------------------
 * - Un árbol de Navidad neón en el centro de Leonida resiste oleadas de
 *   meteoritos de carbón y drones del Grinch durante 65 segundos.
 * - Cada palabra nueva del chat de #imarixu (sin comandos ! ni /):
 *   * Palabra normal -> dispara un orbe teledirigido con esa palabra (+20 pts;
 *     si es palabra única no repetida aún, hace daño crítico x1.5!).
 *   * escudo / barrera / muro / luz / curar -> crea/recarga el escudo circular
 *     del árbol y restaura vida (+25 pts).
 *   * rayo / hielo / fuego / laser / ventisca -> descarga eléctrica/helada
 *     en área contra varias amenazas (+35 pts).
 */





const G07_SHIELD_WORDS = new Set([
  'escudo', 'barrera', 'muro', 'proteger', 'curar', 'reparar', 'estrella', 'luz', 'vida', 'defensa'
]);

const G07_SUPER_WORDS = new Set([
  'rayo', 'hielo', 'fuego', 'laser', 'ventisca', 'bomba', 'tormenta', 'disparo', 'ataque', 'destruir'
]);

class Game07DefensaArbol extends BaseMinigame {
  mount() {
    super.mount();
    this.duration = 65;
    this._resetState();
    this._buildUI();
    this._setupCanvas();
    this._bindEvents();
    this._syncChatContext();
    this.startLoop((dt) => this._tickAndRender(dt));
  }

  _resetState() {
    this.phase = 'playing'; // playing | won | lost
    this.timeLeft = this.duration;
    this.treeHp = 100;
    this.shield = 40; // 0..100
    this.wave = 1;
    this.kills = 0;
    this.score = 0;
    this.usedWords = new Set();
    this.enemies = [];
    this.projectiles = [];
    this.rings = [];
    this.playerScores = new Map();
    this.spawnTimer = 0.8;
    this.animTime = 0;
    this.hitFlash = 0;
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">🎄 REGLAS</span>
          <span>Defiende el Árbol Neón durante <strong>${this.duration}s</strong>: <strong>cualquier palabra nueva</strong> en <strong>#imarixu</strong> dispara un orbe teledirigido, <em>escudo/curar</em> levanta barreras y <em>rayo/hielo/fuego</em> lanza descargas en área.</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">VIDA ÁRBOL</span>
            <span class="chip-val green" data-role="hp">100%</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">ESCUDO NEÓN</span>
            <span class="chip-val cyan" data-role="shield">40%</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">OLEADA / BAJAS</span>
            <span class="chip-val pink" data-role="kills">O1 · 0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">PUNTOS</span>
            <span class="chip-val gold" data-role="score">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">SOBREVIVIR</span>
            <span class="chip-val cyan" data-role="timer">${this.duration}s</span>
          </div>
        </div>

        <div class="ag-timer-bar"><div class="ag-timer-fill" data-role="timer-fill"></div></div>

        <div class="ag-canvas-wrap ag-canvas-tall" data-role="canvas-wrap"></div>

        <div class="ag-status-line" data-role="status">🎄 ¡Oleada 1 en camino! Escribe cualquier palabra en #imarixu para disparar o "escudo", "rayo", "hielo".</div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-pink" data-role="btn-fire"><span>⚡</span> Rayo Neón</button>
            <button type="button" class="fn-btn fn-btn-cyan" data-role="btn-shield"><span>🛡️</span> Cargar Escudo</button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elHp = q('hp');
    this.elShield = q('shield');
    this.elKills = q('kills');
    this.elScore = q('score');
    this.elTimer = q('timer');
    this.elTimerFill = q('timer-fill');
    this.elStatus = q('status');
    this.elLeaderboard = q('leaderboard');
    this.btnFire = q('btn-fire');
    this.btnShield = q('btn-shield');
  }

  _setupCanvas() {
    const wrap = this.container.querySelector('[data-role="canvas-wrap"]');
    this._bgCache = null;
    this.canvasCtrl = this.createResponsiveCanvas(wrap, {
      minHeight: 330,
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

    const grad = g.createRadialGradient(width * 0.5, height * 0.5, 20, width * 0.5, height * 0.5, Math.max(width, height) * 0.65);
    grad.addColorStop(0, '#1e0b3a');
    grad.addColorStop(0.55, '#110626');
    grad.addColorStop(1, '#070211');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);

    // Subtle radar defense rings
    g.strokeStyle = 'rgba(0, 240, 255, 0.1)';
    g.lineWidth = 1;
    for (let r = 80; r <= 240; r += 80) {
      g.beginPath();
      g.arc(width * 0.5, height * 0.5, r, 0, Math.PI * 2);
      g.stroke();
    }
    this._bgCache = bg;
  }

  _syncChatContext() {
    this.updateChatContext({
      chatHint: 'Cualquier palabra dispara · Defensas: escudo, curar, luz · Especiales: rayo, hielo, fuego.',
      keywords: ['escudo', 'rayo', 'hielo', 'fuego', 'curar', 'navidad'],
      simPhrases: ['escudo', 'rayo', 'hielo', 'fuego', 'estrella', 'nieve', 'turron', 'regalo', 'curar', 'laser']
    });
  }

  _bindEvents() {
    this.scope.on(this.btnFire, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      this._triggerAreaBlast('Streamer', '#ff007f', 'RAYO', null);
    });

    this.scope.on(this.btnShield, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      this._triggerShieldBoost('Streamer', '#00f0ff', 'ESCUDO', null);
    });

    this.scope.onChatEvent((payload) => {
      if (this.phase !== 'playing') return;
      const shieldW = payload.words.find((w) => G07_SHIELD_WORDS.has(w));
      const superW = payload.words.find((w) => G07_SUPER_WORDS.has(w));

      if (shieldW) {
        this._triggerShieldBoost(payload.displayName, payload.userColor, shieldW.toUpperCase(), payload);
      } else if (superW) {
        this._triggerAreaBlast(payload.displayName, payload.userColor, superW.toUpperCase(), payload);
      } else {
        this._fireWordProjectile(payload);
      }
    });
  }

  _triggerShieldBoost(user, color, word, payload) {
    this.shield = Math.min(100, this.shield + 26);
    this.treeHp = Math.min(100, this.treeHp + 6);
    this.rings.push({ r: 46, maxR: 135, color: '#00f0ff', life: 0.55, maxLife: 0.55 });
    this._award(user, color, 25);
    this.audio.playTone(620, 'sine', 0.09, 0, 0.28);
    if (payload) {
      this.markChatHit(payload, { matchedWords: [word.toLowerCase()], tag: '🛡️ ESCUDO +26%', accent: 'cyan' });
    }
    this._updateHUD();
    this._renderLeaderboard();
  }

  _triggerAreaBlast(user, color, word, payload) {
    this.rings.push({ r: 30, maxR: 250, color: '#ff007f', life: 0.5, maxLife: 0.5 });
    let hitCount = 0;
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      e.hp -= 2;
      e.slowTimer = 2.5;
      if (e.hp <= 0) {
        this.enemies.splice(i, 1);
        this.kills++;
        hitCount++;
      }
    }
    const pts = 35 + hitCount * 15;
    this._award(user, color, pts);
    this.audio.playTone(880, 'triangle', 0.1, 0, 0.32);
    if (payload) {
      this.markChatHit(payload, { matchedWords: [word.toLowerCase()], tag: `⚡ NOVA +${pts}`, accent: 'pink' });
    }
    if (this.elStatus && hitCount > 0) {
      this.elStatus.textContent = `⚡ ¡${user} lanzó ${word} y eliminó ${hitCount} amenazas (+${pts} pts)!`;
    }
    this._updateHUD();
    this._renderLeaderboard();
  }

  _fireWordProjectile(payload) {
    const word = payload.primaryWord;
    const isFresh = !this.usedWords.has(word);
    this.usedWords.add(word);
    if (this.usedWords.size > 400) this.usedWords.clear();

    const { width, height } = this.canvasCtrl.getSize();
    const cx = width * 0.5;
    const cy = height * 0.5;

    // Pick closest enemy
    let target = null;
    let bestD = Infinity;
    for (const e of this.enemies) {
      const d = Math.hypot(e.x - cx, e.y - cy);
      if (d < bestD) {
        bestD = d;
        target = e;
      }
    }

    const angle = target ? Math.atan2(target.y - cy, target.x - cx) : Math.random() * Math.PI * 2;
    const speed = 360;
    this.projectiles.push({
      x: cx,
      y: cy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      damage: isFresh ? 2 : 1,
      word: word.toUpperCase().slice(0, 8),
      color: isFresh ? '#ffe600' : (payload.userColor || '#00f0ff'),
      author: payload.displayName,
      life: 1.6
    });
    if (this.projectiles.length > (perfManager.isFluid() ? 16 : 32)) this.projectiles.shift();

    const pts = isFresh ? 25 : 12;
    this._award(payload.displayName, payload.userColor, pts);
    this.audio.playTone(isFresh ? 780 : 620, 'triangle', 0.06, 0, 0.22);
    this.markChatHit(payload, {
      matchedWords: [word],
      tag: isFresh ? '✨ CRÍTICO +25' : '🎯 DISPARO +12',
      accent: isFresh ? 'gold' : 'cyan'
    });
    this._updateHUD();
    this._renderLeaderboard();
  }

  _spawnEnemy() {
    const { width, height } = this.canvasCtrl.getSize();
    const edge = Math.floor(Math.random() * 4);
    let x = 0;
    let y = 0;
    if (edge === 0) { x = Math.random() * width; y = -20; }
    else if (edge === 1) { x = width + 20; y = Math.random() * height; }
    else if (edge === 2) { x = Math.random() * width; y = height + 20; }
    else { x = -20; y = Math.random() * height; }

    const types = [
      { icon: '🪨', hp: 1, speed: 62 + this.wave * 8, r: 17, color: '#ff5500' },
      { icon: '🛸', hp: 2, speed: 50 + this.wave * 7, r: 20, color: '#ff007f' },
      { icon: '⛄', hp: 3, speed: 38 + this.wave * 5, r: 22, color: '#00f0ff' }
    ];
    const t = types[Math.min(types.length - 1, Math.floor(Math.random() * (this.wave >= 3 ? 3 : 2)))];
    this.enemies.push({ x, y, hp: t.hp, maxHp: t.hp, speed: t.speed, r: t.r, icon: t.icon, color: t.color, slowTimer: 0 });
  }

  _award(name, color, pts) {
    this.score += pts;
    const key = name.toLowerCase();
    const cur = this.playerScores.get(key) || { name, color: color || '#00f0ff', score: 0 };
    cur.score += pts;
    cur.name = name;
    this.playerScores.set(key, cur);
  }

  _updateHUD() {
    if (this.elHp) this.elHp.textContent = `${Math.round(this.treeHp)}%`;
    if (this.elShield) this.elShield.textContent = `${Math.round(this.shield)}%`;
    if (this.elKills) this.elKills.textContent = `O${this.wave} · ${this.kills}`;
    if (this.elScore) this.elScore.textContent = String(this.score);
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score).slice(0, 4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">🛡️ Defensores: escribe cualquier palabra para disparar...</span>';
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
    const mvp = top ? top.name : 'Guardianes de #imarixu';
    if (won) {
      if (this.elStatus) this.elStatus.textContent = `🎄 ¡ÁRBOL A SALVO! ${this.kills} amenazas destruidas · MVP: ${mvp}`;
      this.triggerVictory({ winner: mvp, score: this.kills, avgSpeed: '0.8' });
    } else {
      this.audio.playWrong();
      if (this.elStatus) this.elStatus.textContent = `💥 ¡El Árbol Neón cayó en la Oleada ${this.wave}! Pulsa Reiniciar para defenderlo de nuevo.`;
    }
  }

  _tickAndRender(dt) {
    this.animTime += dt;
    if (this.hitFlash > 0) this.hitFlash = Math.max(0, this.hitFlash - dt);

    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    const cx = width * 0.5;
    const cy = height * 0.5;

    if (this.phase === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      const elapsed = this.duration - this.timeLeft;
      this.wave = Math.min(5, 1 + Math.floor(elapsed / 13));

      const pct = (this.timeLeft / this.duration) * 100;
      if (this.elTimer) this.elTimer.textContent = `${Math.ceil(this.timeLeft)}s`;
      if (this.elTimerFill) this.elTimerFill.style.width = `${pct}%`;

      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0 && this.enemies.length < (perfManager.isFluid() ? 10 : 16)) {
        this._spawnEnemy();
        this.spawnTimer = Math.max(0.65, 1.85 - this.wave * 0.24);
      }

      // Move projectiles & check hits
      for (let i = this.projectiles.length - 1; i >= 0; i--) {
        const p = this.projectiles[i];
        p.life -= dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (p.life <= 0 || p.x < -30 || p.x > width + 30 || p.y < -30 || p.y > height + 30) {
          this.projectiles.splice(i, 1);
          continue;
        }
        let hit = false;
        for (let j = this.enemies.length - 1; j >= 0; j--) {
          const e = this.enemies[j];
          if (Math.hypot(p.x - e.x, p.y - e.y) < e.r + 12) {
            e.hp -= p.damage;
            hit = true;
            if (e.hp <= 0) {
              this.enemies.splice(j, 1);
              this.kills++;
              this.score += 15;
              this.rings.push({ r: 8, maxR: 38, color: p.color, life: 0.28, maxLife: 0.28, x: e.x, y: e.y });
            }
            break;
          }
        }
        if (hit) this.projectiles.splice(i, 1);
      }

      // Move enemies toward tree
      for (let i = this.enemies.length - 1; i >= 0; i--) {
        const e = this.enemies[i];
        if (e.slowTimer > 0) e.slowTimer = Math.max(0, e.slowTimer - dt);
        const dx = cx - e.x;
        const dy = cy - e.y;
        const dist = Math.max(1, Math.hypot(dx, dy));
        const spd = e.speed * (e.slowTimer > 0 ? 0.45 : 1);
        e.x += (dx / dist) * spd * dt;
        e.y += (dy / dist) * spd * dt;

        const impactRadius = this.shield > 0 ? 56 : 38;
        if (dist < impactRadius) {
          this.enemies.splice(i, 1);
          if (this.shield > 0) {
            this.shield = Math.max(0, this.shield - 18);
            this.audio.playTone(420, 'sine', 0.08, 0, 0.25);
          } else {
            this.treeHp = Math.max(0, this.treeHp - 16);
            this.hitFlash = 0.25;
            this.audio.playWrong();
          }
          if (this.treeHp <= 0) {
            this._finishGame(false);
            break;
          }
        }
      }

      if (this.timeLeft <= 0 && this.phase === 'playing') {
        this._finishGame(true);
      }
      this._updateHUD();
    }

    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    if (this.hitFlash > 0) {
      ctx.fillStyle = `rgba(255, 30, 66, ${this.hitFlash})`;
      ctx.fillRect(0, 0, width, height);
    }

    // Energy rings / blasts
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      if (r.life <= 0) {
        this.rings.splice(i, 1);
        continue;
      }
      const prog = 1 - r.life / r.maxLife;
      const curR = r.r + (r.maxR - r.r) * prog;
      ctx.globalAlpha = r.life / r.maxLife;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(r.x ?? cx, r.y ?? cy, curR, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Rotating Neon Shield around Tree
    if (this.shield > 0) {
      const shieldFrac = this.shield / 100;
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(cx, cy, 56, this.animTime * 1.4, this.animTime * 1.4 + Math.PI * 2 * shieldFrac);
      ctx.stroke();
    }

    // Center Neon Christmas Tree
    ctx.fillStyle = 'rgba(0, 230, 118, 0.16)';
    ctx.beginPath();
    ctx.arc(cx, cy, 42, 0, Math.PI * 2);
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '50px sans-serif';
    ctx.fillText('🎄', cx, cy + 2);

    // Enemies
    for (const e of this.enemies) {
      ctx.fillStyle = 'rgba(18, 6, 30, 0.85)';
      ctx.strokeStyle = e.slowTimer > 0 ? '#00f0ff' : e.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = '20px sans-serif';
      ctx.fillText(e.icon, e.x, e.y + 1);
    }

    // Word Projectiles
    for (const p of this.projectiles) {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = '700 10px "Rajdhani", sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(p.word, p.x, p.y - 12);
    }
  }

  reset() {
    this._resetState();
    this._updateHUD();
    this._renderLeaderboard();
    if (this.elStatus) {
      this.elStatus.textContent = '🎄 ¡Nueva defensa! Escribe cualquier palabra para disparar o "escudo", "rayo", "hielo".';
    }
  }
}

gameRegistry.register('game-07', Game07DefensaArbol, {
  title: 'Defensa del Árbol',
  subtitle: 'Neón',
  icon: '🎄',
  category: 'Acción Chat',
  accent: 'pink',
  implemented: true,
  chatMode: 'Cada palabra nueva dispara orbes y palabras clave activan escudos o descargas',
  description: 'Protege el Árbol Neón de oleadas navideñas: cada palabra nueva dispara proyectiles o levanta escudos.',
  chatHint: 'Cualquier palabra dispara · Defensas: escudo, curar, luz · Especiales: rayo, hielo, fuego.',
  keywords: ['escudo', 'rayo', 'hielo', 'fuego', 'curar', 'navidad'],
  instructions: [
    '<strong>Cada Palabra Dispara:</strong> Cualquier palabra escrita en <strong>#imarixu</strong> lanza un orbe teledirigido (las palabras nuevas hacen daño crítico).',
    '<strong>Escudos y Descargas:</strong> Escribe <em>escudo, curar, barrera</em> para recargar la cúpula neón, o <em>rayo, hielo, fuego</em> para frenar y golpear en área.',
    '<strong>Meta:</strong> Resiste <strong>65 segundos</strong> (5 oleadas) manteniendo con vida el Árbol Neón.'
  ]
});


// ==========================================
// MODULE: js/modules/games/game08-trineo-turbo.js
// ==========================================
/**
 * Minijuego 08: Trineo Turbo Vicefest (3-Lane Neon Highway · 60 FPS)
 * ---------------------------------------------------------------------------
 * - Autopista vertical Vicefest de 3 carriles sobre Leonida.
 * - Las palabras normales de #imarixu (sin comandos ! ni /):
 *   * izquierda / centro / derecha -> cambian el carril del trineo (también ← → / A-D).
 *   * turbo / nitro / rapido / fuego / volar -> disparan Nitro (x1.7 velocidad + invulnerable)
 *     y colocan rampas turbo ⚡ en la pista.
 *   * hielo / muro / grinch / carbon / trampa -> generan obstáculos en la pista (+15 caos).
 *   * regalo / estrella / oro -> generan estrellas de bonificación en los carriles.
 * - Meta: recorrer 2.400m en 65 segundos antes de agotar las 3 vidas.
 */





const G08_LEFT = new Set(['izquierda', 'izq', 'oeste', 'l1', 'uno']);
const G08_CENTER = new Set(['centro', 'medio', 'recto', 'l2', 'dos']);
const G08_RIGHT = new Set(['derecha', 'der', 'este', 'l3', 'tres']);
const G08_TURBO = new Set(['turbo', 'nitro', 'rapido', 'fuego', 'volar', 'boost', 'acelerar', 'salto']);
const G08_OBSTACLE = new Set(['hielo', 'muro', 'grinch', 'carbon', 'trampa', 'cono', 'obstaculo', 'roca']);
const G08_STAR = new Set(['regalo', 'estrella', 'oro', 'rampa', 'premio', 'navidad']);

class Game08TrineoTurbo extends BaseMinigame {
  mount() {
    super.mount();
    this.duration = 65;
    this.targetDistance = 2400;
    this._resetState();
    this._buildUI();
    this._setupCanvas();
    this._bindEvents();
    this._syncChatContext();
    this.startLoop((dt) => this._tickAndRender(dt));
  }

  _resetState() {
    this.phase = 'playing'; // playing | won | lost
    this.timeLeft = this.duration;
    this.distance = 0;
    this.speed = 210; // px/s base road speed
    this.turboTimer = 0;
    this.invulnTimer = 0;
    this.lives = 3;
    this.score = 0;
    this.lane = 1; // 0 = left, 1 = center, 2 = right
    this.visualLane = 1;
    this.roadScroll = 0;
    this.entities = []; // { lane, y, kind: 'obstacle'|'turbo'|'star', icon, label }
    this.popups = [];
    this.playerScores = new Map();
    this.spawnTimer = 0.7;
    this.animTime = 0;
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">🛷 REGLAS</span>
          <span>Recorre <strong>${this.targetDistance}m</strong> en ${this.duration}s. El chat (o <strong>← → / A-D</strong>) cambia carriles (<em>izquierda, centro, derecha</em>), activa <em>turbo/nitro</em> o lanza <em>hielo/grinch/regalo</em> a la pista.</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">DISTANCIA (${this.targetDistance}m)</span>
            <span class="chip-val cyan" data-role="distance">0 m</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">VELOCIDAD</span>
            <span class="chip-val gold" data-role="speed">120 km/h</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">ESCUDOS</span>
            <span class="chip-val pink" data-role="lives">❤️❤️❤️</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">PUNTOS</span>
            <span class="chip-val green" data-role="score">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">TIEMPO</span>
            <span class="chip-val pink" data-role="timer">${this.duration}s</span>
          </div>
        </div>

        <div class="ag-timer-bar"><div class="ag-timer-fill" data-role="progress-fill" style="width:0%"></div></div>

        <div class="ag-canvas-wrap ag-canvas-tall" data-role="canvas-wrap"></div>

        <div class="ag-status-line" data-role="status">🛷 ¡Pista abierta! Escribe izquierda, centro, derecha, turbo, hielo o regalo en #imarixu.</div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-cyan" data-role="btn-left"><span>⬅</span> Izq</button>
            <button type="button" class="fn-btn fn-btn-gold" data-role="btn-turbo"><span>⚡</span> Turbo</button>
            <button type="button" class="fn-btn fn-btn-cyan" data-role="btn-right">Der <span>➡</span></button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elDistance = q('distance');
    this.elSpeed = q('speed');
    this.elLives = q('lives');
    this.elScore = q('score');
    this.elTimer = q('timer');
    this.elProgressFill = q('progress-fill');
    this.elStatus = q('status');
    this.elLeaderboard = q('leaderboard');
    this.btnLeft = q('btn-left');
    this.btnTurbo = q('btn-turbo');
    this.btnRight = q('btn-right');
  }

  _setupCanvas() {
    const wrap = this.container.querySelector('[data-role="canvas-wrap"]');
    this._bgCache = null;
    this.canvasCtrl = this.createResponsiveCanvas(wrap, {
      minHeight: 330,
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
    grad.addColorStop(0, '#0a031d');
    grad.addColorStop(1, '#1c0834');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);

    // 3-lane highway asphalt centered on canvas
    const roadW = Math.min(460, width * 0.72);
    const roadLeft = (width - roadW) * 0.5;
    g.fillStyle = '#120b24';
    g.fillRect(roadLeft, 0, roadW, height);

    // Neon road borders
    g.fillStyle = '#ff007f';
    g.fillRect(roadLeft - 4, 0, 4, height);
    g.fillStyle = '#00f0ff';
    g.fillRect(roadLeft + roadW, 0, 4, height);

    this._roadLeft = roadLeft;
    this._roadW = roadW;
    this._bgCache = bg;
  }

  _syncChatContext() {
    this.updateChatContext({
      chatHint: 'Carriles: izquierda, centro, derecha · Boost: turbo, nitro · Pista: hielo, muro, regalo.',
      keywords: ['izquierda', 'centro', 'derecha', 'turbo', 'hielo', 'regalo'],
      simPhrases: ['turbo', 'izquierda', 'derecha', 'centro', 'nitro rapido', 'hielo', 'regalo', 'muro']
    });
  }

  _bindEvents() {
    this.scope.on(window, 'keydown', (e) => {
      if (this.phase !== 'playing') return;
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') this._shiftLane(this.lane - 1);
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') this._shiftLane(this.lane + 1);
      if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') this._activateTurbo('Streamer', '#ffe600', null);
    });

    this.scope.on(this.btnLeft, 'click', () => { this.audio.playClick(); this._shiftLane(this.lane - 1); });
    this.scope.on(this.btnRight, 'click', () => { this.audio.playClick(); this._shiftLane(this.lane + 1); });
    this.scope.on(this.btnTurbo, 'click', () => { this.audio.playClick(); this._activateTurbo('Streamer', '#ffe600', null); });

    this.scope.onChatEvent((payload) => {
      if (this.phase !== 'playing') return;
      this._handleChatControl(payload);
    });
  }

  _shiftLane(target) {
    this.lane = Math.max(0, Math.min(2, target));
  }

  _activateTurbo(user, color, payload) {
    this.turboTimer = Math.min(4.5, this.turboTimer + 2.4);
    this._award(user, color, 35);
    this.audio.playTone(900, 'triangle', 0.1, 0, 0.3);
    this._spawnEntity('turbo', this.lane, '⚡', 'TURBO');
    if (payload) {
      this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: '⚡ NITRO +35', accent: 'gold' });
    }
    this._addPopup('⚡ NITRO TURBO!', '#ffe600');
    this._renderLeaderboard();
  }

  _handleChatControl(payload) {
    if (payload.words.some((w) => G08_LEFT.has(w))) {
      this._shiftLane(0);
      this._award(payload.displayName, payload.userColor, 15);
      this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: '⬅ CARRIL 1', accent: 'cyan' });
      this._renderLeaderboard();
      return;
    }
    if (payload.words.some((w) => G08_CENTER.has(w))) {
      this._shiftLane(1);
      this._award(payload.displayName, payload.userColor, 15);
      this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: '⬆ CARRIL 2', accent: 'cyan' });
      this._renderLeaderboard();
      return;
    }
    if (payload.words.some((w) => G08_RIGHT.has(w))) {
      this._shiftLane(2);
      this._award(payload.displayName, payload.userColor, 15);
      this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: '➡ CARRIL 3', accent: 'cyan' });
      this._renderLeaderboard();
      return;
    }
    if (payload.words.some((w) => G08_TURBO.has(w))) {
      this._activateTurbo(payload.displayName, payload.userColor, payload);
      return;
    }
    if (payload.words.some((w) => G08_OBSTACLE.has(w))) {
      const randLane = Math.floor(Math.random() * 3);
      this._spawnEntity('obstacle', randLane, '🧊', payload.primaryWord.toUpperCase().slice(0, 7));
      this._award(payload.displayName, payload.userColor, 20);
      this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: '🧊 OBSTÁCULO', accent: 'pink' });
      this._renderLeaderboard();
      return;
    }
    if (payload.words.some((w) => G08_STAR.has(w))) {
      const randLane = Math.floor(Math.random() * 3);
      this._spawnEntity('star', randLane, '🎁', '+80');
      this._award(payload.displayName, payload.userColor, 25);
      this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: '🎁 BONUS', accent: 'gold' });
      this._renderLeaderboard();
    }
  }

  _spawnEntity(kind, lane, icon, label) {
    const maxEnt = perfManager.isFluid() ? 10 : 18;
    if (this.entities.length >= maxEnt) this.entities.shift();
    this.entities.push({ kind, lane, y: -32, icon, label });
  }

  _award(name, color, pts) {
    this.score += pts;
    const key = name.toLowerCase();
    const cur = this.playerScores.get(key) || { name, color: color || '#00f0ff', score: 0 };
    cur.score += pts;
    cur.name = name;
    this.playerScores.set(key, cur);
  }

  _addPopup(text, color) {
    if (this.popups.length > 10) this.popups.shift();
    this.popups.push({ text, color, life: 1.0, maxLife: 1.0 });
  }

  _updateHUD() {
    if (this.elDistance) this.elDistance.textContent = `${Math.floor(this.distance)} m`;
    const kmh = Math.round((this.speed * (this.turboTimer > 0 ? 1.65 : 1)) * 0.65);
    if (this.elSpeed) this.elSpeed.textContent = `${kmh} km/h`;
    if (this.elLives) this.elLives.textContent = this.lives > 0 ? '❤️'.repeat(this.lives) : '💀';
    if (this.elScore) this.elScore.textContent = String(this.score);
    if (this.elProgressFill) {
      this.elProgressFill.style.width = `${Math.min(100, (this.distance / this.targetDistance) * 100)}%`;
    }
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score).slice(0, 4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">🛷 Copilotos: escribe izquierda/centro/derecha o turbo...</span>';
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

  _finishRace(won) {
    this.phase = won ? 'won' : 'lost';
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score)[0];
    const mvp = top ? top.name : 'Pilotos de #imarixu';
    if (won) {
      if (this.elStatus) this.elStatus.textContent = `🏁 ¡META DE ${this.targetDistance}m ALCANZADA! Puntos: ${this.score} · Copiloto MVP: ${mvp}`;
      this.triggerVictory({ winner: mvp, score: this.score, avgSpeed: '0.7' });
    } else {
      this.audio.playWrong();
      if (this.elStatus) this.elStatus.textContent = `💥 Carrera terminada en ${Math.floor(this.distance)}m. ¡Pulsa Reiniciar para volver a acelerar!`;
    }
  }

  _tickAndRender(dt) {
    this.animTime += dt;
    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    const roadW = this._roadW || Math.min(460, width * 0.72);
    const roadLeft = this._roadLeft || (width - roadW) * 0.5;
    const laneW = roadW / 3;
    const laneCenter = (l) => roadLeft + laneW * (l + 0.5);
    const sledY = height - 62;

    if (this.phase === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (this.elTimer) this.elTimer.textContent = `${Math.ceil(this.timeLeft)}s`;

      if (this.turboTimer > 0) this.turboTimer = Math.max(0, this.turboTimer - dt);
      if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);

      const curSpeed = this.speed * (this.turboTimer > 0 ? 1.7 : 1);
      this.speed = Math.min(340, this.speed + dt * 2.2);
      this.distance += curSpeed * dt * 0.16;
      this.roadScroll = (this.roadScroll + curSpeed * dt) % 44;

      this.visualLane += (this.lane - this.visualLane) * Math.min(1, dt * 13);

      // Ambient traffic/stars
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawnTimer = Math.max(0.55, 1.15 - (this.distance / this.targetDistance) * 0.45);
        const r = Math.random();
        const l = Math.floor(Math.random() * 3);
        if (r < 0.6) this._spawnEntity('obstacle', l, '🪨', 'CARBÓN');
        else if (r < 0.85) this._spawnEntity('star', l, '🎁', '+60');
        else this._spawnEntity('turbo', l, '⚡', 'NITRO');
      }

      // Update entities & collisions
      for (let i = this.entities.length - 1; i >= 0; i--) {
        const e = this.entities[i];
        e.y += curSpeed * dt;
        if (e.y > height + 40) {
          if (e.kind === 'obstacle') this.score += 10; // dodge bonus
          this.entities.splice(i, 1);
          continue;
        }

        if (Math.abs(e.y - sledY) < 34 && Math.abs(e.lane - this.visualLane) < 0.42) {
          if (e.kind === 'obstacle') {
            if (this.turboTimer > 0) {
              this.score += 50;
              this.audio.playTone(840, 'triangle', 0.06, 0, 0.25);
              this._addPopup('💥 SMASH +50!', '#ffe600');
            } else if (this.invulnTimer <= 0) {
              this.lives--;
              this.invulnTimer = 1.6;
              this.audio.playWrong();
              this._addPopup('💥 IMPACTO -1 ❤️', '#ff1e42');
              if (this.lives <= 0) {
                this.entities.splice(i, 1);
                this._finishRace(false);
                break;
              }
            }
          } else if (e.kind === 'turbo') {
            this.turboTimer = Math.min(4.5, this.turboTimer + 2.0);
            this.score += 40;
            this.audio.playTone(920, 'triangle', 0.08, 0, 0.28);
            this._addPopup('⚡ TURBO +40!', '#ffe600');
          } else if (e.kind === 'star') {
            this.score += 80;
            this.audio.playCorrect();
            this._addPopup('🎁 +80 PTS!', '#00f0ff');
          }
          this.entities.splice(i, 1);
        }
      }

      if (this.distance >= this.targetDistance && this.phase === 'playing') {
        this._finishRace(true);
      } else if (this.timeLeft <= 0 && this.phase === 'playing') {
        this._finishRace(false);
      }
      this._updateHUD();
    }

    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    // Animated lane dividers
    ctx.strokeStyle = 'rgba(255, 230, 0, 0.35)';
    ctx.lineWidth = 3;
    ctx.setLineDash([22, 22]);
    ctx.lineDashOffset = -this.roadScroll;
    ctx.beginPath();
    ctx.moveTo(roadLeft + laneW, 0);
    ctx.lineTo(roadLeft + laneW, height);
    ctx.moveTo(roadLeft + laneW * 2, 0);
    ctx.lineTo(roadLeft + laneW * 2, height);
    ctx.stroke();
    ctx.setLineDash([]);

    // Draw road entities
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const e of this.entities) {
      const ex = laneCenter(e.lane);
      const col = e.kind === 'obstacle' ? '#ff1e42' : (e.kind === 'turbo' ? '#ffe600' : '#00f0ff');
      ctx.fillStyle = 'rgba(15, 7, 32, 0.9)';
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(ex, e.y, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = '22px sans-serif';
      ctx.fillText(e.icon, ex, e.y + 1);
      ctx.font = '700 10px "Rajdhani", sans-serif';
      ctx.fillStyle = col;
      ctx.fillText(e.label, ex, e.y - 30);
    }

    // Draw Sleigh
    const sx = laneCenter(this.visualLane);
    if (this.turboTimer > 0) {
      // Nitro flame trail
      ctx.fillStyle = 'rgba(255, 230, 0, 0.45)';
      ctx.beginPath();
      ctx.moveTo(sx - 18, sledY + 20);
      ctx.lineTo(sx + 18, sledY + 20);
      ctx.lineTo(sx, sledY + 54 + Math.sin(this.animTime * 30) * 8);
      ctx.closePath();
      ctx.fill();
    }

    const blink = this.invulnTimer > 0 && Math.floor(this.animTime * 16) % 2 === 0;
    if (!blink) {
      ctx.fillStyle = this.turboTimer > 0 ? 'rgba(255, 230, 0, 0.35)' : 'rgba(255, 0, 127, 0.32)';
      ctx.strokeStyle = this.turboTimer > 0 ? '#ffe600' : '#00f0ff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(sx - 28, sledY - 24, 56, 48, 14);
      ctx.fill();
      ctx.stroke();

      ctx.font = '30px sans-serif';
      ctx.fillText('🛷', sx, sledY + 1);
    }

    // Floating popups
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.popups.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = p.life / p.maxLife;
      ctx.font = '700 17px "Luckiest Guy", sans-serif';
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, sx, sledY - 40 - (1 - p.life / p.maxLife) * 34);
    }
    ctx.globalAlpha = 1;
  }

  reset() {
    this._resetState();
    this._updateHUD();
    this._renderLeaderboard();
    if (this.elStatus) {
      this.elStatus.textContent = '🛷 ¡Nueva carrera Vicefest! Escribe izquierda, centro, derecha, turbo, hielo o regalo.';
    }
  }
}

gameRegistry.register('game-08', Game08TrineoTurbo, {
  title: 'Trineo Turbo',
  subtitle: 'Vicefest',
  icon: '🛷',
  category: 'Arcade Canvas',
  accent: 'cyan',
  implemented: true,
  chatMode: 'Palabras de carril, nitro y obstáculos sobre la autopista neón',
  description: 'Acelera sobre la autopista de Vice City: el chat cambia carriles, dispara Nitro o lanza obstáculos y regalos.',
  chatHint: 'Carriles: izquierda, centro, derecha · Boost: turbo, nitro · Pista: hielo, muro, regalo.',
  keywords: ['izquierda', 'centro', 'derecha', 'turbo', 'hielo', 'regalo'],
  instructions: [
    '<strong>Conducción Compartida:</strong> Cambia de carril con palabras del chat (<em>izquierda, centro, derecha</em>) o teclas <strong>← → / A-D</strong>.',
    '<strong>Turbo y Caos:</strong> Escribe <em>turbo, nitro, fuego</em> para acelerar y destrozar obstáculos, o <em>hielo, muro, regalo</em> para alterar la pista.',
    '<strong>Meta:</strong> Alcanza los <strong>2.400 metros</strong> antes de que acabe el tiempo o las 3 vidas.'
  ]
});


// ==========================================
// MODULE: js/modules/games/game09-fabrica-juguetes.js
// ==========================================
/**
 * Minijuego 09: Fábrica de Juguetes Caótica (Conveyor Assembly · 60 FPS)
 * ---------------------------------------------------------------------------
 * - Cinta transportadora navideña en Canvas contrarreloj.
 * - Cada pedido exige asignar 3 elementos con palabras normales de #imarixu
 *   (sin comandos ! ni /):
 *   1. PIEZA (oso, robot, tren, cohete, dron, guitarra)
 *   2. COLOR (rojo, cian, oro, rosa, verde, azul)
 *   3. ACABADO (lazo, luz, brillo, turbo, sello, caja)
 * - Cuando el chat escribe cada palabra correcta, el brazo robótico ensambla
 *   la pieza sobre el paquete en movimiento (+30 pts; pedido completo +120 pts +3s).
 */





const G09_PIECES = [
  { key: 'oso', label: 'OSO', icon: '🧸' },
  { key: 'robot', label: 'ROBOT', icon: '🤖' },
  { key: 'tren', label: 'TREN', icon: '🚂' },
  { key: 'cohete', label: 'COHETE', icon: '🚀' },
  { key: 'dron', label: 'DRON', icon: '🛸' },
  { key: 'guitarra', label: 'GUITARRA', icon: '🎸' }
];

const G09_COLORS = [
  { key: 'rojo', label: 'ROJO', hex: '#ff1e42' },
  { key: 'cian', label: 'CIAN', hex: '#00f0ff' },
  { key: 'oro', label: 'ORO', hex: '#ffe600' },
  { key: 'rosa', label: 'ROSA', hex: '#ff007f' },
  { key: 'verde', label: 'VERDE', hex: '#00e676' },
  { key: 'azul', label: 'AZUL', hex: '#3b82f6' }
];

const G09_FINISHES = [
  { key: 'lazo', label: 'LAZO', icon: '🎀' },
  { key: 'luz', label: 'LUZ', icon: '💡' },
  { key: 'brillo', label: 'BRILLO', icon: '✨' },
  { key: 'turbo', label: 'TURBO', icon: '⚡' },
  { key: 'sello', label: 'SELLO', icon: '🏷️' },
  { key: 'caja', label: 'CAJA', icon: '📦' }
];

class Game09FabricaJuguetes extends BaseMinigame {
  mount() {
    super.mount();
    this.duration = 75;
    this.targetOrders = 8;
    this._resetState();
    this._buildUI();
    this._setupCanvas();
    this._bindEvents();
    this._spawnNextOrder();
    this.startLoop((dt) => this._tickAndRender(dt));
  }

  _resetState() {
    this.phase = 'playing'; // playing | won | lost
    this.timeLeft = this.duration;
    this.delivered = 0;
    this.missed = 0;
    this.score = 0;
    this.beltOffset = 0;
    this.order = null;
    this.crateX = 0.08; // 0..1 across belt
    this.crateSpeed = 0.055; // fraction/sec
    this.laserFlash = 0;
    this.laserColor = '#00f0ff';
    this.popups = [];
    this.playerScores = new Map();
    this.animTime = 0;
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">🏭 REGLAS</span>
          <span>Ensambla <strong>${this.targetOrders} juguetes</strong> antes de que caigan de la cinta: el chat de <strong>#imarixu</strong> escribe la <strong>PIEZA</strong>, el <strong>COLOR</strong> y el <strong>ACABADO</strong> pedidos (+30 cada paso, +120 y +3s al completar).</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">ENTREGADOS</span>
            <span class="chip-val green" data-role="delivered">0 / ${this.targetOrders}</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">PUNTOS</span>
            <span class="chip-val gold" data-role="score">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">FALLIDOS</span>
            <span class="chip-val pink" data-role="missed">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">TIEMPO</span>
            <span class="chip-val cyan" data-role="timer">${this.duration}s</span>
          </div>
        </div>

        <div class="ag-timer-bar"><div class="ag-timer-fill" data-role="timer-fill"></div></div>

        <div class="ag-song-board ag-compact-board">
          <div class="ag-board-meta">
            <span class="ag-pill-pink">📋 PEDIDO EN CINTA</span>
            <div class="ag-order-steps" data-role="order-steps"></div>
          </div>
        </div>

        <div class="ag-canvas-wrap ag-canvas-tall" data-role="canvas-wrap"></div>

        <div class="ag-status-line" data-role="status">🏭 ¡Cinta en marcha! Escribe las 3 palabras del pedido en #imarixu.</div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-cyan" data-role="btn-assist"><span>🦾</span> Ensamblar Paso</button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elDelivered = q('delivered');
    this.elScore = q('score');
    this.elMissed = q('missed');
    this.elTimer = q('timer');
    this.elTimerFill = q('timer-fill');
    this.elOrderSteps = q('order-steps');
    this.elStatus = q('status');
    this.elLeaderboard = q('leaderboard');
    this.btnAssist = q('btn-assist');
  }

  _setupCanvas() {
    const wrap = this.container.querySelector('[data-role="canvas-wrap"]');
    this._bgCache = null;
    this.canvasCtrl = this.createResponsiveCanvas(wrap, {
      minHeight: 280,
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
    grad.addColorStop(0, '#130729');
    grad.addColorStop(0.65, '#1f0c3a');
    grad.addColorStop(1, '#0b0417');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);

    // Overhead robotic gantry rail
    g.fillStyle = '#251a40';
    g.fillRect(0, 26, width, 16);
    g.fillStyle = '#00f0ff';
    g.fillRect(0, 42, width, 3);

    // Conveyor belt bed
    const beltY = height * 0.72;
    g.fillStyle = '#18132c';
    g.fillRect(0, beltY, width, 34);
    g.fillStyle = '#ff007f';
    g.fillRect(0, beltY, width, 3);
    g.fillStyle = '#ffe600';
    g.fillRect(0, beltY + 32, width, 3);

    // Delivery chute on right
    g.fillStyle = 'rgba(0, 230, 118, 0.2)';
    g.fillRect(width - 54, beltY - 88, 54, 88);
    g.strokeStyle = '#00e676';
    g.lineWidth = 2;
    g.strokeRect(width - 54, beltY - 88, 54, 88);

    this._bgCache = bg;
  }

  _bindEvents() {
    this.scope.on(this.btnAssist, 'click', () => {
      if (this.phase !== 'playing' || !this.order) return;
      this.audio.playClick();
      if (!this.order.hasPiece) this._applyStep('piece', 'Streamer', '#00f0ff', null);
      else if (!this.order.hasColor) this._applyStep('color', 'Streamer', '#ffe600', null);
      else if (!this.order.hasFinish) this._applyStep('finish', 'Streamer', '#ff007f', null);
    });

    this.scope.onChatEvent((payload) => {
      if (this.phase !== 'playing' || !this.order) return;
      let matchedAny = false;

      if (!this.order.hasPiece && payload.words.includes(this.order.piece.key)) {
        this._applyStep('piece', payload.displayName, payload.userColor, payload);
        matchedAny = true;
      }
      if (this.order && !this.order.hasColor && payload.words.includes(this.order.color.key)) {
        this._applyStep('color', payload.displayName, payload.userColor, payload);
        matchedAny = true;
      }
      if (this.order && !this.order.hasFinish && payload.words.includes(this.order.finish.key)) {
        this._applyStep('finish', payload.displayName, payload.userColor, payload);
        matchedAny = true;
      }

      if (!matchedAny) {
        // Check if viewer wrote another toy/color word -> fun chaotic sticker +5
        const isFactoryWord = payload.words.some((w) =>
          G09_PIECES.some((p) => p.key === w) ||
          G09_COLORS.some((c) => c.key === w) ||
          G09_FINISHES.some((f) => f.key === w)
        );
        if (isFactoryWord) {
          this._award(payload.displayName, payload.userColor, 5);
          this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: '🎨 CAOS +5', accent: 'pink' });
          this._addPopup(`🎨 ${payload.primaryWord.toUpperCase()}?`, '#ff66b2');
          this._renderLeaderboard();
        }
      }
    });
  }

  _spawnNextOrder() {
    const piece = G09_PIECES[Math.floor(Math.random() * G09_PIECES.length)];
    const color = G09_COLORS[Math.floor(Math.random() * G09_COLORS.length)];
    const finish = G09_FINISHES[Math.floor(Math.random() * G09_FINISHES.length)];

    this.order = {
      piece,
      color,
      finish,
      hasPiece: false,
      hasColor: false,
      hasFinish: false
    };
    this.crateX = 0.08;
    this.crateSpeed = Math.min(0.095, 0.052 + this.delivered * 0.005);

    this.updateChatContext({
      chatHint: `Ensambla este pedido escribiendo: ${piece.key}, ${color.key} y ${finish.key}.`,
      keywords: [piece.key, color.key, finish.key],
      simPhrases: [piece.key, color.key, finish.key, `${piece.key} ${color.key}`, `${color.key} ${finish.key}`]
    });

    this._renderOrderSteps();
    this._updateHUD();
  }

  _applyStep(step, user, userColor, payload) {
    if (!this.order) return;
    let label = '';
    let col = '#00f0ff';

    if (step === 'piece') {
      this.order.hasPiece = true;
      label = `${this.order.piece.icon} ${this.order.piece.label}`;
      col = '#00f0ff';
    } else if (step === 'color') {
      this.order.hasColor = true;
      label = `🎨 ${this.order.color.label}`;
      col = this.order.color.hex;
    } else if (step === 'finish') {
      this.order.hasFinish = true;
      label = `${this.order.finish.icon} ${this.order.finish.label}`;
      col = '#ffe600';
    }

    this.laserFlash = 0.35;
    this.laserColor = col;
    this._award(user, userColor, 30);
    this.audio.playTone(740, 'triangle', 0.08, 0, 0.28);
    this._addPopup(label, col);
    if (payload) {
      this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: `${label} +30`, accent: 'cyan' });
    }

    this._renderOrderSteps();
    this._renderLeaderboard();

    if (this.order.hasPiece && this.order.hasColor && this.order.hasFinish) {
      this.delivered++;
      this.timeLeft = Math.min(this.duration, this.timeLeft + 3);
      this._award(user, userColor, 120);
      this.audio.playCorrect();
      this.confetti.blast(40);
      this._addPopup('📦 ¡ENTREGADO +120!', '#00e676');
      if (this.elStatus) {
        this.elStatus.textContent = `🎉 ¡Pedido #${this.delivered} completado por ${user} (+120 pts · +3s)!`;
      }
      if (this.delivered >= this.targetOrders) {
        this._finishFactory(true);
      } else {
        this._spawnNextOrder();
      }
    }
    this._updateHUD();
  }

  _renderOrderSteps() {
    if (!this.elOrderSteps || !this.order) return;
    const o = this.order;
    this.elOrderSteps.innerHTML = `
      <span class="ag-pill-${o.hasPiece ? 'gold' : 'cyan'}">${o.hasPiece ? '✅' : '1️⃣'} ${o.piece.icon} ${o.piece.label}</span>
      <span class="ag-pill-${o.hasColor ? 'gold' : 'cyan'}">${o.hasColor ? '✅' : '2️⃣'} 🎨 ${o.color.label}</span>
      <span class="ag-pill-${o.hasFinish ? 'gold' : 'cyan'}">${o.hasFinish ? '✅' : '3️⃣'} ${o.finish.icon} ${o.finish.label}</span>
    `;
  }

  _award(name, color, pts) {
    this.score += pts;
    const key = name.toLowerCase();
    const cur = this.playerScores.get(key) || { name, color: color || '#00f0ff', score: 0 };
    cur.score += pts;
    cur.name = name;
    this.playerScores.set(key, cur);
  }

  _addPopup(text, color) {
    if (this.popups.length > (perfManager.isFluid() ? 8 : 16)) this.popups.shift();
    this.popups.push({ text, color, x: this.crateX, life: 1.2, maxLife: 1.2 });
  }

  _updateHUD() {
    if (this.elDelivered) this.elDelivered.textContent = `${this.delivered} / ${this.targetOrders}`;
    if (this.elScore) this.elScore.textContent = String(this.score);
    if (this.elMissed) this.elMissed.textContent = String(this.missed);
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score).slice(0, 4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">🧝 Elfos maestros: escribe pieza, color y acabado...</span>';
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

  _finishFactory(won) {
    this.phase = won ? 'won' : 'lost';
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score)[0];
    const mvp = top ? top.name : 'Elfos de #imarixu';
    if (won) {
      if (this.elStatus) this.elStatus.textContent = `🏭 ¡PRODUCCIÓN COMPLETADA! ${this.delivered} juguetes listos · Elfo MVP: ${mvp}`;
      this.triggerVictory({ winner: mvp, score: this.score, avgSpeed: '0.8' });
    } else {
      this.audio.playWrong();
      if (this.elStatus) this.elStatus.textContent = `⏰ Turno finalizado: ${this.delivered}/${this.targetOrders} entregados. Pulsa Reiniciar.`;
    }
  }

  _tickAndRender(dt) {
    this.animTime += dt;
    if (this.laserFlash > 0) this.laserFlash = Math.max(0, this.laserFlash - dt);

    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    const beltY = height * 0.72;

    if (this.phase === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (this.elTimer) this.elTimer.textContent = `${Math.ceil(this.timeLeft)}s`;
      if (this.elTimerFill) {
        const pct = (this.timeLeft / this.duration) * 100;
        this.elTimerFill.style.width = `${pct}%`;
        this.elTimerFill.classList.toggle('is-urgent', pct < 25);
      }

      this.beltOffset = (this.beltOffset + dt * 95) % 36;
      this.crateX += this.crateSpeed * dt;

      if (this.crateX >= 0.89) {
        // Missed incomplete crate!
        this.missed++;
        this.audio.playWrong();
        this._addPopup('❌ INCOMPLETO!', '#ff1e42');
        if (this.elStatus) this.elStatus.textContent = '⚠️ ¡Un juguete cayó sin terminar! Nuevo pedido en la cinta.';
        this._spawnNextOrder();
      }

      if (this.timeLeft <= 0) {
        this._finishFactory(false);
      }
    }

    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    // Moving conveyor rollers
    ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
    for (let x = this.beltOffset - 36; x < width; x += 36) {
      ctx.fillRect(x, beltY + 12, 16, 8);
    }

    // Draw moving toy crate & robotic assembler arm above it
    const cx = this.crateX * width;
    const crateW = 104;
    const crateH = 82;
    const cy = beltY - crateH * 0.5;

    // Overhead arm sliding to follow crate
    ctx.strokeStyle = '#9aa8cc';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(cx, 44);
    ctx.lineTo(cx, cy - crateH * 0.5 - 24);
    ctx.stroke();

    ctx.fillStyle = '#00f0ff';
    ctx.fillRect(cx - 14, cy - crateH * 0.5 - 30, 28, 12);

    // Assembly laser beam when chat assigns a part
    if (this.laserFlash > 0) {
      ctx.globalAlpha = this.laserFlash / 0.35;
      ctx.strokeStyle = this.laserColor;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(cx, cy - crateH * 0.5 - 18);
      ctx.lineTo(cx, cy);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Toy Crate body
    const o = this.order;
    const fillCol = o && o.hasColor ? o.color.hex : '#261a44';
    ctx.fillStyle = fillCol;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(cx - crateW * 0.5, cy - crateH * 0.5, crateW, crateH, 12);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (o) {
      ctx.font = '32px sans-serif';
      ctx.fillText(o.hasPiece ? o.piece.icon : '❓', cx, cy - 4);
      if (o.hasFinish) {
        ctx.font = '22px sans-serif';
        ctx.fillText(o.finish.icon, cx + 34, cy - 28);
      }
      const doneCount = (o.hasPiece ? 1 : 0) + (o.hasColor ? 1 : 0) + (o.hasFinish ? 1 : 0);
      ctx.font = '700 11px "Rajdhani", sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(`${doneCount}/3 LISTO`, cx, cy + 28);
    }

    // Popups
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.popups.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = p.life / p.maxLife;
      ctx.font = '700 16px "Luckiest Guy", sans-serif';
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x * width, cy - 60 - (1 - p.life / p.maxLife) * 32);
    }
    ctx.globalAlpha = 1;
  }

  reset() {
    this._resetState();
    this._spawnNextOrder();
    this._renderLeaderboard();
    if (this.elStatus) {
      this.elStatus.textContent = '🏭 ¡Nueva jornada en la fábrica! Escribe pieza, color y acabado en #imarixu.';
    }
  }
}

gameRegistry.register('game-09', Game09FabricaJuguetes, {
  title: 'Fábrica de Juguetes',
  subtitle: 'Caótica',
  icon: '🏭',
  category: 'Estrategia',
  accent: 'gold',
  implemented: true,
  chatMode: 'Palabras de pieza, color y acabado ensamblan juguetes en la cinta',
  description: 'Cinta de producción contrarreloj donde el chat asigna piezas, colores y acabados para completar pedidos.',
  chatHint: 'Escribe la PIEZA, COLOR y ACABADO del pedido activo para ensamblar el juguete.',
  keywords: ['oso', 'robot', 'rojo', 'cian', 'lazo', 'brillo'],
  instructions: [
    '<strong>Lee el Pedido en Cinta:</strong> Cada caja pide 3 palabras exactas: una <strong>Pieza</strong>, un <strong>Color</strong> y un <strong>Acabado</strong>.',
    '<strong>Ensamblaje por Chat (#imarixu):</strong> Cada palabra correcta dispara el brazo láser (+30 pts); completar las 3 entrega el juguete (+120 pts y +3s).',
    '<strong>Meta:</strong> Entrega <strong>8 juguetes</strong> antes de que acabe el turno.'
  ]
});


// ==========================================
// MODULE: js/modules/games/game10-copos-malditos.js
// ==========================================
/**
 * Minijuego 10: Esquiva los Copos Malditos (Chat-Mutated Dodge Arena · 60 FPS)
 * ---------------------------------------------------------------------------
 * - Sobrevive 60 segundos esquivando copos malditos (ratón/táctil o WASD/←→↑↓).
 * - Las palabras escritas en #imarixu (sin comandos ! ni /) mutan la arena en vivo:
 *   * TAMAÑO: gigante / grande / mega (1.6x) vs mini / pequeno / micro (0.6x)
 *   * GRAVEDAD: gravedad / pesado / rapido (1.65x) vs flotar / luna / lento (0.5x)
 *   * PATRÓN: espiral / zigzag / rebote / lluvia / calma (estrella dorada)
 */





const G10_BIG = new Set(['gigante', 'grande', 'enorme', 'mega', 'gordo', 'titan']);
const G10_MINI = new Set(['mini', 'pequeno', 'chico', 'micro', 'enano', 'diminuto']);
const G10_HEAVY = new Set(['gravedad', 'pesado', 'rapido', 'plomo', 'caida', 'turbo', 'veloz']);
const G10_FLOAT = new Set(['flotar', 'luna', 'lento', 'suave', 'pluma', 'espacio', 'baja']);
const G10_SPIRAL = new Set(['espiral', 'remolino', 'giro', 'vortex', 'torbellino']);
const G10_ZIGZAG = new Set(['zigzag', 'rayo', 'vibora', 'ondas', 'curva']);
const G10_BOUNCE = new Set(['rebote', 'caos', 'locura', 'pinball', 'rebotar']);
const G10_RAIN = new Set(['lluvia', 'recto', 'tormenta', 'ventisca', 'granizo']);
const G10_CALM = new Set(['calma', 'escudo', 'estrella', 'ayuda', 'oro', 'paz']);

class Game10CoposMalditos extends BaseMinigame {
  mount() {
    super.mount();
    this.duration = 60;
    this._resetState();
    this._buildUI();
    this._setupCanvas();
    this._bindEvents();
    this._syncChatContext();
    this.startLoop((dt) => this._tickAndRender(dt));
  }

  _resetState() {
    this.phase = 'playing'; // playing | won | lost
    this.timeLeft = this.duration;
    this.lives = 3;
    this.score = 0;
    this.invulnTimer = 0;
    this.sizeScale = 1.0;
    this.gravityScale = 1.0;
    this.pattern = 'lluvia'; // lluvia | zigzag | espiral | rebote
    this.windX = 0;
    this.mutatorTimer = 0;

    this.px = 0.5;
    this.py = 0.78;
    this.targetX = 0.5;
    this.targetY = 0.78;
    this.keys = { up: false, down: false, left: false, right: false };

    this.flakes = [];
    this.stars = [];
    this.playerScores = new Map();
    this.spawnTimer = 0.4;
    this.starTimer = 5.0;
    this.spiralAngle = 0;
    this.animTime = 0;
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">❄️ REGLAS</span>
          <span>Esquiva durante <strong>${this.duration}s</strong> (<strong>ratón / WASD / flechas</strong>). El chat de <strong>#imarixu</strong> muta <strong>Tamaño</strong> (<em>gigante/mini</em>), <strong>Gravedad</strong> (<em>pesado/luna</em>) y <strong>Patrón</strong> (<em>espiral, zigzag, rebote, calma</em>).</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">VIDAS</span>
            <span class="chip-val pink" data-role="lives">❤️❤️❤️</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">MUTADORES ACTIVOS</span>
            <span class="chip-val cyan" data-role="mutators">1.0x · LLUVIA</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">PUNTOS</span>
            <span class="chip-val gold" data-role="score">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">SOBREVIVIR</span>
            <span class="chip-val green" data-role="timer">${this.duration}s</span>
          </div>
        </div>

        <div class="ag-timer-bar"><div class="ag-timer-fill" data-role="timer-fill"></div></div>

        <div class="ag-canvas-wrap ag-canvas-tall" data-role="canvas-wrap"></div>

        <div class="ag-status-line" data-role="status">❄️ ¡Sobrevive a los copos malditos! El chat puede mutar tamaño, gravedad y patrón en vivo.</div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-cyan" data-role="btn-pattern"><span>🌀</span> Cambiar Patrón</button>
            <button type="button" class="fn-btn fn-btn-gold" data-role="btn-star"><span>⭐</span> Soltar Estrella</button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elLives = q('lives');
    this.elMutators = q('mutators');
    this.elScore = q('score');
    this.elTimer = q('timer');
    this.elTimerFill = q('timer-fill');
    this.elStatus = q('status');
    this.elLeaderboard = q('leaderboard');
    this.btnPattern = q('btn-pattern');
    this.btnStar = q('btn-star');
  }

  _setupCanvas() {
    const wrap = this.container.querySelector('[data-role="canvas-wrap"]');
    this._bgCache = null;
    this.canvasCtrl = this.createResponsiveCanvas(wrap, {
      minHeight: 330,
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
    grad.addColorStop(0, '#07112b');
    grad.addColorStop(0.55, '#130b33');
    grad.addColorStop(1, '#090314');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);

    g.strokeStyle = 'rgba(0, 240, 255, 0.08)';
    g.lineWidth = 1;
    g.beginPath();
    for (let x = 0; x < width; x += 50) { g.moveTo(x, 0); g.lineTo(x, height); }
    for (let y = 0; y < height; y += 50) { g.moveTo(0, y); g.lineTo(width, y); }
    g.stroke();

    this._bgCache = bg;
  }

  _syncChatContext() {
    this.updateChatContext({
      chatHint: 'Tamaño: gigante, mini · Gravedad: pesado, luna · Patrón: espiral, zigzag, rebote, calma.',
      keywords: ['gigante', 'mini', 'luna', 'pesado', 'espiral', 'zigzag', 'rebote', 'calma'],
      simPhrases: ['gigante', 'mini', 'luna flotar', 'pesado rapido', 'espiral', 'zigzag', 'rebote', 'calma estrella']
    });
  }

  _bindEvents() {
    const canvas = this.canvasCtrl.canvas;

    const movePointer = (clientX, clientY) => {
      if (this.phase !== 'playing') return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      this.targetX = Math.max(0.05, Math.min(0.95, (clientX - rect.left) / rect.width));
      this.targetY = Math.max(0.08, Math.min(0.92, (clientY - rect.top) / rect.height));
    };

    this.scope.on(canvas, 'mousemove', (e) => movePointer(e.clientX, e.clientY));
    this.scope.on(canvas, 'touchmove', (e) => {
      if (e.touches && e.touches[0]) movePointer(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });

    this.scope.on(window, 'keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') this.keys.left = true;
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') this.keys.right = true;
      if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') this.keys.up = true;
      if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') this.keys.down = true;
    });
    this.scope.on(window, 'keyup', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') this.keys.left = false;
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') this.keys.right = false;
      if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') this.keys.up = false;
      if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') this.keys.down = false;
    });

    this.scope.on(this.btnPattern, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      const order = ['lluvia', 'zigzag', 'espiral', 'rebote'];
      this.pattern = order[(order.indexOf(this.pattern) + 1) % order.length];
      this.mutatorTimer = 8;
      this._updateHUD();
    });

    this.scope.on(this.btnStar, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      this._spawnStar();
    });

    this.scope.onChatEvent((payload) => {
      if (this.phase !== 'playing') return;
      this._handleChatMutation(payload);
    });
  }

  _handleChatMutation(payload) {
    let applied = null;
    let accent = 'cyan';

    if (payload.words.some((w) => G10_BIG.has(w))) {
      this.sizeScale = 1.6;
      this.mutatorTimer = 7;
      applied = '❄️ COPOS GIGANTES (1.6x)';
      accent = 'pink';
    } else if (payload.words.some((w) => G10_MINI.has(w))) {
      this.sizeScale = 0.6;
      this.mutatorTimer = 7;
      applied = '✨ COPOS MINI (0.6x)';
      accent = 'cyan';
    } else if (payload.words.some((w) => G10_HEAVY.has(w))) {
      this.gravityScale = 1.65;
      this.mutatorTimer = 7;
      applied = '⬇️ GRAVEDAD ALTA (1.65x)';
      accent = 'pink';
    } else if (payload.words.some((w) => G10_FLOAT.has(w))) {
      this.gravityScale = 0.5;
      this.mutatorTimer = 7;
      applied = '🌙 GRAVEDAD LUNAR (0.5x)';
      accent = 'cyan';
    } else if (payload.words.some((w) => G10_SPIRAL.has(w))) {
      this.pattern = 'espiral';
      this.mutatorTimer = 8;
      applied = '🌀 PATRÓN ESPIRAL';
      accent = 'pink';
    } else if (payload.words.some((w) => G10_ZIGZAG.has(w))) {
      this.pattern = 'zigzag';
      this.mutatorTimer = 8;
      applied = '⚡ PATRÓN ZIGZAG';
      accent = 'gold';
    } else if (payload.words.some((w) => G10_BOUNCE.has(w))) {
      this.pattern = 'rebote';
      this.mutatorTimer = 8;
      applied = '🪩 PATRÓN REBOTE';
      accent = 'pink';
    } else if (payload.words.some((w) => G10_RAIN.has(w))) {
      this.pattern = 'lluvia';
      this.mutatorTimer = 8;
      applied = '🌧️ PATRÓN LLUVIA';
      accent = 'cyan';
    } else if (payload.words.some((w) => G10_CALM.has(w))) {
      this.gravityScale = 0.65;
      this.sizeScale = 0.8;
      this.mutatorTimer = 6;
      this._spawnStar();
      applied = '⭐ ESTRELLA + CALMA';
      accent = 'gold';
    } else {
      // Any other normal word adds subtle wind drift
      this.windX = (Math.random() - 0.5) * 140;
      this._award(payload.displayName, payload.userColor, 10);
      this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: '💨 VIENTO', accent: 'cyan' });
      this._renderLeaderboard();
      return;
    }

    this._award(payload.displayName, payload.userColor, 25);
    this.audio.playTone(accent === 'pink' ? 480 : 760, 'triangle', 0.08, 0, 0.26);
    this.markChatHit(payload, { matchedWords: payload.words.slice(0, 2), tag: applied, accent });
    if (this.elStatus) {
      this.elStatus.textContent = `${applied} activado por ${payload.displayName}!`;
    }
    this._updateHUD();
    this._renderLeaderboard();
  }

  _spawnFlake() {
    const { width, height } = this.canvasCtrl.getSize();
    const maxFlakes = perfManager.isFluid() ? 22 : 38;
    if (this.flakes.length >= maxFlakes) this.flakes.shift();

    const baseR = 11 + Math.random() * 5;
    if (this.pattern === 'espiral') {
      this.spiralAngle += 0.65;
      const spd = 115 * this.gravityScale;
      this.flakes.push({
        x: width * 0.5,
        y: 26,
        vx: Math.cos(this.spiralAngle) * spd,
        vy: Math.abs(Math.sin(this.spiralAngle)) * spd + 65 * this.gravityScale,
        r: baseR,
        phase: this.spiralAngle,
        bounces: 0,
        color: '#ff007f'
      });
    } else if (this.pattern === 'rebote') {
      this.flakes.push({
        x: 30 + Math.random() * (width - 60),
        y: -14,
        vx: (Math.random() < 0.5 ? -1 : 1) * (95 + Math.random() * 65),
        vy: (105 + Math.random() * 55) * this.gravityScale,
        r: baseR,
        phase: Math.random() * 6,
        bounces: 2,
        color: '#ffe600'
      });
    } else {
      this.flakes.push({
        x: 20 + Math.random() * (width - 40),
        y: -16,
        vx: this.windX * 0.35,
        vy: (125 + Math.random() * 75) * this.gravityScale,
        r: baseR,
        phase: Math.random() * Math.PI * 2,
        bounces: 0,
        color: this.pattern === 'zigzag' ? '#00f0ff' : '#d6f5ff'
      });
    }
  }

  _spawnStar() {
    const { width, height } = this.canvasCtrl.getSize();
    if (this.stars.length >= 3) return;
    this.stars.push({
      x: 50 + Math.random() * (width - 100),
      y: 70 + Math.random() * (height - 130),
      life: 9.0
    });
  }

  _award(name, color, pts) {
    const key = name.toLowerCase();
    const cur = this.playerScores.get(key) || { name, color: color || '#00f0ff', score: 0 };
    cur.score += pts;
    cur.name = name;
    this.playerScores.set(key, cur);
  }

  _updateHUD() {
    if (this.elLives) this.elLives.textContent = this.lives > 0 ? '❤️'.repeat(this.lives) : '💀';
    if (this.elScore) this.elScore.textContent = String(Math.floor(this.score));
    if (this.elMutators) {
      this.elMutators.textContent = `T:${this.sizeScale.toFixed(1)}x · G:${this.gravityScale.toFixed(1)}x · ${this.pattern.toUpperCase()}`;
    }
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score).slice(0, 4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">❄️ Mutadores del chat: gigante, mini, luna, espiral...</span>';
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

  _finishSurvival(won) {
    this.phase = won ? 'won' : 'lost';
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score)[0];
    const mvp = top ? top.name : 'Chat de #imarixu';
    if (won) {
      if (this.elStatus) this.elStatus.textContent = `🏆 ¡SOBREVIVISTE LOS ${this.duration}s! Puntos: ${Math.floor(this.score)} · Arquitecto del caos: ${mvp}`;
      this.triggerVictory({ winner: mvp, score: Math.floor(this.score), avgSpeed: '0.8' });
    } else {
      this.audio.playWrong();
      if (this.elStatus) this.elStatus.textContent = `❄️ ¡Congelado! Aguantaste ${(this.duration - this.timeLeft).toFixed(1)}s (${Math.floor(this.score)} pts). Pulsa Reiniciar.`;
    }
  }

  _tickAndRender(dt) {
    this.animTime += dt;
    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    if (this.phase === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      this.score += dt * 12;
      if (this.elTimer) this.elTimer.textContent = `${Math.ceil(this.timeLeft)}s`;
      if (this.elTimerFill) {
        const pct = (this.timeLeft / this.duration) * 100;
        this.elTimerFill.style.width = `${pct}%`;
      }

      if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);
      if (this.mutatorTimer > 0) {
        this.mutatorTimer = Math.max(0, this.mutatorTimer - dt);
        if (this.mutatorTimer === 0) {
          this.sizeScale = 1.0;
          this.gravityScale = 1.0;
          this.windX = 0;
        }
      }

      // Keyboard movement
      const kSpd = 0.78 * dt;
      if (this.keys.left) this.targetX = Math.max(0.05, this.targetX - kSpd);
      if (this.keys.right) this.targetX = Math.min(0.95, this.targetX + kSpd);
      if (this.keys.up) this.targetY = Math.max(0.08, this.targetY - kSpd);
      if (this.keys.down) this.targetY = Math.min(0.92, this.targetY + kSpd);

      this.px += (this.targetX - this.px) * Math.min(1, dt * 14);
      this.py += (this.targetY - this.py) * Math.min(1, dt * 14);

      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this._spawnFlake();
        this.spawnTimer = this.pattern === 'espiral' ? 0.26 : 0.34;
      }

      this.starTimer -= dt;
      if (this.starTimer <= 0) {
        this.starTimer = 6.5;
        this._spawnStar();
      }

      const playerX = this.px * width;
      const playerY = this.py * height;
      const playerR = 16;

      // Update collectibles
      for (let i = this.stars.length - 1; i >= 0; i--) {
        const st = this.stars[i];
        st.life -= dt;
        if (st.life <= 0) {
          this.stars.splice(i, 1);
          continue;
        }
        if (Math.hypot(st.x - playerX, st.y - playerY) < playerR + 18) {
          this.score += 100;
          this.audio.playCorrect();
          this.stars.splice(i, 1);
        }
      }

      // Update cursed flakes
      for (let i = this.flakes.length - 1; i >= 0; i--) {
        const f = this.flakes[i];
        const effR = f.r * this.sizeScale;
        const zig = this.pattern === 'zigzag' ? Math.sin(this.animTime * 6 + f.phase) * 165 : 0;
        f.x += (f.vx + zig) * dt;
        f.y += f.vy * dt;

        if (f.bounces > 0 && (f.x < effR || f.x > width - effR)) {
          f.vx *= -1;
          f.x = Math.max(effR, Math.min(width - effR, f.x));
          f.bounces--;
        }

        if (f.y > height + 36 || f.x < -60 || f.x > width + 60) {
          this.flakes.splice(i, 1);
          continue;
        }

        if (this.invulnTimer <= 0 && Math.hypot(f.x - playerX, f.y - playerY) < playerR + effR * 0.78) {
          this.lives--;
          this.invulnTimer = 1.5;
          this.audio.playWrong();
          this.flakes.splice(i, 1);
          if (this.lives <= 0) {
            this._finishSurvival(false);
            break;
          }
        }
      }

      if (this.timeLeft <= 0 && this.phase === 'playing') {
        this._finishSurvival(true);
      }
      this._updateHUD();
    }

    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Draw Stars
    for (const st of this.stars) {
      ctx.fillStyle = 'rgba(255, 230, 0, 0.22)';
      ctx.beginPath();
      ctx.arc(st.x, st.y, 20 + Math.sin(this.animTime * 6) * 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = '24px sans-serif';
      ctx.fillText('⭐', st.x, st.y + 1);
    }

    // Draw Cursed Snowflakes
    for (const f of this.flakes) {
      const effR = f.r * this.sizeScale;
      ctx.fillStyle = 'rgba(20, 8, 40, 0.82)';
      ctx.strokeStyle = f.color;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(f.x, f.y, effR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = `${Math.max(12, Math.round(effR * 1.25))}px sans-serif`;
      ctx.fillText('❄️', f.x, f.y + 1);
    }

    // Draw Player Core
    const px = this.px * width;
    const py = this.py * height;
    const blink = this.invulnTimer > 0 && Math.floor(this.animTime * 16) % 2 === 0;
    if (!blink) {
      ctx.fillStyle = 'rgba(0, 240, 255, 0.28)';
      ctx.strokeStyle = '#ffe600';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(px, py, 20, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = '24px sans-serif';
      ctx.fillText('🎅', px, py + 1);
    }
  }

  reset() {
    this._resetState();
    this._updateHUD();
    this._renderLeaderboard();
    if (this.elStatus) {
      this.elStatus.textContent = '❄️ ¡Nueva partida! El chat muta tamaño, gravedad y patrón en tiempo real.';
    }
  }
}

gameRegistry.register('game-10', Game10CoposMalditos, {
  title: 'Esquiva los Copos',
  subtitle: 'Malditos',
  icon: '❄️',
  category: 'Supervivencia',
  accent: 'pink',
  implemented: true,
  chatMode: 'Palabras del chat mutan tamaño, gravedad y patrón de los copos',
  description: 'Arena de esquiva contrarreloj donde el chat modifica el tamaño, la gravedad y el patrón de los copos malditos.',
  chatHint: 'Tamaño: gigante, mini · Gravedad: pesado, luna · Patrón: espiral, zigzag, rebote, calma.',
  keywords: ['gigante', 'mini', 'luna', 'pesado', 'espiral', 'zigzag', 'rebote', 'calma'],
  instructions: [
    '<strong>Esquiva 60 Segundos:</strong> Muévete con el ratón, pantalla táctil o <strong>WASD / Flechas</strong> y recoge estrellas doradas (+100 pts).',
    '<strong>El Chat Muta la Física:</strong> Escribe <em>gigante/mini</em> (tamaño), <em>pesado/luna</em> (gravedad) o <em>espiral/zigzag/rebote/calma</em> (patrón).',
    '<strong>Sin Comandos:</strong> Solo texto normal en <strong>#imarixu</strong> para controlar el caos invernal.'
  ]
});


// ==========================================
// MODULE: js/modules/games/game11-cadena-navidena.js
// ==========================================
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

class Game11CadenaNavidena extends BaseMinigame {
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


// ==========================================
// MODULE: js/modules/games/game12-torre-luces.js
// ==========================================
/**
 * Minijuego 12: Torre de Luces (Chat Stacking & Weight Physics · 60 FPS)
 * ---------------------------------------------------------------------------
 * - Las palabras normales de #imarixu (sin comandos ! ni /) apilan bloques
 *   luminosos de colores hacia el cielo navideño de Leonida:
 *   * Palabras largas (>= 7 letras) -> Bloque XL Estable + Multiplicador (x2..x4)!
 *   * Palabras repetidas            -> Añaden PESO/SOBRECARGA (+22%) y balanceo;
 *     si llega al 100%, los 2 bloques superiores caen!
 *   * Palabras de color (rojo, cian, oro, rosa, verde, azul) -> Armonía +20 pts.
 * - Meta: construir una torre de 18 pisos en 70 segundos.
 */




const G12_COLOR_MAP = {
  rojo: '#ff1e42',
  cian: '#00f0ff',
  oro: '#ffe600',
  dorado: '#ffe600',
  rosa: '#ff007f',
  verde: '#00e676',
  azul: '#3b82f6',
  morado: '#a855f7',
  blanco: '#f0f9ff'
};

const G12_NEON_PALETTE = ['#ff007f', '#00f0ff', '#ffe600', '#00e676', '#a855f7', '#ff6600'];

class Game12TorreLuces extends BaseMinigame {
  mount() {
    super.mount();
    this.duration = 70;
    this.targetFloors = 18;
    this._resetState();
    this._buildUI();
    this._setupCanvas();
    this._bindEvents();
    this._syncChatContext();
    this.startLoop((dt) => this._tickAndRender(dt));
  }

  _resetState() {
    this.phase = 'playing'; // playing | won | lost
    this.timeLeft = this.duration;
    this.blocks = []; // { word, author, color, w, h, isHeavy, isXL, yOffset, dropAnim }
    this.wordCounts = new Map();
    this.weight = 0; // 0..100 overload risk
    this.multiplier = 1;
    this.score = 0;
    this.cameraY = 0;
    this.swayAngle = 0;
    this.popups = [];
    this.playerScores = new Map();
    this.animTime = 0;
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">🗼 REGLAS</span>
          <span>Apila <strong>${this.targetFloors} pisos</strong> en ${this.duration}s: cada palabra de <strong>#imarixu</strong> añade un bloque de luz; <strong>palabras largas (7+ letras)</strong> suben el <strong>Multiplicador</strong> y estabilizan, pero <strong>palabras repetidas</strong> añaden peso y pueden derrumbar pisos.</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">ALTURA (META ${this.targetFloors})</span>
            <span class="chip-val green" data-role="floors">0 / ${this.targetFloors}</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">MULTIPLICADOR</span>
            <span class="chip-val gold" data-role="mult">x1</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">PESO / RIESGO</span>
            <span class="chip-val pink" data-role="weight">0%</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">PUNTOS</span>
            <span class="chip-val cyan" data-role="score">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">TIEMPO</span>
            <span class="chip-val pink" data-role="timer">${this.duration}s</span>
          </div>
        </div>

        <div class="ag-timer-bar"><div class="ag-alarm-fill" data-role="weight-fill" style="width:0%"></div></div>

        <div class="ag-canvas-wrap ag-canvas-tall" data-role="canvas-wrap"></div>

        <div class="ag-status-line" data-role="status">🗼 ¡Empieza la Torre de Luces! Usa palabras largas y variadas (sin repetir) en #imarixu.</div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-gold" data-role="btn-xl"><span>✨</span> Bloque XL</button>
            <button type="button" class="fn-btn fn-btn-cyan" data-role="btn-stabilize"><span>⚖️</span> Equilibrar</button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elFloors = q('floors');
    this.elMult = q('mult');
    this.elWeight = q('weight');
    this.elWeightFill = q('weight-fill');
    this.elScore = q('score');
    this.elTimer = q('timer');
    this.elStatus = q('status');
    this.elLeaderboard = q('leaderboard');
    this.btnXL = q('btn-xl');
    this.btnStabilize = q('btn-stabilize');
  }

  _setupCanvas() {
    const wrap = this.container.querySelector('[data-role="canvas-wrap"]');
    this._bgCache = null;
    this.canvasCtrl = this.createResponsiveCanvas(wrap, {
      minHeight: 330,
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
    grad.addColorStop(0, '#07061e');
    grad.addColorStop(0.65, '#190b38');
    grad.addColorStop(1, '#0c041c');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);

    // Subtle stars
    g.fillStyle = 'rgba(255, 255, 255, 0.5)';
    for (let i = 0; i < 35; i++) {
      const sx = ((i * 97) % width);
      const sy = ((i * 53) % (height * 0.7));
      g.fillRect(sx, sy, 2, 2);
    }
    this._bgCache = bg;
  }

  _syncChatContext() {
    this.updateChatContext({
      chatHint: 'Palabras largas (7+ letras) = Multiplicador x2-x4 · Colores = brillo extra · ¡Evita repetir!',
      keywords: ['guirnalda', 'estrella', 'nochebuena', 'cian', 'oro', 'rosa'],
      simPhrases: ['guirnalda', 'nochebuena', 'villancico', 'chocolate', 'estrella oro', 'trineo cian', 'campana rosa', 'polvoron']
    });
  }

  _bindEvents() {
    this.scope.on(this.btnXL, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      const words = ['guirnalda', 'estrella', 'nochebuena', 'villancico', 'chocolate', 'chimenea'];
      const pick = words[Math.floor(Math.random() * words.length)] + String(this.blocks.length + 1);
      this._stackWord(pick, 'Streamer', '#ffe600', null, null);
    });

    this.scope.on(this.btnStabilize, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      this.weight = Math.max(0, this.weight - 24);
      this._updateHUD();
    });

    this.scope.onChatEvent((payload) => {
      if (this.phase !== 'playing') return;
      const colorKey = payload.words.find((w) => Object.prototype.hasOwnProperty.call(G12_COLOR_MAP, w));
      const longest = [...payload.words].sort((a, b) => b.length - a.length)[0] || payload.primaryWord;
      this._stackWord(longest, payload.displayName, payload.userColor, colorKey, payload);
    });
  }

  _stackWord(word, user, userColor, colorKey, payload) {
    const prevCount = this.wordCounts.get(word) || 0;
    this.wordCounts.set(word, prevCount + 1);

    const isRepeated = prevCount > 0;
    const isXL = word.length >= 7 && !isRepeated;
    const color = colorKey ? G12_COLOR_MAP[colorKey] : G12_NEON_PALETTE[this.blocks.length % G12_NEON_PALETTE.length];

    let tag = '🧱 BLOQUE';
    let accent = 'cyan';
    let pts = 25;

    if (isRepeated) {
      this.weight = Math.min(100, this.weight + 24);
      this.multiplier = Math.max(1, this.multiplier - 1);
      pts = 10;
      tag = '⚖️ PESADO +24%';
      accent = 'pink';
      this.audio.playTone(320, 'sawtooth', 0.09, 0, 0.22);
    } else if (isXL) {
      this.multiplier = Math.min(4, this.multiplier + 1);
      this.weight = Math.max(0, this.weight - 14);
      pts = 40 * this.multiplier;
      tag = `✨ XL x${this.multiplier} +${pts}`;
      accent = 'gold';
      this.audio.playTone(860, 'triangle', 0.09, 0, 0.3);
    } else {
      this.weight = Math.max(0, this.weight - 6);
      pts = (colorKey ? 35 : 25) * this.multiplier;
      tag = colorKey ? `💡 COLOR +${pts}` : `🧱 +${pts}`;
      accent = 'cyan';
      this.audio.playTone(640 + Math.min(300, this.blocks.length * 14), 'triangle', 0.07, 0, 0.25);
    }

    const blockW = isXL ? 185 : (isRepeated ? 115 : Math.min(168, 96 + word.length * 9));
    this.blocks.push({
      word: word.toUpperCase().slice(0, 12),
      author: user,
      color,
      w: blockW,
      h: 26,
      isHeavy: isRepeated,
      isXL,
      dropAnim: 1.0
    });

    this._award(user, userColor, pts);
    if (payload) {
      this.markChatHit(payload, { matchedWords: [word], tag, accent });
    }
    this._addPopup(tag, color);

    // Check weight collapse!
    if (this.weight >= 100 && this.blocks.length >= 2) {
      this.blocks.splice(-2, 2);
      this.weight = 35;
      this.multiplier = 1;
      this.audio.playWrong();
      this._addPopup('💥 ¡SOBREPESO! -2 PISOS', '#ff1e42');
      if (this.elStatus) {
        this.elStatus.textContent = '💥 ¡Demasiadas palabras repetidas! Cayeron 2 pisos. ¡Usad palabras nuevas y largas!';
      }
    } else if (this.elStatus) {
      this.elStatus.textContent = `🗼 Piso ${this.blocks.length}/${this.targetFloors}: "${word.toUpperCase()}" por ${user} (${tag})`;
    }

    this._updateHUD();
    this._renderLeaderboard();

    if (this.blocks.length >= this.targetFloors) {
      this._finishTower(true);
    }
  }

  _award(name, color, pts) {
    this.score += pts;
    const key = name.toLowerCase();
    const cur = this.playerScores.get(key) || { name, color: color || '#00f0ff', score: 0 };
    cur.score += pts;
    cur.name = name;
    this.playerScores.set(key, cur);
  }

  _addPopup(text, color) {
    if (this.popups.length > 10) this.popups.shift();
    this.popups.push({ text, color, life: 1.1, maxLife: 1.1 });
  }

  _updateHUD() {
    if (this.elFloors) this.elFloors.textContent = `${this.blocks.length} / ${this.targetFloors}`;
    if (this.elMult) this.elMult.textContent = `x${this.multiplier}`;
    if (this.elWeight) this.elWeight.textContent = `${Math.round(this.weight)}%`;
    if (this.elScore) this.elScore.textContent = String(this.score);
    if (this.elWeightFill) {
      this.elWeightFill.style.width = `${this.weight}%`;
      this.elWeightFill.classList.toggle('is-danger', this.weight >= 65);
    }
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score).slice(0, 4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">🗼 Arquitectos: escribe palabras largas para multiplicar...</span>';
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

  _finishTower(won) {
    this.phase = won ? 'won' : 'lost';
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score)[0];
    const mvp = top ? top.name : 'Arquitectos de #imarixu';
    if (won) {
      if (this.elStatus) this.elStatus.textContent = `🌟 ¡TORRE DE ${this.targetFloors} PISOS CORONADA! Puntos: ${this.score} · MVP: ${mvp}`;
      this.triggerVictory({ winner: mvp, score: this.score, avgSpeed: '0.8' });
    } else {
      this.audio.playWrong();
      if (this.elStatus) this.elStatus.textContent = `⏰ Tiempo agotado en ${this.blocks.length}/${this.targetFloors} pisos. Pulsa Reiniciar.`;
    }
  }

  _tickAndRender(dt) {
    this.animTime += dt;
    if (this.phase === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (this.elTimer) this.elTimer.textContent = `${Math.ceil(this.timeLeft)}s`;
      if (this.timeLeft <= 0) this._finishTower(false);
    }

    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    const floorH = 28;
    const towerHeight = this.blocks.length * floorH;
    const targetCam = Math.max(0, towerHeight - (height - 120));
    this.cameraY += (targetCam - this.cameraY) * Math.min(1, dt * 6);

    const baseY = height - 28 + this.cameraY;
    const cx = width * 0.5;
    const swayAmp = (this.weight / 100) * 18 + Math.min(8, this.blocks.length * 0.4);
    this.swayAngle = Math.sin(this.animTime * (1.8 + this.weight * 0.02)) * swayAmp;

    // Ground neon pedestal
    ctx.fillStyle = '#25154a';
    ctx.fillRect(cx - 120, baseY, 240, 18);
    ctx.fillStyle = '#00f0ff';
    ctx.fillRect(cx - 120, baseY, 240, 3);

    // Draw stacked light blocks
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i];
      if (b.dropAnim > 0) b.dropAnim = Math.max(0, b.dropAnim - dt * 5);
      const ratio = (i + 1) / Math.max(1, this.blocks.length);
      const bx = cx + this.swayAngle * ratio * ratio;
      const by = baseY - (i + 1) * floorH - b.dropAnim * 48;

      if (by > height + 40 || by < -40) continue;

      ctx.fillStyle = b.isHeavy ? 'rgba(255, 30, 66, 0.32)' : 'rgba(18, 9, 36, 0.92)';
      ctx.strokeStyle = b.color;
      ctx.lineWidth = b.isXL ? 3 : 2;
      ctx.beginPath();
      ctx.roundRect(bx - b.w * 0.5, by, b.w, b.h, 7);
      ctx.fill();
      ctx.stroke();

      // Side fairy light bulbs on each block
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.arc(bx - b.w * 0.5 + 9, by + b.h * 0.5, 4, 0, Math.PI * 2);
      ctx.arc(bx + b.w * 0.5 - 9, by + b.h * 0.5, 4, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = '700 12px "Rajdhani", sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(b.word, bx, by + b.h * 0.5 + 1);
    }

    // Star crown at target height line
    const targetY = baseY - this.targetFloors * floorH;
    if (targetY > 10 && targetY < height - 10) {
      ctx.strokeStyle = 'rgba(255, 230, 0, 0.55)';
      ctx.setLineDash([8, 6]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(40, targetY);
      ctx.lineTo(width - 40, targetY);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = '700 12px "Rajdhani", sans-serif';
      ctx.fillStyle = '#ffe600';
      ctx.fillText(`⭐ META: ${this.targetFloors} PISOS`, cx, targetY - 12);
    }

    // Popups
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.popups.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = p.life / p.maxLife;
      ctx.font = '700 16px "Luckiest Guy", sans-serif';
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, cx, 42 + (1 - p.life / p.maxLife) * -18);
    }
    ctx.globalAlpha = 1;
  }

  reset() {
    this._resetState();
    this._updateHUD();
    this._renderLeaderboard();
    if (this.elStatus) {
      this.elStatus.textContent = '🗼 ¡Torre reiniciada! Escribe palabras largas y variadas en #imarixu.';
    }
  }
}

gameRegistry.register('game-12', Game12TorreLuces, {
  title: 'Torre de Luces',
  subtitle: 'Neón',
  icon: '🗼',
  category: 'Arcade Canvas',
  accent: 'gold',
  implemented: true,
  chatMode: 'Palabras apilan bloques luminosos; largas multiplican y repetidas suman peso',
  description: 'Apila bloques de luces navideñas hasta el cielo: palabras largas dan multiplicador y las repetidas añaden peso.',
  chatHint: 'Palabras largas (7+ letras) = Multiplicador x2-x4 · Colores = brillo extra · ¡Evita repetir!',
  keywords: ['guirnalda', 'estrella', 'nochebuena', 'cian', 'oro', 'rosa'],
  instructions: [
    '<strong>Apila 18 Pisos:</strong> Cada palabra normal escrita en <strong>#imarixu</strong> añade un bloque iluminado a la torre.',
    '<strong>Largas vs Repetidas:</strong> Palabras largas (7+ letras) suben el <strong>Multiplicador</strong> y equilibran; palabras repetidas aumentan el peso y pueden derrumbar pisos.',
    '<strong>Colores Neón:</strong> Mencionar <em>rojo, cian, oro, rosa, verde, azul</em> da brillo y puntos extra.'
  ]
});


// ==========================================
// MODULE: js/modules/games/game13-mapa-tesoro.js
// ==========================================
/**
 * Minijuego 13: Mapa del Tesoro Invernal (Chat Coordinates & Radar Dig · 60 FPS)
 * ---------------------------------------------------------------------------
 * - Cuadrícula invernal 6x5 (A1..F5) con 5 Cofres Legendarios 👑, 6 Regalos 🎁
 *   y 4 Trampas de Carbón 🪨 enterrados bajo la nieve.
 * - Las palabras normales de #imarixu (sin comandos ! ni /) excavan el mapa:
 *   * Coordenadas directas: a1..f5 (o "b 3") excavan esa casilla exacta.
 *   * Direcciones: norte, sur, este, oeste, centro, esquina mueven y excavan.
 *   * Radar / Brujula / Mapa / Pista: lanza un pulso sonar que indica qué zona
 *     está 🔥 MUY CALIENTE respecto al cofre más cercano (+20 pts).
 *   * Cualquier otra palabra excavadora: cava la casilla asociada automáticamente.
 * - También clic directo sobre cualquier casilla del Canvas.
 */




const G13_COLS = ['A', 'B', 'C', 'D', 'E', 'F'];
const G13_ROWS = 5;
const G13_RADAR_WORDS = new Set(['radar', 'brujula', 'mapa', 'pista', 'sonar', 'buscar', 'escanear']);

class Game13MapaTesoro extends BaseMinigame {
  mount() {
    super.mount();
    this.duration = 75;
    this.targetChests = 5;
    this._resetState();
    this._buildUI();
    this._setupCanvas();
    this._bindEvents();
    this._syncChatContext();
    this.startLoop((dt) => this._tickAndRender(dt));
  }

  _resetState() {
    this.phase = 'playing'; // playing | won | lost
    this.timeLeft = this.duration;
    this.chestsFound = 0;
    this.dugCount = 0;
    this.score = 0;
    this.cursor = { c: 2, r: 2 };
    this.pings = [];
    this.playerScores = new Map();
    this.animTime = 0;

    // Build 6x5 board
    const total = G13_COLS.length * G13_ROWS;
    const pool = [
      ...new Array(this.targetChests).fill('chest'),
      ...new Array(6).fill('gift'),
      ...new Array(4).fill('coal'),
      ...new Array(total - this.targetChests - 10).fill('snow')
    ].sort(() => Math.random() - 0.5);

    this.grid = [];
    for (let r = 0; r < G13_ROWS; r++) {
      for (let c = 0; c < G13_COLS.length; c++) {
        this.grid.push({
          c,
          r,
          coord: `${G13_COLS[c]}${r + 1}`,
          type: pool[r * G13_COLS.length + c],
          dug: false,
          heat: 0, // 0 cold, 1 warm, 2 hot
          revealAnim: 0,
          by: ''
        });
      }
    }
  }

  _getCell(c, r) {
    if (c < 0 || c >= G13_COLS.length || r < 0 || r >= G13_ROWS) return null;
    return this.grid[r * G13_COLS.length + c];
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">🗺️ REGLAS</span>
          <span>Desentierra los <strong>${this.targetChests} Cofres 👑</strong> en ${this.duration}s: el chat de <strong>#imarixu</strong> escribe coordenadas (<em>a1..f5</em>), rumbos (<em>norte, sur, este, oeste, centro</em>) o <em>radar / brujula</em> para detectar calor.</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">COFRES 👑</span>
            <span class="chip-val gold" data-role="chests">0 / ${this.targetChests}</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">EXCAVADAS</span>
            <span class="chip-val cyan" data-role="dug">0 / 30</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">PUNTOS</span>
            <span class="chip-val green" data-role="score">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">TIEMPO</span>
            <span class="chip-val pink" data-role="timer">${this.duration}s</span>
          </div>
        </div>

        <div class="ag-timer-bar"><div class="ag-timer-fill" data-role="timer-fill"></div></div>

        <div class="ag-canvas-wrap ag-canvas-tall" data-role="canvas-wrap"></div>

        <div class="ag-status-line" data-role="status">🗺️ ¡Mapa listo! Escribe coordenadas (ej: b3, d4, a1), norte/sur/este/oeste o "radar" en #imarixu.</div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-cyan" data-role="btn-radar"><span>📡</span> Pulso Radar</button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elChests = q('chests');
    this.elDug = q('dug');
    this.elScore = q('score');
    this.elTimer = q('timer');
    this.elTimerFill = q('timer-fill');
    this.elStatus = q('status');
    this.elLeaderboard = q('leaderboard');
    this.btnRadar = q('btn-radar');
  }

  _setupCanvas() {
    const wrap = this.container.querySelector('[data-role="canvas-wrap"]');
    this._bgCache = null;
    this.canvasCtrl = this.createResponsiveCanvas(wrap, {
      minHeight: 330,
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
    grad.addColorStop(0, '#09152d');
    grad.addColorStop(1, '#120828');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);
    this._bgCache = bg;
  }

  _syncChatContext() {
    this.updateChatContext({
      chatHint: 'Excava con coordenadas (a1..f5), direcciones (norte, sur, este, oeste) o escanea con "radar".',
      keywords: ['a1', 'c3', 'e4', 'norte', 'sur', 'radar'],
      simPhrases: ['a1', 'b2', 'c3', 'd4', 'e5', 'f2', 'b4', 'radar', 'norte', 'este', 'centro']
    });
  }

  _getGridLayout() {
    const { width, height } = this.canvasCtrl.getSize();
    const padX = 36;
    const padY = 28;
    const cellW = Math.min(92, (width - padX * 2) / G13_COLS.length);
    const cellH = Math.min(58, (height - padY * 2) / G13_ROWS);
    const gridW = cellW * G13_COLS.length;
    const gridH = cellH * G13_ROWS;
    const ox = (width - gridW) * 0.5;
    const oy = (height - gridH) * 0.5 + 8;
    return { ox, oy, cellW, cellH };
  }

  _bindEvents() {
    const canvas = this.canvasCtrl.canvas;

    this.scope.on(canvas, 'click', (e) => {
      if (this.phase !== 'playing') return;
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const { ox, oy, cellW, cellH } = this._getGridLayout();
      const c = Math.floor((x - ox) / cellW);
      const r = Math.floor((y - oy) / cellH);
      const cell = this._getCell(c, r);
      if (cell) {
        this.audio.playClick();
        this._digCell(cell, 'Streamer', '#ffd700', null);
      }
    });

    this.scope.on(this.btnRadar, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      this._triggerRadarPing('Streamer', '#00f0ff', null);
    });

    this.scope.onChatEvent((payload) => {
      if (this.phase !== 'playing') return;
      this._handleChatDig(payload);
    });
  }

  _handleChatDig(payload) {
    // 1. Radar / Sonar word
    if (payload.words.some((w) => G13_RADAR_WORDS.has(w))) {
      this._triggerRadarPing(payload.displayName, payload.userColor, payload);
      return;
    }

    // 2. Direct coordinate like "b3", "c4", "a 1"
    let targetCell = null;
    for (const w of payload.words) {
      const m = /^([a-f])([1-5])$/.exec(w);
      if (m) {
        const c = m[1].charCodeAt(0) - 97;
        const r = parseInt(m[2], 10) - 1;
        targetCell = this._getCell(c, r);
        if (targetCell) break;
      }
    }

    if (!targetCell && payload.words.length >= 2) {
      const colW = payload.words.find((w) => /^[a-f]$/.test(w));
      const rowW = payload.words.find((w) => /^[1-5]$/.test(w));
      if (colW && rowW) {
        targetCell = this._getCell(colW.charCodeAt(0) - 97, parseInt(rowW, 10) - 1);
      }
    }

    // 3. Directional movement from cursor
    if (!targetCell) {
      let { c, r } = this.cursor;
      if (payload.words.includes('norte') || payload.words.includes('arriba')) r = Math.max(0, r - 1);
      else if (payload.words.includes('sur') || payload.words.includes('abajo')) r = Math.min(G13_ROWS - 1, r + 1);
      else if (payload.words.includes('este') || payload.words.includes('derecha')) c = Math.min(G13_COLS.length - 1, c + 1);
      else if (payload.words.includes('oeste') || payload.words.includes('izquierda')) c = Math.max(0, c - 1);
      else if (payload.words.includes('centro')) { c = 2; r = 2; }
      else if (payload.words.includes('esquina')) { c = Math.random() < 0.5 ? 0 : 5; r = Math.random() < 0.5 ? 0 : 4; }
      else {
        // Hash any other normal word to an undug tile
        const undug = this.grid.filter((cell) => !cell.dug);
        if (undug.length > 0) {
          let h = 0;
          for (let i = 0; i < payload.primaryWord.length; i++) h = (h * 31 + payload.primaryWord.charCodeAt(i)) % undug.length;
          targetCell = undug[h];
        }
      }
      if (!targetCell) {
        targetCell = this._getCell(c, r);
        if (targetCell && targetCell.dug) {
          // Pick nearest undug neighbor
          const undug = this.grid.filter((cell) => !cell.dug);
          undug.sort((a, b) => (Math.abs(a.c - c) + Math.abs(a.r - r)) - (Math.abs(b.c - c) + Math.abs(b.r - r)));
          targetCell = undug[0] || targetCell;
        }
      }
    }

    if (targetCell) {
      this._digCell(targetCell, payload.displayName, payload.userColor, payload);
    }
  }

  _nearestHiddenChestDist(c, r) {
    let best = 99;
    for (const cell of this.grid) {
      if (!cell.dug && cell.type === 'chest') {
        const d = Math.abs(cell.c - c) + Math.abs(cell.r - r);
        if (d < best) best = d;
      }
    }
    return best;
  }

  _triggerRadarPing(user, color, payload) {
    const hiddenChests = this.grid.filter((cell) => !cell.dug && cell.type === 'chest');
    if (hiddenChests.length === 0) return;
    const target = hiddenChests[Math.floor(Math.random() * hiddenChests.length)];
    // Give approximate zone hint (column OR row) without giving both
    const hintText = Math.random() < 0.5
      ? `Columna ${G13_COLS[target.c]}`
      : `Fila ${target.r + 1}`;

    this.pings.push({ c: target.c, r: target.r, life: 1.4, maxLife: 1.4 });
    this._award(user, color, 20);
    this.audio.playTone(840, 'sine', 0.12, 0, 0.25);
    if (payload) {
      this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: `📡 ${hintText}`, accent: 'cyan' });
    }
    if (this.elStatus) {
      this.elStatus.textContent = `📡 ¡Sonar de ${user}! Señal dorada detectada cerca de: ${hintText}.`;
    }
    this._renderLeaderboard();
  }

  _digCell(cell, user, color, payload) {
    this.cursor = { c: cell.c, r: cell.r };
    if (cell.dug) return;

    cell.dug = true;
    cell.revealAnim = 1.0;
    cell.by = user;
    this.dugCount++;

    const dist = this._nearestHiddenChestDist(cell.c, cell.r);
    cell.heat = dist <= 1 ? 2 : (dist <= 2 ? 1 : 0);

    let tag = `❄️ ${cell.coord}`;
    let accent = 'cyan';

    if (cell.type === 'chest') {
      this.chestsFound++;
      this._award(user, color, 150);
      this.audio.playCorrect();
      this.confetti.blast(45);
      tag = `👑 COFRE ${cell.coord} +150`;
      accent = 'gold';
      if (this.elStatus) {
        this.elStatus.textContent = `👑 ¡${user} desenterró un Cofre Legendario en ${cell.coord} (${this.chestsFound}/${this.targetChests})!`;
      }
    } else if (cell.type === 'gift') {
      this._award(user, color, 50);
      this.audio.playTone(760, 'triangle', 0.08, 0, 0.28);
      tag = `🎁 REGALO ${cell.coord} +50`;
      accent = 'cyan';
      if (this.elStatus) {
        this.elStatus.textContent = `🎁 ${user} halló un regalo en ${cell.coord} (+50 pts). Calor: ${cell.heat === 2 ? '🔥 ¡ARDE!' : (cell.heat === 1 ? '🟡 Tibio' : '❄️ Frío')}`;
      }
    } else if (cell.type === 'coal') {
      this.score = Math.max(0, this.score - 20);
      this.audio.playWrong();
      tag = `🪨 CARBÓN ${cell.coord}`;
      accent = 'pink';
      if (this.elStatus) {
        this.elStatus.textContent = `🪨 ¡Ups! ${user} picó carbón congelado en ${cell.coord}.`;
      }
    } else {
      this._award(user, color, 15);
      this.audio.playTone(540, 'sine', 0.06, 0, 0.2);
      const heatLabel = cell.heat === 2 ? '🔥 ARDE' : (cell.heat === 1 ? '🟡 TIBIO' : '❄️ FRÍO');
      tag = `${cell.coord} ${heatLabel}`;
      accent = cell.heat === 2 ? 'gold' : 'cyan';
      if (this.elStatus) {
        this.elStatus.textContent = `⛏️ ${user} excavó ${cell.coord} → ${heatLabel} respecto al cofre más cercano.`;
      }
    }

    if (payload) {
      this.markChatHit(payload, { matchedWords: payload.words.slice(0, 2), tag, accent });
    }

    this._updateHUD();
    this._renderLeaderboard();

    if (this.chestsFound >= this.targetChests) {
      this._finishMap(true);
    }
  }

  _award(name, color, pts) {
    this.score += pts;
    const key = name.toLowerCase();
    const cur = this.playerScores.get(key) || { name, color: color || '#00f0ff', score: 0 };
    cur.score += pts;
    cur.name = name;
    this.playerScores.set(key, cur);
  }

  _updateHUD() {
    if (this.elChests) this.elChests.textContent = `${this.chestsFound} / ${this.targetChests}`;
    if (this.elDug) this.elDug.textContent = `${this.dugCount} / ${this.grid.length}`;
    if (this.elScore) this.elScore.textContent = String(this.score);
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score).slice(0, 4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">🗺️ Exploradores: escribe a1..f5 o radar...</span>';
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

  _finishMap(won) {
    this.phase = won ? 'won' : 'lost';
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score)[0];
    const mvp = top ? top.name : 'Exploradores de #imarixu';
    if (won) {
      if (this.elStatus) this.elStatus.textContent = `👑 ¡TODOS LOS TESOROS HALLADOS! Puntos: ${this.score} · Explorador MVP: ${mvp}`;
      this.triggerVictory({ winner: mvp, score: this.score, avgSpeed: '0.8' });
    } else {
      // Reveal remaining chests on timeout
      this.grid.forEach((cell) => { if (cell.type === 'chest') cell.dug = true; });
      this.audio.playWrong();
      if (this.elStatus) this.elStatus.textContent = `⏰ Tiempo agotado: ${this.chestsFound}/${this.targetChests} cofres encontrados. Pulsa Reiniciar.`;
    }
  }

  _tickAndRender(dt) {
    this.animTime += dt;
    if (this.phase === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (this.elTimer) this.elTimer.textContent = `${Math.ceil(this.timeLeft)}s`;
      if (this.elTimerFill) {
        const pct = (this.timeLeft / this.duration) * 100;
        this.elTimerFill.style.width = `${pct}%`;
        this.elTimerFill.classList.toggle('is-urgent', pct < 25);
      }
      if (this.timeLeft <= 0) this._finishMap(false);
    }

    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    const { ox, oy, cellW, cellH } = this._getGridLayout();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Column headers (A-F) and Row headers (1-5)
    ctx.font = '700 12px "Rajdhani", sans-serif';
    ctx.fillStyle = '#00f0ff';
    for (let c = 0; c < G13_COLS.length; c++) {
      ctx.fillText(G13_COLS[c], ox + c * cellW + cellW * 0.5, oy - 12);
    }
    for (let r = 0; r < G13_ROWS; r++) {
      ctx.fillText(String(r + 1), ox - 16, oy + r * cellH + cellH * 0.5);
    }

    // Draw grid tiles
    for (const cell of this.grid) {
      if (cell.revealAnim > 0) cell.revealAnim = Math.max(0, cell.revealAnim - dt * 3);
      const x = ox + cell.c * cellW + 3;
      const y = oy + cell.r * cellH + 3;
      const w = cellW - 6;
      const h = cellH - 6;

      const isCursor = cell.c === this.cursor.c && cell.r === this.cursor.r;
      if (!cell.dug) {
        ctx.fillStyle = 'rgba(28, 18, 56, 0.9)';
        ctx.strokeStyle = isCursor ? '#ffe600' : 'rgba(0, 240, 255, 0.35)';
        ctx.lineWidth = isCursor ? 2.5 : 1.4;
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, 8);
        ctx.fill();
        ctx.stroke();

        ctx.font = '700 12px "Rajdhani", sans-serif';
        ctx.fillStyle = 'rgba(200, 232, 255, 0.65)';
        ctx.fillText(cell.coord, x + w * 0.5, y + h * 0.5);
      } else {
        const bgCol = cell.type === 'chest'
          ? 'rgba(255, 230, 0, 0.28)'
          : (cell.type === 'gift' ? 'rgba(0, 240, 255, 0.22)' : (cell.type === 'coal' ? 'rgba(255, 30, 66, 0.24)' : 'rgba(10, 6, 22, 0.72)'));
        const strokeCol = cell.type === 'chest'
          ? '#ffe600'
          : (cell.type === 'gift' ? '#00f0ff' : (cell.type === 'coal' ? '#ff1e42' : (cell.heat === 2 ? '#ff6600' : 'rgba(255,255,255,0.12)')));

        ctx.fillStyle = bgCol;
        ctx.strokeStyle = strokeCol;
        ctx.lineWidth = cell.type === 'chest' ? 2.6 : 1.5;
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, 8);
        ctx.fill();
        ctx.stroke();

        const icon = cell.type === 'chest'
          ? '👑'
          : (cell.type === 'gift' ? '🎁' : (cell.type === 'coal' ? '🪨' : (cell.heat === 2 ? '🔥' : (cell.heat === 1 ? '🟡' : '❄️'))));
        ctx.font = cell.type === 'chest' ? '24px sans-serif' : '18px sans-serif';
        ctx.fillText(icon, x + w * 0.5, y + h * 0.5);
      }
    }

    // Radar sonar pings
    for (let i = this.pings.length - 1; i >= 0; i--) {
      const p = this.pings[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.pings.splice(i, 1);
        continue;
      }
      const px = ox + (p.c + 0.5) * cellW;
      const py = oy + (p.r + 0.5) * cellH;
      const prog = 1 - p.life / p.maxLife;
      ctx.globalAlpha = p.life / p.maxLife;
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(px, py, 12 + prog * 95, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  reset() {
    this._resetState();
    this._updateHUD();
    this._renderLeaderboard();
    if (this.elStatus) {
      this.elStatus.textContent = '🗺️ ¡Nuevo mapa invernal! Escribe coordenadas (a1..f5), rumbos o "radar".';
    }
  }
}

gameRegistry.register('game-13', Game13MapaTesoro, {
  title: 'Mapa del Tesoro',
  subtitle: 'Invernal',
  icon: '🗺️',
  category: 'Estrategia',
  accent: 'cyan',
  implemented: true,
  chatMode: 'Coordenadas (a1..f5), direcciones y sonar radar para excavar cofres',
  description: 'Excava la cuadrícula nevada de Leonida usando coordenadas y pistas del chat para desenterrar 5 cofres.',
  chatHint: 'Excava con coordenadas (a1..f5), direcciones (norte, sur, este, oeste) o escanea con "radar".',
  keywords: ['a1', 'c3', 'e4', 'norte', 'sur', 'radar'],
  instructions: [
    '<strong>Excava con Coordenadas:</strong> Escribe casillas como <em>a1, b3, d4, f5</em> o rumbos (<em>norte, sur, este, oeste, centro</em>) en <strong>#imarixu</strong>.',
    '<strong>Calor y Radar:</strong> Cada excavación indica si estás 🔥 Ardiendo, 🟡 Tibio o ❄️ Frío; escribe <em>radar</em> para lanzar un sonar.',
    '<strong>Meta:</strong> Encuentra los <strong>5 Cofres Legendarios 👑</strong> antes de que acabe el tiempo.'
  ]
});


// ==========================================
// MODULE: js/modules/games/game14-caldero-pociones.js
// ==========================================
/**
 * Minijuego 14: Caldero de Pociones Festivas (Chat Alchemy · 60 FPS)
 * ---------------------------------------------------------------------------
 * - Un caldero burbujeante en Canvas cuyo color, efectos mágicos y puntuación
 *   cambian en tiempo real según los ingredientes que escribe #imarixu
 *   (sin comandos ! ni /):
 *   * DULCE (azucar, miel, canela, cacao, jengibre, turron) -> Dorado cálido
 *   * HIELO (nieve, hielo, menta, cristal, escarcha)        -> Cian ártico
 *   * FUEGO (fuego, chispa, ponche, brasa, picante)         -> Magenta ardiente
 *   * MAGIA (estrella, oro, magia, luz, brillo, muerdago)   -> Violeta neón
 *   * CAOS  (carbon, grinch, ajo, sapo)                     -> Humo verde travieso!
 * - Meta: embotellar 6 Pociones Festivas en 75 segundos.
 */





const G14_ELEMENTS = {
  dulce: {
    label: 'DULCE', icon: '🍯', rgb: [255, 188, 0],
    words: new Set(['azucar', 'miel', 'canela', 'cacao', 'chocolate', 'jengibre', 'turron', 'galleta', 'vainilla', 'dulce', 'caramelo'])
  },
  hielo: {
    label: 'HIELO', icon: '❄️', rgb: [0, 240, 255],
    words: new Set(['nieve', 'hielo', 'menta', 'cristal', 'escarcha', 'invierno', 'frio', 'polar', 'copo'])
  },
  fuego: {
    label: 'FUEGO', icon: '🔥', rgb: [255, 30, 127],
    words: new Set(['fuego', 'chispa', 'ponche', 'brasa', 'picante', 'calor', 'llama', 'sidra', 'vino', 'especias'])
  },
  magia: {
    label: 'MAGIA', icon: '✨', rgb: [168, 70, 255],
    words: new Set(['estrella', 'oro', 'magia', 'luz', 'brillo', 'muerdago', 'hada', 'neon', 'polvo', 'suerte', 'deseo'])
  }
};

const G14_CHAOS_WORDS = new Set(['carbon', 'grinch', 'ajo', 'cebolla', 'sapo', 'veneno', 'calcetin']);

const G14_RECIPES = [
  { name: 'Elixir Solar de Vicefest', needs: ['dulce', 'fuego', 'magia'] },
  { name: 'Poción de Ventisca Cian', needs: ['hielo', 'magia', 'hielo'] },
  { name: 'Brebaje de Jengibre Ardiente', needs: ['dulce', 'fuego', 'dulce'] },
  { name: 'Néctar de Estrella Polar', needs: ['hielo', 'dulce', 'magia'] },
  { name: 'Ponche Neón de Nochebuena', needs: ['fuego', 'magia', 'fuego'] },
  { name: 'Fórmula Secreta de Santa', needs: ['dulce', 'hielo', 'fuego'] }
];

class Game14CalderoPociones extends BaseMinigame {
  mount() {
    super.mount();
    this.duration = 75;
    this.targetPotions = 6;
    this._resetState();
    this._buildUI();
    this._setupCanvas();
    this._bindEvents();
    this._startNextRecipe();
    this.startLoop((dt) => this._tickAndRender(dt));
  }

  _resetState() {
    this.phase = 'playing'; // playing | won | lost
    this.timeLeft = this.duration;
    this.brewed = 0;
    this.score = 0;
    this.liquidRgb = [0, 210, 255];
    this.targetRgb = [0, 210, 255];
    this.chaosSmoke = 0;
    this.bubbles = [];
    this.splashes = [];
    this.playerScores = new Map();
    this.animTime = 0;
    this.recipe = null;
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">🧪 REGLAS</span>
          <span>Prepara <strong>${this.targetPotions} pociones</strong> en ${this.duration}s: cada palabra de <strong>#imarixu</strong> lanza un ingrediente (<em>miel/cacao</em>=Dulce, <em>nieve/menta</em>=Hielo, <em>fuego/ponche</em>=Fuego, <em>estrella/magia</em>=Magia) que cambia color y efecto.</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">POCIONES LISTAS</span>
            <span class="chip-val green" data-role="brewed">0 / ${this.targetPotions}</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">EFECTO ACTIVO</span>
            <span class="chip-val cyan" data-role="effect">ESTABLE</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">PUNTOS</span>
            <span class="chip-val gold" data-role="score">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">TIEMPO</span>
            <span class="chip-val pink" data-role="timer">${this.duration}s</span>
          </div>
        </div>

        <div class="ag-timer-bar"><div class="ag-timer-fill" data-role="timer-fill"></div></div>

        <div class="ag-song-board ag-compact-board">
          <div class="ag-board-meta">
            <span class="ag-pill-pink" data-role="recipe-name">🧪 Receta</span>
            <div class="ag-order-steps" data-role="recipe-slots"></div>
          </div>
        </div>

        <div class="ag-canvas-wrap ag-canvas-tall" data-role="canvas-wrap"></div>

        <div class="ag-status-line" data-role="status">🧪 ¡El caldero hierve! Escribe ingredientes en #imarixu para completar la receta.</div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-gold" data-role="btn-add-ing"><span>✨</span> Añadir Ingrediente</button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elBrewed = q('brewed');
    this.elEffect = q('effect');
    this.elScore = q('score');
    this.elTimer = q('timer');
    this.elTimerFill = q('timer-fill');
    this.elRecipeName = q('recipe-name');
    this.elRecipeSlots = q('recipe-slots');
    this.elStatus = q('status');
    this.elLeaderboard = q('leaderboard');
    this.btnAdd = q('btn-add-ing');
  }

  _setupCanvas() {
    const wrap = this.container.querySelector('[data-role="canvas-wrap"]');
    this._bgCache = null;
    this.canvasCtrl = this.createResponsiveCanvas(wrap, {
      minHeight: 280,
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
    grad.addColorStop(0, '#100424');
    grad.addColorStop(0.6, '#1f083c');
    grad.addColorStop(1, '#080212');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);
    this._bgCache = bg;
  }

  _startNextRecipe() {
    const template = G14_RECIPES[this.brewed % G14_RECIPES.length];
    this.recipe = {
      name: template.name,
      slots: template.needs.map((elKey) => ({ elKey, filled: false }))
    };

    const sampleKeywords = [];
    const sampleMap = { dulce: ['miel', 'cacao'], hielo: ['nieve', 'menta'], fuego: ['fuego', 'ponche'], magia: ['estrella', 'magia'] };
    template.needs.forEach((k) => {
      sampleMap[k].forEach((w) => { if (!sampleKeywords.includes(w)) sampleKeywords.push(w); });
    });

    this.updateChatContext({
      chatHint: `Receta "${template.name}": añade ${template.needs.map((k) => G14_ELEMENTS[k].label).join(' + ')}.`,
      keywords: sampleKeywords.slice(0, 6),
      simPhrases: [...sampleKeywords, 'canela', 'hielo', 'brillo', 'chispa']
    });

    if (this.elRecipeName) this.elRecipeName.textContent = `🧪 ${template.name}`;
    this._renderRecipeSlots();
    this._updateHUD();
  }

  _bindEvents() {
    this.scope.on(this.btnAdd, 'click', () => {
      if (this.phase !== 'playing' || !this.recipe) return;
      this.audio.playClick();
      const nextSlot = this.recipe.slots.find((s) => !s.filled);
      if (nextSlot) {
        this._tossIngredient(nextSlot.elKey, G14_ELEMENTS[nextSlot.elKey].label.toLowerCase(), 'Streamer', '#ffd700', null);
      }
    });

    this.scope.onChatEvent((payload) => {
      if (this.phase !== 'playing' || !this.recipe) return;

      // Check chaos word
      const chaosW = payload.words.find((w) => G14_CHAOS_WORDS.has(w));
      if (chaosW) {
        this.chaosSmoke = 2.6;
        this.targetRgb = [60, 230, 80];
        this.score = Math.max(0, this.score - 10);
        this.audio.playWrong();
        this.markChatHit(payload, { matchedWords: [chaosW], tag: '☠️ CAOS VERDE', accent: 'pink' });
        this._addSplash(`☠️ ${chaosW.toUpperCase()}!`, '#00e676');
        if (this.elEffect) this.elEffect.textContent = 'HUMO TÓXICO';
        if (this.elStatus) this.elStatus.textContent = `🧌 ¡${payload.displayName} echó "${chaosW}" al caldero! Humo verde travieso.`;
        this._updateHUD();
        return;
      }

      // Check known element ingredients
      let foundEl = null;
      let matchedWord = payload.primaryWord;
      for (const [elKey, def] of Object.entries(G14_ELEMENTS)) {
        const hit = payload.words.find((w) => def.words.has(w));
        if (hit) {
          foundEl = elKey;
          matchedWord = hit;
          break;
        }
      }

      if (foundEl) {
        this._tossIngredient(foundEl, matchedWord, payload.displayName, payload.userColor, payload);
      } else {
        // Any normal word acts as wildcard aroma (+15 pts & shifts tint)
        this._award(payload.displayName, payload.userColor, 15);
        this.targetRgb = [
          120 + (payload.primaryWord.charCodeAt(0) * 19) % 135,
          100 + (payload.primaryWord.length * 29) % 150,
          200
        ];
        this.audio.playTone(580, 'sine', 0.06, 0, 0.2);
        this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: '🌿 AROMA +15', accent: 'cyan' });
        this._addSplash(`🌿 ${payload.primaryWord.toUpperCase()}`, '#00f0ff');
        this._updateHUD();
        this._renderLeaderboard();
      }
    });
  }

  _tossIngredient(elKey, word, user, userColor, payload) {
    const def = G14_ELEMENTS[elKey];
    this.targetRgb = [...def.rgb];
    const colorHex = `rgb(${def.rgb.join(',')})`;

    const slot = this.recipe.slots.find((s) => !s.filled && s.elKey === elKey);
    const pts = slot ? 35 : 15;
    if (slot) slot.filled = true;

    this._award(user, userColor, pts);
    this.audio.playTone(slot ? 800 : 620, 'triangle', 0.08, 0, 0.28);
    this._addSplash(`${def.icon} ${word.toUpperCase()}`, colorHex);

    if (this.elEffect) this.elEffect.textContent = `${def.icon} ${def.label}`;
    if (payload) {
      this.markChatHit(payload, {
        matchedWords: [word],
        tag: slot ? `${def.icon} RECETA +${pts}` : `${def.icon} EXTRA +${pts}`,
        accent: slot ? 'gold' : 'cyan'
      });
    }

    this._renderRecipeSlots();
    this._renderLeaderboard();

    if (this.recipe.slots.every((s) => s.filled)) {
      this.brewed++;
      this.timeLeft = Math.min(this.duration, this.timeLeft + 4);
      this._award(user, userColor, 130);
      this.audio.playCorrect();
      this.confetti.blast(45);
      this._addSplash(`🧪 ¡${this.recipe.name.toUpperCase()}! +130`, '#ffe600');
      if (this.elStatus) {
        this.elStatus.textContent = `✨ ¡${user} completó "${this.recipe.name}" (+130 pts · +4s)!`;
      }
      if (this.brewed >= this.targetPotions) {
        this._finishAlchemy(true);
      } else {
        this._startNextRecipe();
      }
    } else if (this.elStatus) {
      this.elStatus.textContent = `🧪 ${user} añadió ${def.icon} ${word.toUpperCase()} (${slot ? '¡Ingrediente exacto!' : 'toque extra'}).`;
    }
    this._updateHUD();
  }

  _renderRecipeSlots() {
    if (!this.elRecipeSlots || !this.recipe) return;
    this.elRecipeSlots.innerHTML = this.recipe.slots.map((s) => {
      const def = G14_ELEMENTS[s.elKey];
      return `<span class="ag-pill-${s.filled ? 'gold' : 'cyan'}">${s.filled ? '✅' : def.icon} ${def.label}</span>`;
    }).join('');
  }

  _award(name, color, pts) {
    this.score += pts;
    const key = name.toLowerCase();
    const cur = this.playerScores.get(key) || { name, color: color || '#00f0ff', score: 0 };
    cur.score += pts;
    cur.name = name;
    this.playerScores.set(key, cur);
  }

  _addSplash(text, color) {
    if (this.splashes.length > (perfManager.isFluid() ? 8 : 16)) this.splashes.shift();
    this.splashes.push({ text, color, life: 1.3, maxLife: 1.3 });
  }

  _updateHUD() {
    if (this.elBrewed) this.elBrewed.textContent = `${this.brewed} / ${this.targetPotions}`;
    if (this.elScore) this.elScore.textContent = String(this.score);
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score).slice(0, 4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">🧪 Alquimistas: escribe ingredientes para el caldero...</span>';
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

  _finishAlchemy(won) {
    this.phase = won ? 'won' : 'lost';
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score)[0];
    const mvp = top ? top.name : 'Alquimistas de #imarixu';
    if (won) {
      if (this.elStatus) this.elStatus.textContent = `🏆 ¡${this.targetPotions} POCIONES FESTIVAS LISTAS! Puntos: ${this.score} · Maestro: ${mvp}`;
      this.triggerVictory({ winner: mvp, score: this.score, avgSpeed: '0.8' });
    } else {
      this.audio.playWrong();
      if (this.elStatus) this.elStatus.textContent = `⏰ Tiempo agotado: ${this.brewed}/${this.targetPotions} pociones. Pulsa Reiniciar.`;
    }
  }

  _tickAndRender(dt) {
    this.animTime += dt;
    if (this.chaosSmoke > 0) this.chaosSmoke = Math.max(0, this.chaosSmoke - dt);

    if (this.phase === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (this.elTimer) this.elTimer.textContent = `${Math.ceil(this.timeLeft)}s`;
      if (this.elTimerFill) {
        const pct = (this.timeLeft / this.duration) * 100;
        this.elTimerFill.style.width = `${pct}%`;
        this.elTimerFill.classList.toggle('is-urgent', pct < 25);
      }
      if (this.timeLeft <= 0) this._finishAlchemy(false);
    }

    // Smooth liquid color blend
    for (let i = 0; i < 3; i++) {
      this.liquidRgb[i] += (this.targetRgb[i] - this.liquidRgb[i]) * Math.min(1, dt * 4);
    }
    const liqCol = `rgb(${Math.round(this.liquidRgb[0])}, ${Math.round(this.liquidRgb[1])}, ${Math.round(this.liquidRgb[2])})`;

    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    const cx = width * 0.5;
    const cy = height * 0.62;
    const maxB = perfManager.isFluid() ? 10 : 22;
    if (this.bubbles.length < maxB && Math.random() < 0.35) {
      this.bubbles.push({
        x: cx + (Math.random() - 0.5) * 120,
        y: cy - 30,
        r: 4 + Math.random() * 8,
        vy: 38 + Math.random() * 44,
        life: 1.4,
        maxLife: 1.4
      });
    }

    // Rising magic bubbles & smoke
    for (let i = this.bubbles.length - 1; i >= 0; i--) {
      const b = this.bubbles[i];
      b.life -= dt;
      b.y -= b.vy * dt;
      if (b.life <= 0) {
        this.bubbles.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = (b.life / b.maxLife) * 0.75;
      ctx.strokeStyle = liqCol;
      ctx.fillStyle = liqCol;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(b.x + Math.sin(this.animTime * 4 + i) * 6, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Cauldron glowing liquid pool
    ctx.fillStyle = liqCol;
    ctx.beginPath();
    ctx.ellipse(cx, cy - 32, 82, 22, 0, 0, Math.PI * 2);
    ctx.fill();

    // Cauldron body
    ctx.fillStyle = '#18112b';
    ctx.strokeStyle = liqCol;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy + 6, 86, 0.08 * Math.PI, 0.92 * Math.PI);
    ctx.lineTo(cx - 82, cy - 30);
    ctx.lineTo(cx + 82, cy - 30);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Cauldron rim
    ctx.strokeStyle = '#ffe600';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(cx, cy - 32, 86, 22, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Progress label on cauldron belly
    if (this.recipe) {
      const done = this.recipe.slots.filter((s) => s.filled).length;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '700 18px "Luckiest Guy", sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(`${done} / ${this.recipe.slots.length} ESENCIAS`, cx, cy + 28);
    }

    // Splashes
    ctx.textAlign = 'center';
    for (let i = this.splashes.length - 1; i >= 0; i--) {
      const sp = this.splashes[i];
      sp.life -= dt;
      if (sp.life <= 0) {
        this.splashes.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = sp.life / sp.maxLife;
      ctx.font = '700 17px "Luckiest Guy", sans-serif';
      ctx.fillStyle = sp.color;
      ctx.fillText(sp.text, cx, cy - 72 - (1 - sp.life / sp.maxLife) * 44);
    }
    ctx.globalAlpha = 1;
  }

  reset() {
    this._resetState();
    this._startNextRecipe();
    this._renderLeaderboard();
    if (this.elStatus) {
      this.elStatus.textContent = '🧪 ¡Caldero limpio! Escribe ingredientes en #imarixu para preparar pociones.';
    }
  }
}

gameRegistry.register('game-14', Game14CalderoPociones, {
  title: 'Caldero de Pociones',
  subtitle: 'Festivas',
  icon: '🧪',
  category: 'Festivo',
  accent: 'pink',
  implemented: true,
  chatMode: 'Las palabras del chat actúan como ingredientes que alteran color, efecto y puntuación',
  description: 'Lanza ingredientes desde el chat al caldero burbujeante para cambiar color, efecto y embotellar 6 pociones.',
  chatHint: 'Ingredientes: miel/cacao (Dulce), nieve/menta (Hielo), fuego/ponche (Fuego), estrella/magia (Magia).',
  keywords: ['miel', 'nieve', 'fuego', 'estrella', 'cacao', 'magia'],
  instructions: [
    '<strong>Lanza Ingredientes por Chat:</strong> Palabras como <em>miel, cacao, canela</em> (Dulce), <em>nieve, menta</em> (Hielo), <em>fuego, ponche</em> (Fuego) o <em>estrella, magia</em> (Magia) transforman el caldero.',
    '<strong>Evita el Caos:</strong> Echar <em>carbon, grinch, ajo</em> libera humo verde travieso.',
    '<strong>Meta:</strong> Embotella <strong>6 Pociones Festivas</strong> en 75 segundos.'
  ]
});


// ==========================================
// MODULE: js/modules/games/game15-bolas-nieve.js
// ==========================================
/**
 * Minijuego 15: Batalla de Bolas de Nieve (Chat Aiming Gallery · 60 FPS)
 * ---------------------------------------------------------------------------
 * - Tablero nevado de 3x3 zonas (Izquierda/Centro/Derecha × Arriba/Medio/Abajo)
 *   con objetivos móviles (🧌 Grinch +60, ⛄ Muñeco +40, 🎯 Diana VIP +100,
 *   🎅 Ayudante aliado -25).
 * - Las palabras normales de #imarixu (sin comandos ! ni /) apuntan y lanzan:
 *   * Zonas: izquierda, centro, derecha, arriba, medio, abajo
 *   * Auto-fijado: grinch, muneco, diana, oro
 *   * Ráfaga: mega, gigante, rafaga, ventisca, bomba (lanza 3 bolas en abanico)
 *   * Cualquier otra palabra lanza una bola rápida hacia el tablero.
 * - También puedes hacer clic/tocar directamente sobre cualquier objetivo.
 */





const G15_LEFT = new Set(['izquierda', 'izq', 'oeste', 'lado1']);
const G15_CENTER = new Set(['centro', 'medio', 'mitad']);
const G15_RIGHT = new Set(['derecha', 'der', 'este', 'lado3']);
const G15_TOP = new Set(['arriba', 'tejado', 'alto', 'cielo', 'norte']);
const G15_BOTTOM = new Set(['abajo', 'suelo', 'bajo', 'trinchera', 'sur']);
const G15_SPREAD = new Set(['mega', 'gigante', 'rafaga', 'ventisca', 'bomba', 'triple', 'hielo', 'tormenta']);

class Game15BolasNieve extends BaseMinigame {
  mount() {
    super.mount();
    this.duration = 65;
    this.targetScore = 850;
    this._resetState();
    this._buildUI();
    this._setupCanvas();
    this._bindEvents();
    this._syncChatContext();
    this.startLoop((dt) => this._tickAndRender(dt));
  }

  _resetState() {
    this.phase = 'playing'; // playing | won | lost
    this.timeLeft = this.duration;
    this.score = 0;
    this.hits = 0;
    this.combo = 1;
    this.targets = [];
    this.snowballs = []; // { x, y, tx, ty, sx, sy, t, dur, r, author, color, label }
    this.splats = [];
    this.playerScores = new Map();
    this.spawnTimer = 0.35;
    this.animTime = 0;
  }

  _buildUI() {
    this.container.innerHTML = `
      <div class="ag-shell">
        <div class="ag-rules-strip">
          <span class="ag-rules-badge">❄️ REGLAS</span>
          <span>Alcanza <strong>${this.targetScore} pts</strong> en ${this.duration}s: el chat de <strong>#imarixu</strong> apunta y dispara bolas (<em>izquierda/centro/derecha</em>, <em>arriba/abajo</em>, <em>grinch/diana/muneco</em> o <em>rafaga/mega</em>). ¡No dispares a 🎅!</span>
        </div>

        <div class="ag-hud-row">
          <div class="arcade-hud-chip">
            <span class="chip-label">PUNTOS (META ${this.targetScore})</span>
            <span class="chip-val gold" data-role="score">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">IMPACTOS</span>
            <span class="chip-val green" data-role="hits">0</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">COMBO</span>
            <span class="chip-val cyan" data-role="combo">x1</span>
          </div>
          <div class="arcade-hud-chip">
            <span class="chip-label">TIEMPO</span>
            <span class="chip-val pink" data-role="timer">${this.duration}s</span>
          </div>
        </div>

        <div class="ag-timer-bar"><div class="ag-timer-fill" data-role="timer-fill"></div></div>

        <div class="ag-canvas-wrap ag-canvas-tall" data-role="canvas-wrap"></div>

        <div class="ag-status-line" data-role="status">❄️ ¡Batalla abierta! Escribe zona (izquierda, centro, derecha, arriba) u objetivo (grinch, diana, rafaga) en #imarixu.</div>

        <div class="ag-bottom-bar">
          <div class="ag-actions-group">
            <button type="button" class="fn-btn fn-btn-cyan" data-role="btn-volley"><span>❄️</span> Ráfaga x3</button>
          </div>
          <div class="ag-mini-leaderboard" data-role="leaderboard"></div>
        </div>
      </div>
    `;

    const q = (r) => this.container.querySelector(`[data-role="${r}"]`);
    this.elScore = q('score');
    this.elHits = q('hits');
    this.elCombo = q('combo');
    this.elTimer = q('timer');
    this.elTimerFill = q('timer-fill');
    this.elStatus = q('status');
    this.elLeaderboard = q('leaderboard');
    this.btnVolley = q('btn-volley');
  }

  _setupCanvas() {
    const wrap = this.container.querySelector('[data-role="canvas-wrap"]');
    this._bgCache = null;
    this.canvasCtrl = this.createResponsiveCanvas(wrap, {
      minHeight: 330,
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
    grad.addColorStop(0, '#0a1230');
    grad.addColorStop(0.55, '#190e3c');
    grad.addColorStop(1, '#0e0720');
    g.fillStyle = grad;
    g.fillRect(0, 0, width, height);

    // 3x3 shooting gallery zone grid
    g.strokeStyle = 'rgba(0, 240, 255, 0.14)';
    g.setLineDash([6, 8]);
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(width / 3, 24); g.lineTo(width / 3, height - 30);
    g.moveTo((width * 2) / 3, 24); g.lineTo((width * 2) / 3, height - 30);
    g.moveTo(16, height * 0.35); g.lineTo(width - 16, height * 0.35);
    g.moveTo(16, height * 0.66); g.lineTo(width - 16, height * 0.66);
    g.stroke();
    g.setLineDash([]);

    g.textAlign = 'center';
    g.font = '700 11px "Rajdhani", sans-serif';
    g.fillStyle = 'rgba(186, 249, 255, 0.55)';
    g.fillText('IZQUIERDA', width / 6, 16);
    g.fillText('CENTRO', width / 2, 16);
    g.fillText('DERECHA', (width * 5) / 6, 16);

    this._bgCache = bg;
  }

  _syncChatContext() {
    this.updateChatContext({
      chatHint: 'Apunta por zona (izquierda, centro, derecha, arriba) o fija objetivo (grinch, muneco, diana, rafaga).',
      keywords: ['izquierda', 'centro', 'derecha', 'grinch', 'diana', 'rafaga'],
      simPhrases: ['grinch', 'diana', 'izquierda', 'centro', 'derecha', 'arriba muneco', 'rafaga mega', 'lanzar nieve']
    });
  }

  _bindEvents() {
    const canvas = this.canvasCtrl.canvas;

    this.scope.on(canvas, 'click', (e) => {
      if (this.phase !== 'playing') return;
      const rect = canvas.getBoundingClientRect();
      this.audio.playClick();
      this._launchSnowball(e.clientX - rect.left, e.clientY - rect.top, 'Streamer', '#ffd700', 14);
    });

    this.scope.on(this.btnVolley, 'click', () => {
      if (this.phase !== 'playing') return;
      this.audio.playClick();
      const { width, height } = this.canvasCtrl.getSize();
      this._launchSnowball(width * 0.22, height * 0.45, 'Streamer', '#00f0ff', 16);
      this._launchSnowball(width * 0.50, height * 0.35, 'Streamer', '#00f0ff', 16);
      this._launchSnowball(width * 0.78, height * 0.45, 'Streamer', '#00f0ff', 16);
    });

    this.scope.onChatEvent((payload) => {
      if (this.phase !== 'playing') return;
      this._handleChatThrow(payload);
    });
  }

  _handleChatThrow(payload) {
    const { width, height } = this.canvasCtrl.getSize();
    const isSpread = payload.words.some((w) => G15_SPREAD.has(w));

    // 1. Check direct target lock-on words (grinch / muneco / diana / oro)
    const lockMatch = (kind) => this.targets.find((t) => t.kind === kind);
    let lockedTarget = null;
    if (payload.words.includes('grinch')) lockedTarget = lockMatch('grinch');
    else if (payload.words.includes('diana') || payload.words.includes('oro')) lockedTarget = lockMatch('vip');
    else if (payload.words.includes('muneco') || payload.words.includes('nieve')) lockedTarget = lockMatch('snowman');

    if (isSpread) {
      const hostile = this.targets.filter((t) => t.kind !== 'ally');
      for (let i = 0; i < 3; i++) {
        const tgt = hostile[i];
        const tx = tgt ? tgt.x : width * (0.2 + i * 0.3);
        const ty = tgt ? tgt.y : height * (0.32 + (i % 2) * 0.22);
        this._launchSnowball(tx, ty, payload.displayName, payload.userColor, 17);
      }
      this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: '❄️ RÁFAGA x3', accent: 'gold' });
      return;
    }

    if (lockedTarget) {
      this._launchSnowball(lockedTarget.x + lockedTarget.vx * 0.25, lockedTarget.y, payload.displayName, payload.userColor, 15);
      this.markChatHit(payload, { matchedWords: [payload.primaryWord], tag: `🎯 ${lockedTarget.icon} FIJADO`, accent: 'gold' });
      return;
    }

    // 2. Zone coordinates
    let col = -1;
    let row = -1;
    if (payload.words.some((w) => G15_LEFT.has(w))) col = 0;
    else if (payload.words.some((w) => G15_CENTER.has(w))) col = 1;
    else if (payload.words.some((w) => G15_RIGHT.has(w))) col = 2;

    if (payload.words.some((w) => G15_TOP.has(w))) row = 0;
    else if (payload.words.some((w) => G15_BOTTOM.has(w))) row = 2;
    else if (payload.words.includes('medio')) row = 1;

    // Aim at a hostile target inside requested zone if present, else center of zone
    const colMin = col >= 0 ? (col * width) / 3 : 0;
    const colMax = col >= 0 ? ((col + 1) * width) / 3 : width;
    const zoneTarget = this.targets.find((t) => t.kind !== 'ally' && t.x >= colMin && t.x <= colMax);

    const tx = zoneTarget
      ? zoneTarget.x + zoneTarget.vx * 0.2
      : (col >= 0 ? (col + 0.5) * (width / 3) : width * (0.18 + Math.random() * 0.64));
    const ty = zoneTarget
      ? zoneTarget.y
      : (row >= 0 ? height * (0.2 + row * 0.27) : height * (0.22 + Math.random() * 0.52));

    this._launchSnowball(tx, ty, payload.displayName, payload.userColor, 14);
    this.markChatHit(payload, {
      matchedWords: payload.words.slice(0, 2),
      tag: col >= 0 ? `❄️ ZONA ${['IZQ', 'CENTRO', 'DER'][col]}` : '❄️ BOLA',
      accent: 'cyan'
    });
  }

  _launchSnowball(tx, ty, author, color, r = 14) {
    const { width, height } = this.canvasCtrl.getSize();
    const maxBalls = perfManager.isFluid() ? 14 : 28;
    if (this.snowballs.length >= maxBalls) this.snowballs.shift();

    this.snowballs.push({
      sx: width * 0.5 + (Math.random() - 0.5) * 80,
      sy: height - 18,
      tx,
      ty,
      x: width * 0.5,
      y: height - 18,
      t: 0,
      dur: 0.36,
      r,
      author,
      color: color || '#00f0ff'
    });
    this.audio.playTone(540, 'sine', 0.05, 0, 0.18);
  }

  _spawnTarget() {
    const { width, height } = this.canvasCtrl.getSize();
    const maxT = perfManager.isFluid() ? 5 : 8;
    if (this.targets.length >= maxT) return;

    const roll = Math.random();
    let cfg;
    if (roll < 0.22) cfg = { kind: 'vip', icon: '🎯', pts: 100, speed: 120, r: 22, color: '#ffe600' };
    else if (roll < 0.58) cfg = { kind: 'grinch', icon: '🧌', pts: 60, speed: 85, r: 24, color: '#00e676' };
    else if (roll < 0.88) cfg = { kind: 'snowman', icon: '⛄', pts: 40, speed: 65, r: 25, color: '#00f0ff' };
    else cfg = { kind: 'ally', icon: '🎅', pts: -25, speed: 70, r: 22, color: '#ff1e42' };

    const fromLeft = Math.random() < 0.5;
    const rowY = [height * 0.22, height * 0.48, height * 0.72][Math.floor(Math.random() * 3)];
    this.targets.push({
      ...cfg,
      x: fromLeft ? -24 : width + 24,
      y: rowY + (Math.random() - 0.5) * 26,
      vx: (fromLeft ? 1 : -1) * cfg.speed
    });
  }

  _resolveImpact(ball) {
    const splashR = ball.r + 22;
    let hitSomething = false;

    for (let i = this.targets.length - 1; i >= 0; i--) {
      const t = this.targets[i];
      if (Math.hypot(t.x - ball.tx, t.y - ball.ty) <= t.r + splashR) {
        hitSomething = true;
        if (t.kind === 'ally') {
          this.score = Math.max(0, this.score + t.pts);
          this.combo = 1;
          this.audio.playWrong();
          this._addSplat(t.x, t.y, '🎅 -25 ¡ALIADO!', '#ff1e42');
        } else {
          const pts = t.pts;
          this.score += pts;
          this.hits++;
          this.combo = Math.min(5, this.combo + 1);
          this._award(ball.author, ball.color, pts);
          this.audio.playTone(t.kind === 'vip' ? 940 : 720, 'triangle', 0.08, 0, 0.28);
          this._addSplat(t.x, t.y, `${t.icon} +${pts}`, t.color);
        }
        this.targets.splice(i, 1);
        break;
      }
    }

    if (!hitSomething) {
      this._addSplat(ball.tx, ball.ty, '❄️', '#bfefff');
    }

    this._updateHUD();
    this._renderLeaderboard();

    if (this.score >= this.targetScore && this.phase === 'playing') {
      this._finishBattle(true);
    }
  }

  _addSplat(x, y, text, color) {
    if (this.splats.length > (perfManager.isFluid() ? 10 : 20)) this.splats.shift();
    this.splats.push({ x, y, text, color, life: 0.9, maxLife: 0.9 });
  }

  _award(name, color, pts) {
    const key = name.toLowerCase();
    const cur = this.playerScores.get(key) || { name, color: color || '#00f0ff', score: 0 };
    cur.score += pts;
    cur.name = name;
    this.playerScores.set(key, cur);
  }

  _updateHUD() {
    if (this.elScore) this.elScore.textContent = String(this.score);
    if (this.elHits) this.elHits.textContent = String(this.hits);
    if (this.elCombo) this.elCombo.textContent = `x${this.combo}`;
  }

  _renderLeaderboard() {
    if (!this.elLeaderboard) return;
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score).slice(0, 4);
    if (top.length === 0) {
      this.elLeaderboard.innerHTML = '<span class="ag-lb-empty">❄️ Tiradores: escribe grinch, diana, izquierda...</span>';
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

  _finishBattle(won) {
    this.phase = won ? 'won' : 'lost';
    const top = Array.from(this.playerScores.values()).sort((a, b) => b.score - a.score)[0];
    const mvp = top ? top.name : 'Francotiradores de #imarixu';
    if (won) {
      if (this.elStatus) this.elStatus.textContent = `🏆 ¡BATALLA GANADA! ${this.score} pts (${this.hits} impactos) · MVP: ${mvp}`;
      this.triggerVictory({ winner: mvp, score: this.score, avgSpeed: '0.7' });
    } else {
      this.audio.playWrong();
      if (this.elStatus) this.elStatus.textContent = `⏰ Fin de la batalla: ${this.score}/${this.targetScore} pts. ¡Pulsa Reiniciar!`;
    }
  }

  _tickAndRender(dt) {
    this.animTime += dt;
    const { ctx } = this.canvasCtrl;
    const { width, height } = this.canvasCtrl.getSize();
    if (!ctx) return;

    if (this.phase === 'playing') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (this.elTimer) this.elTimer.textContent = `${Math.ceil(this.timeLeft)}s`;
      if (this.elTimerFill) {
        const pct = (this.timeLeft / this.duration) * 100;
        this.elTimerFill.style.width = `${pct}%`;
        this.elTimerFill.classList.toggle('is-urgent', pct < 25);
      }

      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this._spawnTarget();
        this.spawnTimer = 0.85;
      }

      for (let i = this.targets.length - 1; i >= 0; i--) {
        const t = this.targets[i];
        t.x += t.vx * dt;
        if (t.x < -45 || t.x > width + 45) {
          this.targets.splice(i, 1);
        }
      }

      for (let i = this.snowballs.length - 1; i >= 0; i--) {
        const b = this.snowballs[i];
        b.t += dt / b.dur;
        if (b.t >= 1) {
          this._resolveImpact(b);
          this.snowballs.splice(i, 1);
          continue;
        }
        const p = b.t;
        const arc = Math.sin(p * Math.PI) * 55;
        b.x = b.sx + (b.tx - b.sx) * p;
        b.y = b.sy + (b.ty - b.sy) * p - arc;
      }

      if (this.timeLeft <= 0 && this.phase === 'playing') {
        this._finishBattle(false);
      }
    }

    if (this._bgCache) ctx.drawImage(this._bgCache, 0, 0, width, height);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Draw Targets
    for (const t of this.targets) {
      ctx.fillStyle = 'rgba(18, 9, 36, 0.9)';
      ctx.strokeStyle = t.color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = '24px sans-serif';
      ctx.fillText(t.icon, t.x, t.y + 1);
    }

    // Draw Snowballs in flight
    for (const b of this.snowballs) {
      const scale = 1.35 - b.t * 0.55;
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = b.color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r * scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Draw Splats
    for (let i = this.splats.length - 1; i >= 0; i--) {
      const s = this.splats[i];
      s.life -= dt;
      if (s.life <= 0) {
        this.splats.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = s.life / s.maxLife;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.beginPath();
      ctx.arc(s.x, s.y, 18 + (1 - s.life / s.maxLife) * 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = '700 16px "Luckiest Guy", sans-serif';
      ctx.fillStyle = s.color;
      ctx.fillText(s.text, s.x, s.y - 16);
    }
    ctx.globalAlpha = 1;
  }

  reset() {
    this._resetState();
    this._updateHUD();
    this._renderLeaderboard();
    if (this.elStatus) {
      this.elStatus.textContent = '❄️ ¡Nueva batalla de nieve! Escribe zona u objetivo en #imarixu.';
    }
  }
}

gameRegistry.register('game-15', Game15BolasNieve, {
  title: 'Batalla de Bolas',
  subtitle: 'de Nieve',
  icon: '❄️',
  category: 'Acción Chat',
  accent: 'cyan',
  implemented: true,
  chatMode: 'Las palabras apuntan zonas, fijan objetivos o disparan ráfagas de bolas de nieve',
  description: 'Galería nevada en Canvas donde las palabras del chat apuntan y lanzan bolas de nieve a objetivos móviles.',
  chatHint: 'Apunta por zona (izquierda, centro, derecha, arriba) o fija objetivo (grinch, muneco, diana, rafaga).',
  keywords: ['izquierda', 'centro', 'derecha', 'grinch', 'diana', 'rafaga'],
  instructions: [
    '<strong>Apunta y Lanza con el Chat:</strong> Escribe zonas (<em>izquierda, centro, derecha, arriba, abajo</em>), objetivos (<em>grinch, muneco, diana</em>) o <em>rafaga/mega</em> para disparar en abanico.',
    '<strong>Cuidado con 🎅:</strong> Golpear a un ayudante de Santa resta 25 puntos.',
    '<strong>Meta:</strong> Alcanza <strong>850 puntos</strong> en 65 segundos.'
  ]
});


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

  // Open any of the 25 catalog minigames with deterministic teardown & mounting
  const openCatalogGame = (numOrId, options = {}) => {
    const meta = typeof numOrId === 'number' || /^\d+$/.test(String(numOrId))
      ? gameRegistry.getByNumber(Number(numOrId))
      : gameRegistry.getById(String(numOrId));

    if (!meta) return;

    const RegisteredClass = gameRegistry.getGameClass(meta.id);

    // Prefer modern Canvas + LiveChatPanel BaseMinigame when registered (Games 01-25)
    if (RegisteredClass || !meta.legacyViewKey) {
      audio.playClick();
      router.navigateTo('arcade-host');
      gameHost.mountGame(meta, RegisteredClass, options);
      return;
    }

    // Legacy fallback if a legacy game is not overridden in gameRegistry
    audio.playClick();
    if (meta.number === 1) { router.navigateTo('minigame1'); minigame1.startQuiz(); }
    else if (meta.number === 2) { router.navigateTo('minigame2'); minigame2.startNewGame(); }
    else if (meta.number === 3) { router.navigateTo('minigame3'); minigame3.startNewGame(); }
    else if (meta.number === 4) { router.navigateTo('minigame4'); minigame4.startNewGame(); }
    else if (meta.number === 5) { router.navigateTo('minigame5'); minigame5.startNewGame(); }
  };

  // Lobby Featured Cards 01 - 05 (routed cleanly through openCatalogGame)
  for (let n = 1; n <= 5; n++) {
    const card = document.getElementById(`card-minigame-${n}`);
    const playBtn = document.getElementById(`btn-play-minigame${n}`);
    const launch = (e) => {
      if (e) e.preventDefault();
      openCatalogGame(n);
    };
    if (card) card.onclick = launch;
    if (playBtn) {
      playBtn.onclick = (e) => {
        e.stopPropagation();
        launch(e);
      };
    }
  }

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
