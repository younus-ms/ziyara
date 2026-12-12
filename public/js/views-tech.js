/* Technician workspace: verification state, earnings, open requests, my visits. */

const Tech = {
  tab: 'open',
  openOffers: {},

  async render(root, route) {
    root.innerHTML = Z.shell(Z.loadingView());
    const [dash, open, mine] = await Promise.all([
      Z.api('GET', '/api/dashboard'),
      Z.api('GET', '/api/visits?scope=open'),
      Z.api('GET', '/api/visits'),
    ]);
    Z.state.wallet = dash.wallet;
    const profile = dash.profile || {};
    const verified = profile.verification === 'approved';

    root.innerHTML = Z.shell(`
      ${
        !verified
          ? `<div class="notice" style="margin-bottom:1rem">${Z.esc(
              Z.t(profile.verification === 'rejected' ? 'tech.rejected_notice' : 'tech.pending_notice')
            )}</div>`
          : ''
      }
      <div class="hero">
        <h1>${Z.esc(Z.t('tech.hello', { name: Z.state.me.name }))}</h1>
        <p>${Z.esc(Z.t('tech.hero', { tier: Z.t(`tier.${profile.tier || 'bronze'}`), commission: profile.commission || 15 }))}</p>
        <div class="row">
          <button class="btn primary" data-action="toggle-available" ${verified ? '' : 'disabled'}>
            ${profile.available ? '🟢 ' + Z.esc(Z.t('tech.available')) : '⚪ ' + Z.esc(Z.t('tech.unavailable'))}
          </button>
          <a class="btn ghost" href="#/wallet" style="background:rgba(255,255,255,.12);color:#fff;border-color:rgba(255,255,255,.35)">${Z.esc(
            Z.t('tech.withdraw')
          )}</a>
        </div>
      </div>

      <div class="grid stats" style="margin-top:1rem">
        ${UI.stat('wallet.balance', Z.esc(Z.money(dash.wallet.balance)), Z.t('tech.total_earned', { amount: Z.money(dash.earned) }))}
        ${UI.stat('tech.this_month', Z.esc(Z.money(dash.month_earned)))}
        ${UI.stat('tech.tier', Z.esc(Z.t(`tier.${profile.tier || 'bronze'}`)), Z.t('tech.commission_hint', { rate: profile.commission || 15 }))}
        ${UI.stat('tech.rating', profile.rating ? `${profile.rating.toFixed(1)} ★` : '—', Z.t('tech.rating_count', { count: profile.rating_count || 0 }))}
        ${UI.stat('tech.completed', profile.completed_visits || 0)}
      </div>

      <div class="tabs" style="margin-top:1.2rem">
        <button data-tab="open" class="${this.tab === 'open' ? 'active' : ''}">${Z.esc(Z.t('tech.open_requests'))} (${
          open.visits.length
        })</button>
        <button data-tab="mine" class="${this.tab === 'mine' ? 'active' : ''}">${Z.esc(Z.t('tech.my_visits'))} (${mine.visits.length})</button>
      </div>

      <div id="tech-panel">
        ${this.tab === 'open' ? this.openList(open.visits, verified) : this.mineList(mine.visits)}
      </div>`);

    for (const btn of root.querySelectorAll('[data-tab]')) {
      btn.addEventListener('click', () => {
        this.tab = btn.getAttribute('data-tab');
        this.render(root, route);
      });
    }
    UI.bindVisits(root);
    this.bind(root, verified);
  },

  openList(visits, verified) {
    if (!visits.length) return `<div class="card">${UI.empty('tech.no_open')}</div>`;
    return `<div class="grid two">${visits
      .map((v) => {
        const mine = v.my_offer;
        const expanded = this.openOffers[v.id];
        return `
        <div class="card">
          <div class="row" style="justify-content:space-between;align-items:flex-start">
            <div>
              <h3 style="margin:0">${Z.esc(v.title)}</h3>
              <small class="muted">${Z.esc(Z.t(`specialty.${v.specialty}`))} · ${Z.esc(v.city)}</small>
            </div>
            <div class="row">${v.urgency === 'urgent' ? `<span class="badge urgent">${Z.esc(Z.t('company.urgency_urgent'))}</span>` : ''}${Z.badge(
          v.status
        )}</div>
          </div>
          <p style="margin:.6rem 0;font-size:.9rem">${Z.esc(v.description)}</p>
          <div class="meta row" style="gap:.8rem;font-size:.83rem;color:var(--muted)">
            <span>${Z.esc(Z.t('visit.offers_count', { count: v.offers_count || 0 }))}</span>
            ${v.budget_max ? `<span>${Z.esc(Z.t('company.budget_max'))}: ${Z.esc(Z.money(v.budget_max))}</span>` : ''}
            ${v.preferred_from ? `<span>${Z.esc(Z.t('company.preferred_from'))}: ${Z.esc(Z.dateTime(v.preferred_from))}</span>` : ''}
          </div>
          ${
            mine
              ? `<div class="notice" style="margin-top:.7rem">${Z.esc(
                  Z.t('tech.offer_sent', { price: Z.money(mine.price) })
                )} ${Z.badge(mine.status, 'offer')}
                  ${mine.status === 'pending' ? `<button class="btn link sm" data-withdraw="${v.id}">${Z.esc(Z.t('tech.withdraw_offer'))}</button>` : ''}
                </div>`
              : verified
                ? expanded
                  ? this.offerForm(v)
                  : `<button class="btn primary sm" style="margin-top:.7rem" data-offer="${v.id}">${Z.esc(Z.t('tech.send_offer'))}</button>`
                : `<div class="notice" style="margin-top:.7rem">${Z.esc(Z.t('tech.verify_to_bid'))}</div>`
          }
        </div>`;
      })
      .join('')}</div>`;
  },

  offerForm(v) {
    return `
      <form class="offer-form" data-visit="${v.id}" style="margin-top:.7rem;border-top:1px solid var(--line);padding-top:.7rem">
        <div class="form-grid">
          <div class="field"><label>${Z.esc(Z.t('tech.offer_price'))}</label><input name="price" type="number" min="100" step="1" required /></div>
          <div class="field"><label>${Z.esc(Z.t('tech.eta'))}</label><input name="eta_minutes" type="number" min="0" step="15" placeholder="90" /></div>
          <div class="field"><label>${Z.esc(Z.t('tech.proposed_time'))}</label><input name="scheduled_at" type="datetime-local" value="${Z.esc(
            Z.forInput(v.preferred_from)
          )}" /></div>
        </div>
        <div class="field"><label>${Z.esc(Z.t('tech.offer_message'))}</label><input name="message" maxlength="1000" /></div>
        <div class="row end">
          <button type="button" class="btn ghost sm" data-cancel-offer="${v.id}">${Z.esc(Z.t('app.cancel'))}</button>
          <button type="submit" class="btn primary sm">${Z.esc(Z.t('tech.submit_offer'))}</button>
        </div>
      </form>`;
  },

  mineList(visits) {
    if (!visits.length) return `<div class="card">${UI.empty('tech.no_visits')}</div>`;
    return `<div class="card flush">${visits.map((v) => UI.visitRow(v, `/visit/${v.id}`)).join('')}</div>`;
  },

  bind(root, verified) {
    const toggle = root.querySelector('[data-action="toggle-available"]');
    if (toggle) {
      toggle.addEventListener('click', async () => {
        const available = !(Z.state.profile && Z.state.profile.available);
        try {
          const res = await Z.api('PATCH', '/api/me', { technician: { available } });
          Z.state.profile = res.profile;
          this.render(root, Z.state.route);
        } catch (err) {
          Z.toast(Z.errText(err), 'error');
        }
      });
    }

    for (const btn of root.querySelectorAll('[data-offer]')) {
      btn.addEventListener('click', () => {
        this.openOffers[btn.getAttribute('data-offer')] = true;
        this.render(root, Z.state.route);
      });
    }
    for (const btn of root.querySelectorAll('[data-cancel-offer]')) {
      btn.addEventListener('click', () => {
        delete this.openOffers[btn.getAttribute('data-cancel-offer')];
        this.render(root, Z.state.route);
      });
    }

    for (const form of root.querySelectorAll('.offer-form')) {
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const values = UI.values(form);
        const payload = {
          price: values.price,
          eta_minutes: values.eta_minutes || null,
          scheduled_at: values.scheduled_at ? new Date(values.scheduled_at).toISOString() : null,
          message: values.message || null,
        };
        const btn = form.querySelector('button[type=submit]');
        btn.disabled = true;
        try {
          await Z.api('POST', `/api/visits/${form.getAttribute('data-visit')}/offers`, payload);
          Z.toast(Z.t('tech.offer_created'), 'ok');
          delete this.openOffers[form.getAttribute('data-visit')];
          this.render(root, Z.state.route);
        } catch (err) {
          Z.toast(Z.errText(err), 'error');
          btn.disabled = false;
        }
      });
    }

    for (const btn of root.querySelectorAll('[data-withdraw]')) {
      btn.addEventListener('click', async () => {
        try {
          const detail = await Z.api('GET', `/api/visits/${btn.getAttribute('data-withdraw')}`);
          const offer = (detail.offers || []).find((o) => o.technician && o.technician.id === Z.state.me.id);
          if (!offer) throw new Error('offer.not_found');
          await Z.api('POST', `/api/offers/${offer.id}/withdraw`);
          Z.toast(Z.t('tech.offer_withdrawn'), 'ok');
          this.render(root, Z.state.route);
        } catch (err) {
          Z.toast(Z.errText(err), 'error');
        }
      });
    }
  },
};

window.Tech = Tech;
