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

import { audio } from './audio.js';
import { perfManager } from './performance.js';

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

export const router = new ViewRouter();
