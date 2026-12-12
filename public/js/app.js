/* Application bootstrap, routing and global actions. */

(function () {
  async function boot() {
    try {
      await Z.loadLocales();
    } catch (err) {
      document.getElementById('app').innerHTML = `<div class="loading">Locale files failed to load.</div>`;
      return;
    }

    try {
      Z.state.bootstrap = await Z.api('GET', '/api/bootstrap');
    } catch (err) {
      Z.state.bootstrap = null;
    }

    const stored = localStorage.getItem('ziyara.lang');
    const fallback = (Z.state.bootstrap && Z.state.bootstrap.platform.default_language) || 'ar';
    Z.state.lang = stored || fallback;
    document.documentElement.lang = Z.state.lang;
    document.documentElement.dir = Z.state.lang === 'ar' ? 'rtl' : 'ltr';
    document.title = `${Z.t('app.name')} · ${Z.t('app.tagline')}`;

    await Z.refreshMe();
    Z.state.route = Z.parseRoute();
    if (!Z.state.me && !['/login', '/register'].includes(Z.state.route.path)) {
      Z.state.route = { path: '/login', parts: ['login'], query: {} };
    }
    if (Z.state.me) await Z.loadNotifications();

    Z.render();
    window.addEventListener('hashchange', () => {
      Z.state.route = Z.parseRoute();
      Z.state.showNotifications = false;
      Z.render();
    });

    setInterval(async () => {
      if (!Z.state.me) return;
      try {
        await Z.refreshMe();
        await Z.loadNotifications();
        const badge = document.querySelector('.bell');
        if (badge) badge.innerHTML = `🔔${Z.state.unread ? '<span class="dot"></span>' : ''}`;
        if (Z.state.showNotifications) {
          const panel = document.getElementById('notif-panel');
          if (panel) panel.outerHTML = Z.notificationsPanel();
        }
      } catch (_) {
        /* silent */
      }
    }, 60_000);
  }

  document.addEventListener('click', async (ev) => {
    const actionEl = ev.target.closest('[data-action]');
    if (!actionEl) {
      // close the notification panel when clicking outside it
      if (Z.state.showNotifications && !ev.target.closest('.notif-panel') && !ev.target.closest('.bell')) {
        Z.state.showNotifications = false;
        const panel = document.getElementById('notif-panel');
        if (panel) panel.remove();
      }
      return;
    }
    const action = actionEl.getAttribute('data-action');
    if (action === 'toggle-lang') {
      Z.setLang(Z.state.lang === 'ar' ? 'en' : 'ar');
    } else if (action === 'logout') {
      try {
        await Z.api('POST', '/api/auth/logout', {});
      } catch (_) {
        /* ignore */
      }
      Z.state.me = null;
      Z.state.notifications = [];
      Z.state.unread = 0;
      location.hash = '#/login';
      Z.render();
    } else if (action === 'toggle-notifications') {
      Z.state.showNotifications = !Z.state.showNotifications;
      Z.render();
      if (Z.state.showNotifications && Z.state.unread) {
        try {
          await Z.api('POST', '/api/notifications/read', { all: true });
          Z.state.unread = 0;
          await Z.loadNotifications();
          const bell = document.querySelector('.bell');
          if (bell) bell.innerHTML = '🔔';
        } catch (_) {
          /* ignore */
        }
      }
    } else if (action === 'read-all') {
      try {
        await Z.api('POST', '/api/notifications/read', { all: true });
        await Z.loadNotifications();
        Z.render();
      } catch (_) {
        /* ignore */
      }
    } else if (action === 'reload') {
      location.reload();
    }
  });

  document.addEventListener('DOMContentLoaded', boot);
  if (document.readyState !== 'loading') boot();
})();
