/* Visit detail: timeline, offers, in-app chat, escrow actions, invoice, ratings. */

const Visit = {
  async render(root, route) {
    const id = route.parts[1];
    if (!id) {
      Z.go('/');
      return;
    }
    root.innerHTML = Z.shell(Z.loadingView());
    let data;
    try {
      data = await Z.api('GET', `/api/visits/${id}`);
    } catch (err) {
      root.innerHTML = Z.shell(Z.errorView(err));
      return;
    }
    const v = data.visit;
    const me = Z.state.me;
    const isCompany = me.role === 'company' && v.company.id === me.id;
    const isTech = me.role === 'technician' && v.technician && v.technician.id === me.id;
    const isAdmin = me.role === 'admin';

    root.innerHTML = Z.shell(`
      <div class="row" style="margin-bottom:.6rem">
        <a class="btn ghost sm" href="#${me.role === 'admin' ? '/admin' : me.role === 'technician' ? '/tech' : '/company'}">← ${Z.esc(
          Z.t('app.back')
        )}</a>
        <button class="btn ghost sm" data-action="refresh">${Z.esc(Z.t('app.refresh'))}</button>
      </div>

      <div class="card">
        <div class="row" style="justify-content:space-between;align-items:flex-start">
          <div>
            <h1 style="margin-bottom:.2rem">${Z.esc(v.title)}</h1>
            <div class="row" style="gap:.5rem">
              ${Z.badge(v.status)}
              ${v.payment_status !== 'none' ? Z.badge(v.payment_status, 'payment') : ''}
              ${v.urgency === 'urgent' ? `<span class="badge urgent">${Z.esc(Z.t('company.urgency_urgent'))}</span>` : ''}
              <span class="muted">#${Z.esc(v.id.slice(-6))}</span>
            </div>
          </div>
          <div style="text-align:end">
            ${v.price ? `<div class="price" style="font-size:1.3rem;font-weight:800">${Z.esc(Z.money(v.price))}</div>` : ''}
            <small class="muted">${Z.esc(Z.t('visit.created_at'))}: ${Z.esc(Z.dateTime(v.created_at))}</small>
          </div>
        </div>
        ${UI.steps(v)}
      </div>

      <div class="detail-grid" style="margin-top:1rem">
        <div class="stack">
          <div class="card">
            <h2>${Z.esc(Z.t('visit.details'))}</h2>
            <div class="kv">
              <div><div class="k">${Z.esc(Z.t('company.specialty'))}</div><div class="v">${Z.esc(Z.t(`specialty.${v.specialty}`))}</div></div>
              <div><div class="k">${Z.esc(Z.t('company.city'))}</div><div class="v">${Z.esc(v.city)}</div></div>
              <div><div class="k">${Z.esc(Z.t('company.address'))}</div><div class="v">${
                v.address ? Z.esc(v.address) : `<span class="muted">${Z.esc(Z.t('visit.address_hidden'))}</span>`
              }</div></div>
              <div><div class="k">${Z.esc(Z.t('visit.scheduled_for'))}</div><div class="v">${Z.esc(
                Z.dateTime(v.scheduled_at || v.preferred_from)
              )}</div></div>
              ${v.budget_max ? `<div><div class="k">${Z.esc(Z.t('company.budget_max'))}</div><div class="v">${Z.esc(Z.money(v.budget_max))}</div></div>` : ''}
              <div><div class="k">${Z.esc(Z.t('visit.company'))}</div><div class="v">${Z.esc(v.company.name)}</div></div>
              <div><div class="k">${Z.esc(Z.t('visit.technician'))}</div><div class="v">${
                v.technician ? Z.esc(v.technician.name) : `<span class="muted">${Z.esc(Z.t('visit.not_assigned'))}</span>`
              }</div></div>
            </div>
            <h3 style="margin-top:1rem">${Z.esc(Z.t('company.description'))}</h3>
            <p style="white-space:pre-wrap">${Z.esc(v.description)}</p>
            ${v.cancel_reason ? `<div class="notice">${Z.esc(Z.t('visit.cancel_reason'))}: ${Z.esc(v.cancel_reason)}</div>` : ''}
            ${data.dispute ? `<div class="notice" style="margin-top:.6rem">
                <strong>${Z.esc(Z.t('visit.dispute'))}:</strong> ${Z.esc(data.dispute.reason)}<br />
                <small>${Z.esc(Z.t(`dispute_status.${data.dispute.status}`))}${
                  data.dispute.resolution ? ` · ${Z.esc(Z.t(`resolution.${data.dispute.resolution}`))}` : ''
                }</small>
              </div>` : ''}
          </div>

          <div class="card">
            <h2>${Z.esc(Z.t('visit.offers'))} <span class="badge">${data.offers.length}</span></h2>
            ${
              data.offers.length
                ? data.offers
                    .map(
                      (o) => `
              <div class="offer ${o.status === 'accepted' ? 'accepted' : ''}" style="margin-bottom:.6rem">
                <div class="head">
                  <div>
                    <strong>${Z.esc(o.technician ? o.technician.name : Z.t('visit.you'))}</strong>
                    ${o.technician ? Z.badge(o.technician.tier, 'tier') : ''}
                    ${o.technician && o.technician.rating ? `<span class="muted">${o.technician.rating.toFixed(1)} ★ (${o.technician.rating_count})</span>` : ''}
                    <div class="muted" style="font-size:.82rem">
                      ${o.technician ? Z.esc(Z.t(`specialty.${o.technician.specialty}`)) + ' · ' + Z.esc(o.technician.city || '—') + ' · ' + Z.esc(Z.t('tech.completed')) + ': ' + o.technician.completed_visits : ''}
                    </div>
                  </div>
                  <div class="row">
                    <span class="price">${Z.esc(Z.money(o.price))}</span>
                    ${Z.badge(o.status, 'offer')}
                  </div>
                </div>
                ${o.message ? `<div class="muted" style="font-size:.87rem">${Z.esc(o.message)}</div>` : ''}
                <div class="muted" style="font-size:.8rem">
                  ${o.eta_minutes !== null ? `${Z.esc(Z.t('tech.eta'))}: ${o.eta_minutes} ${Z.esc(Z.t('app.minutes'))}` : ''}
                  ${o.scheduled_at ? ` · ${Z.esc(Z.t('visit.scheduled_for'))}: ${Z.esc(Z.dateTime(o.scheduled_at))}` : ''}
                </div>
                ${
                  isCompany && v.status === 'requested' && o.status === 'pending'
                    ? `<div class="row end"><button class="btn primary sm" data-accept="${o.id}">${Z.esc(Z.t('visit.accept_offer'))}</button></div>`
                    : ''
                }
              </div>`
                    )
                    .join('')
                : UI.empty('visit.no_offers')
            }
          </div>

          <div class="card">
            <h2>${Z.esc(Z.t('visit.chat'))}</h2>
            ${
              v.payment_status !== 'released'
                ? `<div class="notice" style="margin-bottom:.6rem">${Z.esc(Z.t('visit.chat_masked_notice'))}</div>`
                : ''
            }
            <div class="chat" id="chat-box">
              ${
                data.messages.length
                  ? data.messages
                      .map(
                        (m) => `<div class="bubble ${m.mine ? 'mine' : ''}">${Z.esc(m.body)}<span class="time">${Z.esc(
                          Z.dateTime(m.created_at)
                        )}</span></div>`
                      )
                      .join('')
                  : `<div class="empty">${Z.esc(Z.t('visit.no_messages'))}</div>`
              }
            </div>
            ${
              ['completed', 'cancelled', 'expired'].includes(v.status) || (!isCompany && !isTech)
                ? `<p class="muted" style="font-size:.82rem;margin-top:.6rem">${Z.esc(Z.t('visit.chat_closed'))}</p>`
                : `<form class="chat-form" id="chat-form">
                     <input name="body" maxlength="2000" placeholder="${Z.esc(Z.t('visit.chat_placeholder'))}" required />
                     <button class="btn primary" type="submit">${Z.esc(Z.t('visit.send'))}</button>
                   </form>`
            }
          </div>
        </div>

        <div class="stack">
          ${this.actionsCard(v, isCompany, isTech, isAdmin)}
          ${
            data.technician_profile
              ? `<div class="card">
                   <h2>${Z.esc(Z.t('visit.technician'))}</h2>
                   <div class="kv">
                     <div><div class="k">${Z.esc(Z.t('auth.name'))}</div><div class="v">${Z.esc(data.technician_profile.name)}</div></div>
                     <div><div class="k">${Z.esc(Z.t('tech.tier'))}</div><div class="v">${Z.esc(Z.t(`tier.${data.technician_profile.tier}`))}</div></div>
                     <div><div class="k">${Z.esc(Z.t('tech.rating'))}</div><div class="v">${
                       data.technician_profile.rating ? data.technician_profile.rating.toFixed(1) + ' ★' : '—'
                     }</div></div>
                     <div><div class="k">${Z.esc(Z.t('tech.completed'))}</div><div class="v">${data.technician_profile.completed_visits}</div></div>
                   </div>
                 </div>`
              : ''
          }
          ${
            data.invoice
              ? `<div class="card">
                   <h2>${Z.esc(Z.t('visit.invoice'))}</h2>
                   <div class="kv">
                     <div><div class="k">${Z.esc(Z.t('invoice.number'))}</div><div class="v">${Z.esc(data.invoice.number)}</div></div>
                     <div><div class="k">${Z.esc(Z.t('invoice.total'))}</div><div class="v">${Z.esc(Z.money(data.invoice.total))}</div></div>
                   </div>
                   <a class="btn ghost" style="margin-top:.7rem" href="#/invoice/${data.invoice.id}">${Z.esc(Z.t('invoice.open'))}</a>
                 </div>`
              : ''
          }
          ${
            v.status === 'completed'
              ? `<div class="card">
                   <h2>${Z.esc(Z.t('visit.rate'))}</h2>
                   ${
                     data.ratings.some((r) => r.mine)
                       ? `<p class="muted">${Z.esc(Z.t('visit.rated'))}</p>
                          ${data.ratings
                            .filter((r) => r.mine)
                            .map((r) => `<div>${'★'.repeat(r.score)}${r.comment ? ` — ${Z.esc(r.comment)}` : ''}</div>`)
                            .join('')}`
                       : `<form id="rate-form">
                            <div class="field"><label>${Z.esc(Z.t('visit.score'))}</label>
                              <select name="score"><option value="5">5 ★</option><option value="4">4 ★</option><option value="3">3 ★</option><option value="2">2 ★</option><option value="1">1 ★</option></select></div>
                            <div class="field"><label>${Z.esc(Z.t('visit.comment'))}</label><input name="comment" maxlength="1000" /></div>
                            <button class="btn primary" type="submit">${Z.esc(Z.t('visit.submit_rating'))}</button>
                          </form>`
                   }
                 </div>`
              : ''
          }
        </div>
      </div>`);

    this.bind(root, data, v, isCompany, isTech);
    const chat = root.querySelector('#chat-box');
    if (chat) chat.scrollTop = chat.scrollHeight;
  },

  actionsCard(v, isCompany, isTech, isAdmin) {
    const buttons = [];
    if (isTech && v.status === 'scheduled') {
      buttons.push(`<button class="btn primary block" data-action="start">${Z.esc(Z.t('visit.start'))}</button>`);
    }
    if (isTech && v.status === 'in_progress') {
      buttons.push(
        `<form id="finish-form" class="stack" style="gap:.5rem">
           <div class="field" style="margin:0"><label>${Z.esc(Z.t('visit.finish_note'))}</label>
             <textarea name="note" rows="3" maxlength="2000" placeholder="${Z.esc(Z.t('visit.finish_note_hint'))}"></textarea></div>
           <button class="btn primary block" type="submit">${Z.esc(Z.t('visit.finish'))}</button>
         </form>`
      );
    }
    if (isCompany && v.status === 'awaiting_confirmation') {
      buttons.push(`<button class="btn ok block" data-action="confirm">${Z.esc(Z.t('visit.confirm_completion'))}</button>`);
    }
    if ((isCompany || isTech) && ['requested', 'scheduled'].includes(v.status)) {
      buttons.push(`<button class="btn danger block" data-action="cancel">${Z.esc(Z.t('visit.cancel_visit'))}</button>`);
    }
    if ((isCompany || isTech) && ['scheduled', 'in_progress', 'awaiting_confirmation'].includes(v.status)) {
      buttons.push(`<button class="btn warn block" data-action="dispute">${Z.esc(Z.t('visit.dispute'))}</button>`);
    }
    if (v.status === 'awaiting_confirmation') {
      buttons.push(
        `<p class="muted" style="font-size:.82rem">${Z.esc(
          Z.t('visit.auto_release_note', { hours: Z.state.bootstrap ? Z.state.bootstrap.limits.auto_release_hours : 48 })
        )}</p>`
      );
    }
    if (!buttons.length) return '';
    return `<div class="card"><h2>${Z.esc(Z.t('visit.actions'))}</h2><div class="stack" style="gap:.5rem">${buttons.join('')}</div></div>`;
  },

  bind(root, data, v, isCompany, isTech) {
    const refresh = root.querySelector('[data-action="refresh"]');
    if (refresh) refresh.addEventListener('click', () => this.render(root, Z.state.route));

    for (const btn of root.querySelectorAll('[data-accept]')) {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await Z.api('POST', `/api/offers/${btn.getAttribute('data-accept')}/accept`);
          Z.toast(Z.t('visit.offer_accepted'), 'ok');
          this.render(root, Z.state.route);
        } catch (err) {
          Z.toast(Z.errText(err), 'error');
          btn.disabled = false;
        }
      });
    }

    const act = async (action, body, confirmKey, okKey) => {
      if (confirmKey && !window.confirm(Z.t(confirmKey))) return;
      try {
        await Z.api('POST', `/api/visits/${v.id}/${action}`, body);
        Z.toast(Z.t(okKey), 'ok');
        this.render(root, Z.state.route);
      } catch (err) {
        Z.toast(Z.errText(err), 'error');
      }
    };

    const start = root.querySelector('[data-action="start"]');
    if (start) start.addEventListener('click', () => act('start', {}, 'visit.confirm_start', 'visit.started'));

    const confirmBtn = root.querySelector('[data-action="confirm"]');
    if (confirmBtn) confirmBtn.addEventListener('click', () => act('confirm', {}, 'visit.confirm_confirm', 'visit.completed_toast'));

    const cancel = root.querySelector('[data-action="cancel"]');
    if (cancel) {
      cancel.addEventListener('click', () => {
        const reason = window.prompt(Z.t('visit.cancel_prompt'));
        if (reason === null) return;
        act('cancel', { reason }, 'visit.confirm_cancel', 'visit.cancelled_toast');
      });
    }

    const dispute = root.querySelector('[data-action="dispute"]');
    if (dispute) {
      dispute.addEventListener('click', () => {
        const reason = window.prompt(Z.t('visit.dispute_prompt'));
        if (!reason || reason.trim().length < 10) {
          if (reason !== null) Z.toast(Z.t('visit.dispute_too_short'), 'error');
          return;
        }
        act('dispute', { reason }, null, 'visit.dispute_opened');
      });
    }

    const finish = root.querySelector('#finish-form');
    if (finish) {
      finish.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const values = UI.values(finish);
        try {
          await Z.api('POST', `/api/visits/${v.id}/finish`, { note: values.note || null });
          Z.toast(Z.t('visit.finished_toast'), 'ok');
          this.render(root, Z.state.route);
        } catch (err) {
          Z.toast(Z.errText(err), 'error');
        }
      });
    }

    const chatForm = root.querySelector('#chat-form');
    if (chatForm) {
      chatForm.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const input = chatForm.querySelector('input[name=body]');
        const body = input.value.trim();
        if (!body) return;
        input.value = '';
        try {
          await Z.api('POST', `/api/visits/${v.id}/messages`, { body });
          this.render(root, Z.state.route);
        } catch (err) {
          Z.toast(Z.errText(err), 'error');
          input.value = body;
        }
      });
    }

    const rateForm = root.querySelector('#rate-form');
    if (rateForm) {
      rateForm.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          await Z.api('POST', `/api/visits/${v.id}/rate`, UI.values(rateForm));
          Z.toast(Z.t('visit.rating_saved'), 'ok');
          this.render(root, Z.state.route);
        } catch (err) {
          Z.toast(Z.errText(err), 'error');
        }
      });
    }
  },
};

window.Visit = Visit;
