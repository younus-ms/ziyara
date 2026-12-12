/* Admin control panel: overview, users, visits, disputes, finance, settings, audit logs. */

const Admin = {
  tab: 'overview',
  filters: {},

  async render(root, route) {
    const tab = route.query.tab || this.tab || 'overview';
    this.tab = tab;
    root.innerHTML = Z.shell(Z.loadingView());
    const tabs = [
      ['overview', 'admin.overview'],
      ['users', 'admin.users'],
      ['visits', 'admin.visits'],
      ['disputes', 'admin.disputes'],
      ['finance', 'admin.finance'],
      ['settings', 'admin.settings'],
      ['logs', 'admin.logs'],
    ];
    const body = await this.panel(tab);
    root.innerHTML = Z.shell(`
      <div class="page-head"><div><h1>${Z.esc(Z.t('admin.title'))}</h1><p>${Z.esc(Z.t('admin.subtitle'))}</p></div></div>
      <div class="tabs">
        ${tabs
          .map(
            ([key, label]) =>
              `<button data-admin-tab="${key}" class="${tab === key ? 'active' : ''}">${Z.esc(Z.t(label))}</button>`
          )
          .join('')}
      </div>
      <div id="admin-panel">${body}</div>`);

    for (const btn of root.querySelectorAll('[data-admin-tab]')) {
      btn.addEventListener('click', () => Z.go(`/admin?tab=${btn.getAttribute('data-admin-tab')}`));
    }
    this.bind(root, tab);
  },

  async panel(tab) {
    if (tab === 'users') return this.usersPanel();
    if (tab === 'visits') return this.visitsPanel();
    if (tab === 'disputes') return this.disputesPanel();
    if (tab === 'finance') return this.financePanel();
    if (tab === 'settings') return this.settingsPanel();
    if (tab === 'logs') return this.logsPanel();
    return this.overviewPanel();
  },

  async overviewPanel() {
    const s = await Z.api('GET', '/api/admin/stats');
    return `
      <div class="grid stats">
        ${UI.stat('admin.gmv', Z.esc(Z.money(s.gmv)))}
        ${UI.stat('admin.revenue', Z.esc(Z.money(s.revenue)))}
        ${UI.stat('admin.escrow', Z.esc(Z.money(s.escrow_held)))}
        ${UI.stat('admin.open_requests', s.open_requests)}
        ${UI.stat('admin.open_disputes', s.open_disputes)}
      </div>
      <div class="grid stats" style="margin-top:1rem">
        ${UI.stat('admin.companies', (s.users_by_role.company || 0))}
        ${UI.stat('admin.technicians', (s.users_by_role.technician || 0))}
        ${UI.stat('admin.pending_verifications', s.pending_verifications)}
        ${UI.stat('admin.pending_topups', s.pending_topups)}
        ${UI.stat('admin.pending_withdrawals', s.pending_withdrawals)}
      </div>
      <div class="card flush" style="margin-top:1rem">
        <div class="card-head"><h2>${Z.esc(Z.t('admin.recent_visits'))}</h2></div>
        <div class="table-wrap"><table>
          <thead><tr><th>${Z.esc(Z.t('visit.title'))}</th><th>${Z.esc(Z.t('visit.company'))}</th>
            <th class="num">${Z.esc(Z.t('visit.price'))}</th><th>${Z.esc(Z.t('app.status'))}</th><th>${Z.esc(Z.t('wallet.date'))}</th></tr></thead>
          <tbody>${s.recent_visits
            .map(
              (v) => `<tr><td><a href="#/visit/${v.id}">${Z.esc(v.title)}</a></td><td>${Z.esc(v.company_name)}</td>
                <td class="num">${v.price ? Z.esc(Z.money(v.price)) : '—'}</td><td>${Z.badge(v.status)}</td>
                <td>${Z.esc(Z.dateTime(v.created_at))}</td></tr>`
            )
            .join('')}</tbody>
        </table></div>
      </div>`;
  },

  async usersPanel() {
    const role = this.filters.role || '';
    const verification = this.filters.verification || '';
    const q = this.filters.q || '';
    const params = new URLSearchParams();
    if (role) params.set('role', role);
    if (verification) params.set('verification', verification);
    if (q) params.set('q', q);
    const data = await Z.api('GET', `/api/admin/users${params.toString() ? `?${params}` : ''}`);
    return `
      <form class="inline-form" id="user-filter" style="margin-bottom:1rem">
        <div class="field"><label>${Z.esc(Z.t('auth.role'))}</label>
          <select name="role">${UI.option('', Z.t('app.all'), !role)}${UI.option('company', Z.t('auth.role_company'), role === 'company')}${UI.option(
      'technician',
      Z.t('auth.role_technician'),
      role === 'technician'
    )}${UI.option('admin', Z.t('auth.role_admin'), role === 'admin')}</select></div>
        <div class="field"><label>${Z.esc(Z.t('admin.verification'))}</label>
          <select name="verification">${UI.option('', Z.t('app.all'), !verification)}${UI.option(
      'pending',
      Z.t('admin.pending'),
      verification === 'pending'
    )}${UI.option('approved', Z.t('admin.approved'), verification === 'approved')}${UI.option(
      'rejected',
      Z.t('admin.rejected'),
      verification === 'rejected'
    )}</select></div>
        <div class="field"><label>${Z.esc(Z.t('app.search'))}</label><input name="q" value="${Z.esc(q)}" /></div>
        <button class="btn primary" type="submit">${Z.esc(Z.t('app.filter'))}</button>
      </form>
      <div class="card flush"><div class="table-wrap"><table>
        <thead><tr><th>${Z.esc(Z.t('auth.name'))}</th><th>${Z.esc(Z.t('auth.email'))}</th><th>${Z.esc(Z.t('auth.role'))}</th>
          <th>${Z.esc(Z.t('admin.verification'))}</th><th class="num">${Z.esc(Z.t('wallet.balance'))}</th>
          <th>${Z.esc(Z.t('app.status'))}</th><th>${Z.esc(Z.t('app.actions'))}</th></tr></thead>
        <tbody>${data.users
          .map(
            (u) => `<tr>
              <td>${Z.esc(u.company_name || u.name)}<br /><small class="muted">${Z.esc(u.city || '')}</small></td>
              <td>${Z.esc(u.email)}</td>
              <td>${Z.esc(Z.t(`auth.role_${u.role}`))}</td>
              <td>${u.verification ? Z.badge(u.verification) : '—'}${
              u.tier ? ' ' + Z.badge(u.tier, 'tier') : ''
            }</td>
              <td class="num">${Z.esc(Z.money(u.balance))}</td>
              <td>${Z.badge(u.status)}</td>
              <td class="row">
                ${
                  u.role === 'technician' && u.verification !== 'approved'
                    ? `<button class="btn ok sm" data-verify="${u.id}" data-value="approved">${Z.esc(Z.t('admin.approve'))}</button>`
                    : ''
                }
                ${
                  u.role === 'technician' && u.verification === 'approved'
                    ? `<button class="btn warn sm" data-verify="${u.id}" data-value="rejected">${Z.esc(Z.t('admin.reject'))}</button>`
                    : ''
                }
                ${
                  u.role !== 'admin'
                    ? `<button class="btn ghost sm" data-user-status="${u.id}" data-value="${
                        u.status === 'active' ? 'suspended' : 'active'
                      }">${Z.esc(Z.t(u.status === 'active' ? 'admin.suspend' : 'admin.activate'))}</button>
                       <button class="btn ghost sm" data-adjust="${u.id}">${Z.esc(Z.t('admin.adjust'))}</button>`
                    : ''
                }
              </td></tr>`
          )
          .join('')}</tbody>
      </table></div></div>`;
  },

  async visitsPanel() {
    const status = this.filters.status || '';
    const data = await Z.api('GET', `/api/admin/visits${status ? `?status=${status}` : ''}`);
    return `
      <div class="row" style="margin-bottom:.8rem">
        ${['', 'requested', 'scheduled', 'in_progress', 'awaiting_confirmation', 'completed', 'cancelled', 'disputed']
          .map(
            (s) =>
              `<button class="btn sm ${status === s ? 'primary' : 'ghost'}" data-visit-status="${s}">${Z.esc(
                s ? Z.t(`status.${s}`) : Z.t('app.all')
              )}</button>`
          )
          .join('')}
      </div>
      <div class="card flush"><div class="table-wrap"><table>
        <thead><tr><th>${Z.esc(Z.t('visit.title'))}</th><th>${Z.esc(Z.t('visit.company'))}</th><th>${Z.esc(Z.t('visit.technician'))}</th>
          <th class="num">${Z.esc(Z.t('visit.price'))}</th><th class="num">${Z.esc(Z.t('invoice.commission'))}</th>
          <th>${Z.esc(Z.t('app.status'))}</th><th>${Z.esc(Z.t('wallet.date'))}</th></tr></thead>
        <tbody>${data.visits
          .map(
            (v) => `<tr><td><a href="#/visit/${v.id}">${Z.esc(v.title)}</a></td><td>${Z.esc(v.company)}</td>
              <td>${Z.esc(v.technician || '—')}</td>
              <td class="num">${v.price ? Z.esc(Z.money(v.price)) : '—'}</td>
              <td class="num">${v.commission_amount ? Z.esc(Z.money(v.commission_amount)) : '—'}</td>
              <td>${Z.badge(v.status)} ${v.payment_status !== 'none' ? Z.badge(v.payment_status, 'payment') : ''}</td>
              <td>${Z.esc(Z.dateTime(v.created_at))}</td></tr>`
          )
          .join('')}</tbody>
      </table></div></div>`;
  },

  async disputesPanel() {
    const data = await Z.api('GET', '/api/admin/disputes?status=open');
    const resolved = await Z.api('GET', '/api/admin/disputes?status=resolved');
    const card = (d, open) => `
      <div class="card" style="margin-bottom:.8rem">
        <div class="row" style="justify-content:space-between">
          <div><h3 style="margin:0"><a href="#/visit/${d.visit_id}">${Z.esc(d.visit_title)}</a></h3>
            <small class="muted">${Z.esc(d.company)} · ${Z.esc(d.technician || '—')} · ${Z.esc(Z.dateTime(d.created_at))}</small></div>
          <div class="row">${Z.badge(d.status)}<span class="price">${Z.esc(Z.money(d.price || 0))}</span></div>
        </div>
        <p style="margin:.6rem 0">${Z.esc(d.reason)}</p>
        ${
          open
            ? `<div class="row">
                 <button class="btn ok sm" data-resolve="${d.id}" data-resolution="release">${Z.esc(Z.t('admin.release_to_tech'))}</button>
                 <button class="btn danger sm" data-resolve="${d.id}" data-resolution="refund">${Z.esc(Z.t('admin.refund_company'))}</button>
                 <button class="btn warn sm" data-resolve="${d.id}" data-resolution="split">${Z.esc(Z.t('admin.split'))}</button>
               </div>`
            : `<small class="muted">${Z.esc(Z.t(`resolution.${d.resolution}`))}${
                d.refund_amount ? ` · ${Z.esc(Z.t('admin.refunded_amount', { amount: Z.money(d.refund_amount) }))}` : ''
              }</small>`
        }
      </div>`;
    return `
      <h2>${Z.esc(Z.t('admin.open_disputes'))}</h2>
      ${data.disputes.length ? data.disputes.map((d) => card(d, true)).join('') : UI.empty('admin.no_disputes')}
      <h2 style="margin-top:1.2rem">${Z.esc(Z.t('admin.resolved_disputes'))}</h2>
      ${resolved.disputes.length ? resolved.disputes.map((d) => card(d, false)).join('') : UI.empty('admin.no_disputes')}`;
  },

  async financePanel() {
    const [topups, withdrawals, ledger, stats] = await Promise.all([
      Z.api('GET', '/api/admin/topups?status=pending'),
      Z.api('GET', '/api/admin/withdrawals?status=pending'),
      Z.api('GET', '/api/admin/ledger?limit=30'),
      Z.api('GET', '/api/admin/stats'),
    ]);
    return `
      <div class="grid stats">
        ${UI.stat('admin.escrow', Z.esc(Z.money(stats.escrow_held)))}
        ${UI.stat('admin.revenue', Z.esc(Z.money(stats.revenue)))}
        ${UI.stat('admin.gmv', Z.esc(Z.money(stats.gmv)))}
      </div>
      <h2 style="margin-top:1.2rem">${Z.esc(Z.t('admin.pending_topups'))}</h2>
      <div class="card flush"><div class="table-wrap"><table>
        <thead><tr><th>${Z.esc(Z.t('wallet.date'))}</th><th>${Z.esc(Z.t('auth.name'))}</th>
          <th class="num">${Z.esc(Z.t('wallet.amount'))}</th><th>${Z.esc(Z.t('wallet.method'))}</th><th>${Z.esc(Z.t('app.actions'))}</th></tr></thead>
        <tbody>${
          topups.topups.length
            ? topups.topups
                .map(
                  (t) => `<tr><td>${Z.esc(Z.dateTime(t.created_at))}</td><td>${Z.esc(t.user_name)}</td>
                    <td class="num">${Z.esc(Z.money(t.amount))}</td><td>${Z.esc(t.method)}</td>
                    <td class="row"><button class="btn ok sm" data-topup="${t.id}" data-value="completed">${Z.esc(Z.t('admin.approve'))}</button>
                      <button class="btn danger sm" data-topup="${t.id}" data-value="rejected">${Z.esc(Z.t('admin.reject'))}</button></td></tr>`
                )
                .join('')
            : `<tr><td colspan="5">${Z.esc(Z.t('admin.nothing_pending'))}</td></tr>`
        }</tbody>
      </table></div></div>

      <h2 style="margin-top:1.2rem">${Z.esc(Z.t('admin.pending_withdrawals'))}</h2>
      <div class="card flush"><div class="table-wrap"><table>
        <thead><tr><th>${Z.esc(Z.t('wallet.date'))}</th><th>${Z.esc(Z.t('auth.name'))}</th>
          <th class="num">${Z.esc(Z.t('wallet.amount'))}</th><th>${Z.esc(Z.t('wallet.destination'))}</th><th>${Z.esc(Z.t('app.actions'))}</th></tr></thead>
        <tbody>${
          withdrawals.withdrawals.length
            ? withdrawals.withdrawals
                .map(
                  (w) => `<tr><td>${Z.esc(Z.dateTime(w.created_at))}</td><td>${Z.esc(w.user_name)}</td>
                    <td class="num">${Z.esc(Z.money(w.amount))}</td><td><span class="ltr">${Z.esc(w.destination || w.method)}</span></td>
                    <td class="row"><button class="btn ok sm" data-withdrawal="${w.id}" data-value="paid">${Z.esc(Z.t('admin.mark_paid'))}</button>
                      <button class="btn danger sm" data-withdrawal="${w.id}" data-value="rejected">${Z.esc(Z.t('admin.reject'))}</button></td></tr>`
                )
                .join('')
            : `<tr><td colspan="5">${Z.esc(Z.t('admin.nothing_pending'))}</td></tr>`
        }</tbody>
      </table></div></div>

      <h2 style="margin-top:1.2rem">${Z.esc(Z.t('admin.ledger_tail'))}</h2>
      <div class="card flush"><div class="table-wrap"><table>
        <thead><tr><th>${Z.esc(Z.t('wallet.date'))}</th><th>${Z.esc(Z.t('wallet.type'))}</th><th>${Z.esc(Z.t('auth.name'))}</th>
          <th class="num">${Z.esc(Z.t('wallet.amount'))}</th><th>${Z.esc(Z.t('wallet.note'))}</th></tr></thead>
        <tbody>${ledger.entries
          .map(
            (l) => `<tr><td>${Z.esc(Z.dateTime(l.created_at))}</td><td>${Z.esc(Z.t(`ledger.${l.type}`))}</td>
              <td>${Z.esc(l.user_name || Z.t('admin.platform'))}</td>
              <td class="num">${Z.esc(Z.money(l.amount))}</td><td><small>${Z.esc(l.visit_title || l.note || '')}</small></td></tr>`
          )
          .join('')}</tbody>
      </table></div></div>`;
  },

  async settingsPanel() {
    const data = await Z.api('GET', '/api/admin/settings');
    const s = data.settings;
    const numeric = [
      'commission_bronze',
      'commission_silver',
      'commission_gold',
      'commission_platinum',
      'tier_silver_min_visits',
      'tier_silver_min_rating',
      'tier_gold_min_visits',
      'tier_gold_min_rating',
      'tier_platinum_min_visits',
      'tier_platinum_min_rating',
      'auto_release_hours',
      'request_expiry_days',
      'min_topup',
      'max_topup',
      'min_withdrawal',
    ];
    return `
      <form id="settings-form" class="card">
        <div class="form-grid">
          ${numeric
            .map(
              (key) => `<div class="field"><label>${Z.esc(Z.t(`settings.${key}`))}</label>
                <input name="${key}" type="number" step="0.1" min="0" value="${Z.esc(s[key])}" /></div>`
            )
            .join('')}
          <div class="field"><label>${Z.esc(Z.t('settings.default_language'))}</label>
            <select name="default_language">${UI.option('ar', Z.t('profile.arabic'), s.default_language === 'ar')}${UI.option(
      'en',
      Z.t('profile.english'),
      s.default_language === 'en'
    )}</select></div>
          <div class="field"><label>${Z.esc(Z.t('settings.allow_registration'))}</label>
            <select name="allow_registration">${UI.option('1', Z.t('app.yes'), s.allow_registration === '1')}${UI.option(
      '0',
      Z.t('app.no'),
      s.allow_registration === '0'
    )}</select></div>
          <div class="field"><label>${Z.esc(Z.t('settings.currency'))}</label><input name="currency" value="${Z.esc(s.currency)}" /></div>
        </div>
        <button class="btn primary" type="submit">${Z.esc(Z.t('app.save'))}</button>
      </form>`;
  },

  async logsPanel() {
    const action = this.filters.action || '';
    const data = await Z.api('GET', `/api/admin/logs?limit=100${action ? `&action=${encodeURIComponent(action)}` : ''}`);
    const exportQuery = action ? `&action=${encodeURIComponent(action)}` : '';
    return `
      <div class="row" style="justify-content:space-between;margin-bottom:.8rem">
        <form class="inline-form" id="log-filter">
          <div class="field"><label>${Z.esc(Z.t('admin.action'))}</label><input name="action" value="${Z.esc(action)}" placeholder="visit., auth., wallet." /></div>
          <button class="btn primary" type="submit">${Z.esc(Z.t('app.filter'))}</button>
        </form>
        <div class="row">
          <a class="btn ghost sm" href="/api/admin/logs/export?format=jsonl${exportQuery}" download>JSONL</a>
          <a class="btn ghost sm" href="/api/admin/logs/export?format=csv${exportQuery}" download>CSV</a>
        </div>
      </div>
      <p class="muted" style="font-size:.82rem">${Z.esc(Z.t('admin.logs_total', { count: data.total }))}</p>
      <div class="card flush"><div class="table-wrap"><table>
        <thead><tr><th>${Z.esc(Z.t('wallet.date'))}</th><th>${Z.esc(Z.t('admin.actor'))}</th><th>${Z.esc(Z.t('admin.action'))}</th>
          <th>${Z.esc(Z.t('admin.entity'))}</th><th>${Z.esc(Z.t('admin.details'))}</th><th>IP</th></tr></thead>
        <tbody>${data.logs
          .map(
            (l) => `<tr><td>${Z.esc(Z.dateTime(l.ts))}</td>
              <td>${Z.esc(l.actor_role || '—')}<br /><small class="muted">${Z.esc((l.actor_id || '').slice(-6))}</small></td>
              <td>${Z.esc(l.action)}</td><td>${Z.esc(l.entity || '')}</td>
              <td><small class="muted">${Z.esc(JSON.stringify(l.details || {}))}</small></td>
              <td><small>${Z.esc(l.ip || '')}</small></td></tr>`
          )
          .join('')}</tbody>
      </table></div></div>`;
  },

  bind(root, tab) {
    const userFilter = root.querySelector('#user-filter');
    if (userFilter) {
      userFilter.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const v = UI.values(userFilter);
        this.filters.role = v.role;
        this.filters.verification = v.verification;
        this.filters.q = v.q;
        this.render(root, Z.state.route);
      });
    }

    for (const btn of root.querySelectorAll('[data-verify]')) {
      btn.addEventListener('click', async () => {
        try {
          await Z.api('POST', `/api/admin/users/${btn.getAttribute('data-verify')}/verification`, {
            verification: btn.getAttribute('data-value'),
          });
          Z.toast(Z.t('admin.saved'), 'ok');
          this.render(root, Z.state.route);
        } catch (err) {
          Z.toast(Z.errText(err), 'error');
        }
      });
    }

    for (const btn of root.querySelectorAll('[data-user-status]')) {
      btn.addEventListener('click', async () => {
        try {
          await Z.api('POST', `/api/admin/users/${btn.getAttribute('data-user-status')}/status`, {
            status: btn.getAttribute('data-value'),
          });
          this.render(root, Z.state.route);
        } catch (err) {
          Z.toast(Z.errText(err), 'error');
        }
      });
    }

    for (const btn of root.querySelectorAll('[data-adjust]')) {
      btn.addEventListener('click', async () => {
        const raw = window.prompt(Z.t('admin.adjust_prompt'));
        if (!raw) return;
        const note = window.prompt(Z.t('admin.adjust_note'));
        if (!note) return;
        try {
          await Z.api('POST', `/api/admin/users/${btn.getAttribute('data-adjust')}/wallet`, { amount: raw, note });
          Z.toast(Z.t('admin.saved'), 'ok');
          this.render(root, Z.state.route);
        } catch (err) {
          Z.toast(Z.errText(err), 'error');
        }
      });
    }

    for (const btn of root.querySelectorAll('[data-visit-status]')) {
      btn.addEventListener('click', () => {
        this.filters.status = btn.getAttribute('data-visit-status');
        this.render(root, Z.state.route);
      });
    }

    for (const btn of root.querySelectorAll('[data-resolve]')) {
      btn.addEventListener('click', async () => {
        const resolution = btn.getAttribute('data-resolution');
        let refund = null;
        if (resolution === 'split') {
          refund = window.prompt(Z.t('admin.split_prompt'));
          if (!refund) return;
        }
        if (!window.confirm(Z.t('admin.resolve_confirm'))) return;
        try {
          await Z.api('POST', `/api/admin/disputes/${btn.getAttribute('data-resolve')}/resolve`, {
            resolution,
            refund_amount: refund,
          });
          Z.toast(Z.t('admin.saved'), 'ok');
          this.render(root, Z.state.route);
        } catch (err) {
          Z.toast(Z.errText(err), 'error');
        }
      });
    }

    for (const btn of root.querySelectorAll('[data-topup]')) {
      btn.addEventListener('click', async () => {
        try {
          await Z.api('POST', `/api/admin/topups/${btn.getAttribute('data-topup')}/settle`, {
            status: btn.getAttribute('data-value'),
          });
          this.render(root, Z.state.route);
        } catch (err) {
          Z.toast(Z.errText(err), 'error');
        }
      });
    }

    for (const btn of root.querySelectorAll('[data-withdrawal]')) {
      btn.addEventListener('click', async () => {
        try {
          await Z.api('POST', `/api/admin/withdrawals/${btn.getAttribute('data-withdrawal')}/settle`, {
            status: btn.getAttribute('data-value'),
          });
          this.render(root, Z.state.route);
        } catch (err) {
          Z.toast(Z.errText(err), 'error');
        }
      });
    }

    const settings = root.querySelector('#settings-form');
    if (settings) {
      settings.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          await Z.api('PATCH', '/api/admin/settings', { settings: UI.values(settings) });
          Z.toast(Z.t('admin.saved'), 'ok');
          this.render(root, Z.state.route);
        } catch (err) {
          Z.toast(Z.errText(err), 'error');
        }
      });
    }

    const logFilter = root.querySelector('#log-filter');
    if (logFilter) {
      logFilter.addEventListener('submit', (ev) => {
        ev.preventDefault();
        this.filters.action = UI.values(logFilter).action;
        this.render(root, Z.state.route);
      });
    }
  },
};

window.Admin = Admin;
