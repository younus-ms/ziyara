/* Ziyara client core: state, API calls, i18n, formatting, shell rendering. */

const Z = {
  state: {
    lang: 'ar',
    dict: { ar: {}, en: {} },
    me: null,
    bootstrap: null,
    csrf: '',
    route: { path: '/', parts: [] },
    notifications: [],
    unread: 0,
    showNotifications: false,
    tick: 0,
  },

  /* ---------- i18n ---------- */
  async loadLocales() {
    const load = async (lang) => {
      const res = await fetch(`/locales/${lang}.json`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`locale ${lang} failed`);
      return res.json();
    };
    const [ar, en] = await Promise.all([load('ar'), load('en')]);
    this.state.dict.ar = ar;
    this.state.dict.en = en;
  },

  t(key, params) {
    const lang = this.state.lang;
    const dict = this.state.dict[lang] || {};
    const fallback = this.state.dict.en || {};
    let value = dict[key] !== undefined ? dict[key] : fallback[key] !== undefined ? fallback[key] : key;
    if (params && typeof value === 'string') {
      value = value.replace(/\{(\w+)\}/g, (m, name) => (params[name] === undefined ? m : String(params[name])));
    }
    return value;
  },

  setLang(lang, persist = true) {
    this.state.lang = lang === 'en' ? 'en' : 'ar';
    localStorage.setItem('ziyara.lang', this.state.lang);
    document.documentElement.lang = this.state.lang;
    document.documentElement.dir = this.state.lang === 'ar' ? 'rtl' : 'ltr';
    document.title = `${this.t('app.name')} · ${this.t('app.tagline')}`;
    if (persist && this.state.me) {
      this.api('PATCH', '/api/me', { lang: this.state.lang }).catch(() => {});
    }
    this.render();
  },

  /* ---------- API ---------- */
  async api(method, path, body) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (this.state.csrf) headers['x-csrf-token'] = this.state.csrf;
    const res = await fetch(path, {
      method,
      headers,
      credentials: 'same-origin',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    try {
      data = await res.json();
    } catch (_) {
      data = null;
    }
    if (!res.ok || (data && data.ok === false)) {
      const code = (data && data.error) || `http_${res.status}`;
      const err = new Error(code);
      err.code = code;
      err.params = (data && data.params) || {};
      err.status = res.status;
      if (res.status === 401) {
        this.state.me = null;
      }
      throw err;
    }
    if (data && data.csrf) this.state.csrf = data.csrf;
    return data;
  },

  errText(err) {
    const code = err && err.code ? err.code : String(err);
    const params = (err && err.params) || {};
    const msg = this.t(`err.${code}`, params);
    return msg === `err.${code}` ? code : msg;
  },

  /* ---------- formatting ---------- */
  esc(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  currency() {
    return (this.state.bootstrap && this.state.bootstrap.platform.currency) || 'EGP';
  },

  money(minor) {
    const n = (Number(minor) || 0) / 100;
    const lang = this.state.lang === 'ar' ? 'ar-EG' : 'en-EG';
    try {
      return new Intl.NumberFormat(lang, { style: 'currency', currency: this.currency(), maximumFractionDigits: 2 }).format(n);
    } catch (_) {
      return `${n.toFixed(2)} ${this.currency()}`;
    }
  },

  date(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString(this.state.lang === 'ar' ? 'ar-EG' : 'en-GB', { year: 'numeric', month: 'short', day: 'numeric' });
  },

  dateTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString(this.state.lang === 'ar' ? 'ar-EG' : 'en-GB', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  },

  forInput(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  },

  badge(status, kind) {
    const label = this.t(`${kind || 'status'}.${status}`);
    return `<span class="badge ${this.esc(status)}">${this.esc(label === `${kind || 'status'}.${status}` ? status : label)}</span>`;
  },

  toast(message, kind) {
    const wrap = document.getElementById('toasts');
    if (!wrap) return;
    const el = document.createElement('div');
    el.className = `toast ${kind || ''}`;
    el.textContent = message;
    wrap.appendChild(el);
    setTimeout(() => el.remove(), 4200);
  },

  /* ---------- routing ---------- */
  parseRoute() {
    const hash = location.hash.replace(/^#/, '') || '/';
    const [pathPart, queryPart] = hash.split('?');
    const parts = pathPart.split('/').filter(Boolean);
    const query = {};
    if (queryPart) {
      for (const pair of queryPart.split('&')) {
        const [k, v] = pair.split('=');
        if (k) query[decodeURIComponent(k)] = decodeURIComponent(v || '');
      }
    }
    return { path: pathPart || '/', parts, query };
  },

  go(path) {
    if (location.hash === `#${path}`) this.render();
    else location.hash = path;
  },

  /* ---------- shell ---------- */
  async refreshMe() {
    try {
      const data = await this.api('GET', '/api/me');
      this.state.me = data.user;
      this.state.profile = data.profile;
      this.state.wallet = data.wallet;
      this.state.unread = data.unread_notifications;
      this.state.aiEnabled = data.ai_enabled;
    } catch (_) {
      this.state.me = null;
    }
  },

  async loadNotifications() {
    if (!this.state.me) return;
    try {
      const data = await this.api('GET', '/api/notifications?limit=20');
      this.state.notifications = data.notifications;
      this.state.unread = data.notifications.filter((n) => !n.read_at).length;
    } catch (_) {
      this.state.notifications = [];
    }
  },

  navItems() {
    const me = this.state.me;
    if (!me) return [];
    if (me.role === 'company') {
      return [
        { path: '/company', label: 'nav.home' },
        { path: '/technicians', label: 'nav.technicians' },
        { path: '/wallet', label: 'nav.wallet' },
        { path: '/profile', label: 'nav.profile' },
      ];
    }
    if (me.role === 'technician') {
      return [
        { path: '/tech', label: 'nav.home' },
        { path: '/wallet', label: 'nav.wallet' },
        { path: '/profile', label: 'nav.profile' },
      ];
    }
    return [
      { path: '/admin', label: 'nav.admin' },
      { path: '/profile', label: 'nav.profile' },
    ];
  },

  header() {
    const me = this.state.me;
    const nav = this.navItems();
    const current = this.state.route.path;
    const unread = this.state.unread;
    return `
      <header class="topbar">
        <div class="topbar-inner">
          <a class="brand" href="#${me ? (me.role === 'admin' ? '/admin' : me.role === 'technician' ? '/tech' : '/company') : '/login'}">
            <span class="brand-mark">زي</span>
            <span>${this.esc(this.t('app.name'))}<small>${this.esc(this.t('app.tagline'))}</small></span>
          </a>
          <nav class="nav">
            ${nav
              .map(
                (item) =>
                  `<a href="#${item.path}" class="${current.startsWith(item.path) ? 'active' : ''}">${this.esc(this.t(item.label))}</a>`
              )
              .join('')}
          </nav>
          <div class="topbar-side">
            <button class="btn ghost sm" data-action="toggle-lang" title="${this.esc(this.t('profile.language'))}">${
              this.state.lang === 'ar' ? 'EN' : 'ع'
            }</button>
            ${
              me
                ? `<button class="bell" data-action="toggle-notifications" title="${this.esc(this.t('notifications.title'))}">🔔${
                    unread ? '<span class="dot"></span>' : ''
                  }</button>
                   ${
                     me.role !== 'admin'
                       ? `<a class="btn ghost sm" href="#/wallet">${this.esc(this.t('wallet.balance'))}: <strong>${this.esc(
                           this.money(this.state.wallet ? this.state.wallet.balance : 0)
                         )}</strong></a>`
                       : ''
                   }
                   <button class="btn ghost sm" data-action="logout">${this.esc(this.t('nav.logout'))}</button>`
                : `<a class="btn ghost sm" href="#/login">${this.esc(this.t('nav.login'))}</a>
                   <a class="btn primary sm" href="#/register">${this.esc(this.t('nav.register'))}</a>`
            }
          </div>
        </div>
        ${me && this.state.showNotifications ? this.notificationsPanel() : ''}
      </header>`;
  },

  notificationsPanel() {
    const items = this.state.notifications;
    return `
      <div class="notif-panel" id="notif-panel">
        <div class="row" style="justify-content:space-between;padding:.3rem .5rem;">
          <strong>${this.esc(this.t('notifications.title'))}</strong>
          <button class="btn link sm" data-action="read-all">${this.esc(this.t('notifications.mark_all'))}</button>
        </div>
        ${
          items.length
            ? items
                .map(
                  (n) => `<div class="notif-item ${n.read_at ? '' : 'unread'}">
                    <div>${this.esc(this.t(`notif.${n.type}`, n.params))}</div>
                    <small>${this.esc(this.dateTime(n.created_at))}</small>
                  </div>`
                )
                .join('')
            : `<div class="empty">${this.esc(this.t('notifications.empty'))}</div>`
        }
      </div>`;
  },

  shell(content, options = {}) {
    return `${options.bare ? '' : this.header()}<main class="container">${content}</main>`;
  },

  loadingView() {
    return `<div class="loading"><div class="spinner"></div>${this.esc(this.t('app.loading'))}</div>`;
  },

  errorView(err) {
    return `<div class="card"><h2>${this.esc(this.t('app.error'))}</h2><p class="muted">${this.esc(
      this.errText(err)
    )}</p><button class="btn primary" data-action="reload">${this.esc(this.t('app.retry'))}</button></div>`;
  },

  render() {
    const root = document.getElementById('app');
    if (!root) return;
    if (!this.state.me) {
      Auth.render(root);
      return;
    }
    const route = this.state.route;
    const view = route.parts[0] || '';
    if (!this.allowed(view)) {
      location.hash = `#${this.home()}`;
      return;
    }
    const run = () => {
      if (view === 'company') return Company.render(root, route);
      if (view === 'tech') return Tech.render(root, route);
      if (view === 'visit') return Visit.render(root, route);
      if (view === 'wallet') return Wallet.render(root, route);
      if (view === 'technicians') return Company.renderDirectory(root, route);
      if (view === 'admin') return Admin.render(root, route);
      if (view === 'profile') return Auth.renderProfile(root, route);
      if (view === 'invoice') return Wallet.renderInvoice(root, route);
      location.hash = `#${this.home()}`;
      return null;
    };
    try {
      const result = run();
      if (result && typeof result.catch === 'function') {
        result.catch((err) => {
          console.error(err);
          root.innerHTML = this.shell(this.errorView(err));
        });
      }
    } catch (err) {
      console.error(err);
      root.innerHTML = this.shell(this.errorView(err));
    }
  },

  home() {
    const role = this.state.me ? this.state.me.role : null;
    return role === 'admin' ? '/admin' : role === 'technician' ? '/tech' : '/company';
  },

  /** Which role may open which screen; avoids a 403 page when someone lands on the wrong one. */
  allowed(view) {
    const role = this.state.me ? this.state.me.role : null;
    if (!view) return true;
    if (view === 'company' || view === 'technicians') return role === 'company';
    if (view === 'tech') return role === 'technician';
    if (view === 'admin') return role === 'admin';
    return true;
  },
};

window.Z = Z;
