/**
 * Ari-Navidad Confetti Celebration FX (60 FPS Optimized)
 * ---------------------------------------------------------------------------
 * High-performance particle celebration for Victory Royale and Roulette Drops:
 * - Zero ctx.save()/restore() per particle (direct setTransform matrix).
 * - Delta-time normalized physics + automatic pause on document.hidden.
 * - Adapts particle budget automatically to Alta / Fluida quality mode.
 */

import { perfManager } from './performance.js';

const CONFETTI_MAX_PARTICLES = 220;

export class ConfettiCannon {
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

export const confetti = new ConfettiCannon('confetti-canvas');
