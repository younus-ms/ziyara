/* Company dashboard and technician directory. */

const Company = {
  filter: '',
  showForm: true,

  async render(root, route) {
    root.innerHTML = Z.shell(Z.loadingView());
    const [dash, list] = await Promise.all([
      Z.api('GET', '/api/dashboard'),
      Z.api('GET', `/api/visits${this.filter ? `?status=${this.filter}` : ''}`),
    ]);
    Z.state.wallet = dash.wallet;
    const counts = dash.counts || {};
    const me = Z.state.me;

    root.innerHTML = Z.shell(`
      <div class="hero">
        <h1>${Z.esc(Z.t('company.hello', { name: me.name }))}</h1>
        <p>${Z.esc(Z.t('company.hero'))}</p>
        <div class="row">
          <button class="btn primary" data-action="new-request">${Z.esc(Z.t('company.new_request'))}</button>
          <a class="btn ghost" href="#/technicians" style="background:rgba(255,255,255,.12);color:#fff;border-color:rgba(255,255,255,.35)">${Z.esc(
            Z.t('nav.technicians')
          )}</a>
        </div>
      </div>

      <div class="grid stats" style="margin-top:1rem">
        ${UI.stat('wallet.balance', Z.esc(Z.money(dash.wallet.balance)))}
        ${UI.stat('company.stat_open', counts.requested || 0)}
        ${UI.stat('company.stat_scheduled', (counts.scheduled || 0) + (counts.in_progress || 0) + (counts.awaiting_confirmation || 0))}
        ${UI.stat('company.stat_completed', counts.completed || 0)}
        ${UI.stat('company.stat_spent', Z.esc(Z.money(dash.spent)), Z.t('company.in_escrow', { amount: Z.money(dash.held) }))}
      </div>

      <div id="request-form-slot">${this.showForm ? this.requestForm() : ''}</div>

      ${UI.sectionTitle('company.my_requests', this.filterTabs())}
      <div class="card flush" id="visit-list">
        ${list.visits.length ? list.visits.map((v) => UI.visitRow(v, `/visit/${v.id}`)).join('') : UI.empty('company.no_requests')}
      </div>`);

    UI.bindVisits(root);
    this.bind(root);
  },

  filterTabs() {
    const tabs = [
      ['', 'app.all'],
      ['requested', 'status.requested'],
      ['scheduled', 'status.scheduled'],
      ['awaiting_confirmation', 'status.awaiting_confirmation'],
      ['completed', 'status.completed'],
      ['cancelled', 'status.cancelled'],
    ];
    return `<div class="row">${tabs
      .map(
        ([value, key]) =>
          `<button class="btn sm ${this.filter === value ? 'primary' : 'ghost'}" data-filter="${value}">${Z.esc(Z.t(key))}</button>`
      )
      .join('')}</div>`;
  },

  requestForm() {
    return `
      <div class="card" style="margin-top:1rem" id="request-card">
        <h2>${Z.esc(Z.t('company.new_request'))}</h2>
        <p class="muted" style="font-size:.86rem">${Z.esc(Z.t('company.new_request_hint'))}</p>
        <form id="request-form">
          <div class="form-grid">
            <div class="field"><label>${Z.esc(Z.t('company.title'))}</label><input name="title" required minlength="4" maxlength="140" /></div>
            <div class="field"><label>${Z.esc(Z.t('company.specialty'))}</label><select name="specialty">${UI.specialtyOptions('network')}</select></div>
            <div class="field"><label>${Z.esc(Z.t('company.city'))}</label><input name="city" value="${Z.esc(Z.state.me.city || '')}" required /></div>
          </div>
          <div class="field"><label>${Z.esc(Z.t('company.description'))}</label>
            <textarea name="description" rows="4" required minlength="10" maxlength="4000"></textarea>
            <div class="hint">${Z.esc(Z.t('company.description_hint'))}</div>
          </div>
          ${
            Z.state.aiEnabled
              ? `<div class="row" style="margin-bottom:.8rem"><button type="button" class="btn ghost sm" data-action="ai-draft">✨ ${Z.esc(
                  Z.t('company.ai_draft')
                )}</button><small class="muted">${Z.esc(Z.t('company.ai_hint'))}</small></div>`
              : ''
          }
          <div class="form-grid">
            <div class="field"><label>${Z.esc(Z.t('company.address'))}</label><input name="address" required minlength="5" maxlength="300" /></div>
            <div class="field"><label>${Z.esc(Z.t('company.urgency'))}</label>
              <select name="urgency">
                <option value="normal">${Z.esc(Z.t('company.urgency_normal'))}</option>
                <option value="urgent">${Z.esc(Z.t('company.urgency_urgent'))}</option>
              </select></div>
            <div class="field"><label>${Z.esc(Z.t('company.budget_max'))} <small class="muted">(${Z.esc(Z.t('app.optional'))})</small></label>
              <input name="budget_max" type="number" min="1" step="1" /></div>
            <div class="field"><label>${Z.esc(Z.t('company.preferred_from'))}</label><input name="preferred_from" type="datetime-local" /></div>
            <div class="field"><label>${Z.esc(Z.t('company.preferred_to'))}</label><input name="preferred_to" type="datetime-local" /></div>
          </div>
          <div class="row end">
            <button type="button" class="btn ghost" data-action="cancel-request">${Z.esc(Z.t('app.cancel'))}</button>
            <button type="submit" class="btn primary">${Z.esc(Z.t('company.submit_request'))}</button>
          </div>
        </form>
      </div>`;
  },

  bind(root) {
    const newBtn = root.querySelector('[data-action="new-request"]');
    if (newBtn) {
      newBtn.addEventListener('click', () => {
        this.showForm = true;
        root.querySelector('#request-form-slot').innerHTML = this.requestForm();
        this.bind(root);
        root.querySelector('#request-card').scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }

    for (const btn of root.querySelectorAll('[data-filter]')) {
      btn.addEventListener('click', () => {
        this.filter = btn.getAttribute('data-filter');
        this.render(root, Z.state.route);
      });
    }

    const cancel = root.querySelector('[data-action="cancel-request"]');
    if (cancel) {
      cancel.addEventListener('click', () => {
        this.showForm = false;
        root.querySelector('#request-form-slot').innerHTML = '';
      });
    }

    const ai = root.querySelector('[data-action="ai-draft"]');
    if (ai) {
      ai.addEventListener('click', async () => {
        const form = root.querySelector('#request-form');
        const text = form.description.value.trim();
        if (text.length < 5) {
          Z.toast(Z.t('company.ai_need_text'), 'error');
          return;
        }
        ai.disabled = true;
        try {
          const res = await Z.api('POST', '/api/ai/draft', { text, specialty: form.specialty.value, city: form.city.value });
          form.description.value = res.draft;
          Z.toast(Z.t('company.ai_done'), 'ok');
        } catch (err) {
          Z.toast(Z.errText(err), 'error');
        } finally {
          ai.disabled = false;
        }
      });
    }

    const form = root.querySelector('#request-form');
    if (form) {
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const values = UI.values(form);
        const payload = {
          title: values.title,
          description: values.description,
          specialty: values.specialty,
          city: values.city,
          address: values.address,
          urgency: values.urgency,
          budget_max: values.budget_max || null,
          preferred_from: values.preferred_from ? new Date(values.preferred_from).toISOString() : null,
          preferred_to: values.preferred_to ? new Date(values.preferred_to).toISOString() : null,
        };
        const btn = form.querySelector('button[type=submit]');
        btn.disabled = true;
        try {
          const res = await Z.api('POST', '/api/visits', payload);
          Z.toast(Z.t('company.request_created'), 'ok');
          Z.go(`/visit/${res.visit.id}`);
        } catch (err) {
          Z.toast(Z.errText(err), 'error');
        } finally {
          btn.disabled = false;
        }
      });
    }
  },

  async renderDirectory(root) {
    root.innerHTML = Z.shell(Z.loadingView());
    const params = new URLSearchParams();
    if (Z.state.route.query.specialty) params.set('specialty', Z.state.route.query.specialty);
    if (Z.state.route.query.city) params.set('city', Z.state.route.query.city);
    const data = await Z.api('GET', `/api/technicians${params.toString() ? `?${params}` : ''}`);

    root.innerHTML = Z.shell(`
      <div class="page-head">
        <div><h1>${Z.esc(Z.t('nav.technicians'))}</h1><p>${Z.esc(Z.t('directory.subtitle'))}</p></div>
        <form class="inline-form" id="dir-filter">
          <div class="field"><label>${Z.esc(Z.t('company.specialty'))}</label>
            <select name="specialty">${UI.option('', Z.t('app.all'), !Z.state.route.query.specialty)}${UI.specialtyOptions(
              Z.state.route.query.specialty
            )}</select></div>
          <div class="field"><label>${Z.esc(Z.t('company.city'))}</label><input name="city" value="${Z.esc(
            Z.state.route.query.city || ''
          )}" /></div>
          <button class="btn primary" type="submit">${Z.esc(Z.t('app.search'))}</button>
        </form>
      </div>
      <div class="grid cards">
        ${
          data.technicians.length
            ? data.technicians
                .map(
                  (t) => `
          <div class="card">
            <div class="row" style="justify-content:space-between">
              <div>
                <h3 style="margin:0">${Z.esc(t.name)}</h3>
                <small class="muted">${Z.esc(Z.t(`specialty.${t.specialty}`))} · ${Z.esc(t.city || '—')}</small>
              </div>
              <div class="row">${Z.badge(t.tier, 'tier')}<button class="btn ghost sm" data-fav="${t.id}" data-on="${t.favorite ? '1' : '0'}">${
                    t.favorite ? '★' : '☆'
                  }</button></div>
            </div>
            <div class="kv" style="margin:.7rem 0">
              <div><div class="k">${Z.esc(Z.t('tech.rating'))}</div><div class="v">${t.rating ? t.rating.toFixed(1) + ' ★' : '—'} ${
                    t.rating_count ? `<small class="muted">(${t.rating_count})</small>` : ''
                  }</div></div>
              <div><div class="k">${Z.esc(Z.t('tech.completed'))}</div><div class="v">${t.completed_visits}</div></div>
              <div><div class="k">${Z.esc(Z.t('tech.hourly'))}</div><div class="v">${t.hourly_rate ? Z.esc(Z.money(t.hourly_rate)) : '—'}</div></div>
            </div>
            ${t.bio ? `<p class="muted" style="font-size:.85rem">${Z.esc(t.bio)}</p>` : ''}
            ${t.skills && t.skills.length ? `<div class="row">${t.skills.map((s) => `<span class="badge">${Z.esc(s)}</span>`).join('')}</div>` : ''}
          </div>`
                )
                .join('')
            : UI.empty('directory.empty')
        }
      </div>`);

    root.querySelector('#dir-filter').addEventListener('submit', (ev) => {
      ev.preventDefault();
      const values = UI.values(ev.target);
      const q = new URLSearchParams();
      if (values.specialty) q.set('specialty', values.specialty);
      if (values.city) q.set('city', values.city);
      Z.go(`/technicians${q.toString() ? `?${q}` : ''}`);
    });

    for (const btn of root.querySelectorAll('[data-fav]')) {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-fav');
        const on = btn.getAttribute('data-on') === '1';
        try {
          await Z.api(on ? 'DELETE' : 'POST', `/api/favorites/${id}`);
          this.renderDirectory(root);
        } catch (err) {
          Z.toast(Z.errText(err), 'error');
        }
      });
    }
  },
};

window.Company = Company;
