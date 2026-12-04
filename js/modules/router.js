/**
 * Ari-Navidad SPA Router Module
 * Controls smooth zero-scroll screen transitions with deterministic before-leave
 * teardown hooks so minigames never leak rAF loops, timers, or listeners.
 */

import { audio } from './audio.js';

class ViewRouter {
  constructor() {
    this.currentViewId = 'view-lobby';
    this.currentViewKey = 'lobby';
    this.beforeViewChangeListeners = [];
    this.viewChangeListeners = [];
    this.views = {};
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

    // Bind all ".btn-back-lobby" elements
    document.querySelectorAll('.btn-back-lobby').forEach((btn) => {
      btn.onclick = (e) => {
        e.preventDefault();
        audio.playClick();
        this.navigateTo('lobby');
      };
    });
  }

  onBeforeViewChange(callback) {
    this.beforeViewChangeListeners.push(callback);
  }

  onViewChange(callback) {
    this.viewChangeListeners.push(callback);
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

    // 1. Run deterministic teardown hooks BEFORE switching views
    this.beforeViewChangeListeners.forEach((fn) => {
      try {
        fn(previousViewKey, viewKey);
      } catch (err) {
        console.warn('[ViewRouter] beforeViewChange listener error:', err);
      }
    });

    // 2. Hide all views cleanly
    document.querySelectorAll('.spa-view').forEach((v) => {
      v.classList.remove('active-view');
      v.style.display = 'none';
      v.style.opacity = '0';
    });

    // 3. Activate target view with smooth fade
    targetView.classList.add('active-view');
    targetView.style.display = 'flex';
    targetView.style.opacity = '1';
    targetView.style.zIndex = '10';
    this.currentViewId = targetView.id;
    this.currentViewKey = viewKey;
    targetView.scrollTop = 0;

    // 4. Notify post-transition listeners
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
