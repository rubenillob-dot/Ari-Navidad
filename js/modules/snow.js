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

import { perfManager } from './performance.js';

export class SnowSystem {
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
