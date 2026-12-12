/* Wallet, ledger and the printable invoice. */

const Wallet = {
  async render(root) {
    root.innerHTML = Z.shell(Z.loadingView());
    const data = await Z.api('GET', '/api/wallet');
    Z.state.wallet = data.wallet;
    const limits = (Z.state.bootstrap && Z.state.bootstrap.limits) || {};
    const me = Z.state.me;

    root.innerHTML = Z.shell(`
      <div class="page-head">
        <div><h1>${Z.esc(Z.t('wallet.title'))}</h1><p>${Z.esc(Z.t('wallet.subtitle'))}</p></div>
        <div class="stat" style="min-width:220px">
          <div class="label">${Z.esc(Z.t('wallet.balance'))}</div>
          <div class="value">${Z.esc(Z.money(data.wallet.balance))}</div>
          <div class="hint">${Z.esc(data.wallet.currency)}</div>
        </div>
      </div>

      <div class="notice" style="margin-bottom:1rem">${Z.esc(Z.t('wallet.simulated_notice'))}</div>

      <div class="grid two">
        <div class="card">
          <h2>${Z.esc(Z.t('wallet.topup'))}</h2>
          <form id="topup-form">
            <div class="field"><label>${Z.esc(Z.t('wallet.amount'))} (${Z.esc(Z.currency())})</label>
              <input name="amount" type="number" min="${(limits.min_topup || 10000) / 100}" step="1" required />
              <div class="hint">${Z.esc(Z.t('wallet.min_amount', { amount: Z.money(limits.min_topup || 10000) }))}</div></div>
            <div class="field"><label>${Z.esc(Z.t('wallet.method'))}</label>
              <select name="method">
                <option value="card_mock">${Z.esc(Z.t('wallet.method_card'))}</option>
                <option value="wallet_mock">${Z.esc(Z.t('wallet.method_wallet'))}</option>
                <option value="bank_transfer">${Z.esc(Z.t('wallet.method_bank'))}</option>
              </select></div>
            <button class="btn primary" type="submit">${Z.esc(Z.t('wallet.topup_now'))}</button>
          </form>
        </div>

        ${
          me.role === 'admin'
            ? ''
            : `<div class="card">
                 <h2>${Z.esc(Z.t('wallet.withdraw'))}</h2>
                 <form id="withdraw-form">
                   <div class="field"><label>${Z.esc(Z.t('wallet.amount'))} (${Z.esc(Z.currency())})</label>
                     <input name="amount" type="number" min="${(limits.min_withdrawal || 10000) / 100}" step="1" required /></div>
                   <div class="field"><label>${Z.esc(Z.t('wallet.method'))}</label>
                     <select name="method">
                       <option value="bank_transfer">${Z.esc(Z.t('wallet.method_bank'))}</option>
                       <option value="mobile_wallet">${Z.esc(Z.t('wallet.method_mobile'))}</option>
                     </select></div>
                   <div class="field"><label>${Z.esc(Z.t('wallet.destination'))}</label>
                     <input name="destination" required minlength="3" placeholder="${Z.esc(Z.t('wallet.destination_hint'))}" /></div>
                   <button class="btn ghost" type="submit">${Z.esc(Z.t('wallet.withdraw_now'))}</button>
                 </form>
               </div>`
        }
      </div>

      <div class="card flush" style="margin-top:1rem">
        <div class="card-head"><h2>${Z.esc(Z.t('wallet.ledger'))}</h2></div>
        <div class="table-wrap">
          <table>
            <thead><tr>
              <th>${Z.esc(Z.t('wallet.date'))}</th>
              <th>${Z.esc(Z.t('wallet.type'))}</th>
              <th>${Z.esc(Z.t('wallet.note'))}</th>
              <th class="num">${Z.esc(Z.t('wallet.amount'))}</th>
              <th class="num">${Z.esc(Z.t('wallet.balance_after'))}</th>
            </tr></thead>
            <tbody>
              ${
                data.ledger.length
                  ? data.ledger
                      .map(
                        (l) => `<tr>
                    <td>${Z.esc(Z.dateTime(l.created_at))}</td>
                    <td>${Z.esc(Z.t(`ledger.${l.type}`))}</td>
                    <td>${Z.esc(l.visit_title || l.note || '')}</td>
                    <td class="num" style="color:${l.amount < 0 ? 'var(--danger)' : 'var(--ok)'}">${
                          l.amount < 0 ? '−' : '+'
                        }${Z.esc(Z.money(Math.abs(l.amount)))}</td>
                    <td class="num">${l.balance_after === null ? '—' : Z.esc(Z.money(l.balance_after))}</td>
                  </tr>`
                      )
                      .join('')
                  : `<tr><td colspan="5">${Z.esc(Z.t('wallet.no_ledger'))}</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>

      ${
        data.withdrawals.length
          ? `<div class="card flush" style="margin-top:1rem">
               <div class="card-head"><h2>${Z.esc(Z.t('wallet.withdrawals'))}</h2></div>
               <div class="table-wrap"><table>
                 <thead><tr><th>${Z.esc(Z.t('wallet.date'))}</th><th>${Z.esc(Z.t('wallet.method'))}</th>
                   <th class="num">${Z.esc(Z.t('wallet.amount'))}</th><th>${Z.esc(Z.t('app.status'))}</th></tr></thead>
                 <tbody>${data.withdrawals
                   .map(
                     (w) => `<tr><td>${Z.esc(Z.dateTime(w.created_at))}</td><td><span class="ltr">${Z.esc(w.destination || w.method)}</span></td>
                       <td class="num">${Z.esc(Z.money(w.amount))}</td><td>${Z.badge(w.status, 'withdrawal')}</td></tr>`
                   )
                   .join('')}</tbody>
               </table></div>
             </div>`
          : ''
      }`);

    const topup = root.querySelector('#topup-form');
    topup.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const values = UI.values(topup);
      try {
        const res = await Z.api('POST', '/api/wallet/topup', { amount: values.amount, method: values.method });
        Z.toast(
          res.topup_status === 'completed' ? Z.t('wallet.topup_done') : Z.t('wallet.topup_pending'),
          'ok'
        );
        this.render(root);
      } catch (err) {
        Z.toast(Z.errText(err), 'error');
      }
    });

    const withdraw = root.querySelector('#withdraw-form');
    if (withdraw) {
      withdraw.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const values = UI.values(withdraw);
        try {
          await Z.api('POST', '/api/wallet/withdraw', values);
          Z.toast(Z.t('wallet.withdraw_requested'), 'ok');
          this.render(root);
        } catch (err) {
          Z.toast(Z.errText(err), 'error');
        }
      });
    }
  },

  async renderInvoice(root, route) {
    root.innerHTML = Z.shell(Z.loadingView());
    const id = route.parts[1];
    let data;
    try {
      data = await Z.api('GET', `/api/invoices/${id}`);
    } catch (err) {
      root.innerHTML = Z.shell(Z.errorView(err));
      return;
    }
    const inv = data.invoice;
    root.innerHTML = Z.shell(`
      <div class="row no-print" style="justify-content:space-between;margin-bottom:1rem">
        <a class="btn ghost sm" href="#/visit/${inv.visit_id}">← ${Z.esc(Z.t('app.back'))}</a>
        <button class="btn primary sm" id="print-btn">${Z.esc(Z.t('invoice.print'))}</button>
      </div>
      <div class="invoice-sheet">
        <header>
          <div>
            <div class="brand"><span class="brand-mark">زي</span><span>${Z.esc(Z.t('app.name'))}</span></div>
            <div class="muted">${Z.esc(Z.t('app.tagline'))}</div>
          </div>
          <div style="text-align:end">
            <h2 style="margin:0">${Z.esc(Z.t('invoice.title'))}</h2>
            <div><strong>${Z.esc(inv.number)}</strong></div>
            <div class="muted">${Z.esc(Z.date(inv.issued_at))}</div>
          </div>
        </header>
        <div class="grid two" style="margin-bottom:1rem">
          <div>
            <div class="k muted">${Z.esc(Z.t('invoice.billed_to'))}</div>
            <div><strong>${Z.esc(inv.company_name || '—')}</strong></div>
            <div class="muted">${Z.esc(inv.company_contact || '')}</div>
            <div class="muted">${Z.esc(inv.company_city || '')}</div>
            ${inv.tax_id ? `<div class="muted">${Z.esc(Z.t('auth.tax_id'))}: <span class="ltr">${Z.esc(inv.tax_id)}</span></div>` : ''}
          </div>
          <div>
            <div class="k muted">${Z.esc(Z.t('invoice.service_by'))}</div>
            <div><strong>${Z.esc(inv.technician_name || '—')}</strong></div>
            <div class="muted">${Z.esc(Z.t(`tier.${inv.technician_tier || 'bronze'}`))}</div>
            <div class="muted">${Z.esc(Z.t('visit.scheduled_for'))}: ${Z.esc(Z.dateTime(inv.scheduled_at))}</div>
          </div>
        </div>
        <table>
          <thead><tr><th>${Z.esc(Z.t('invoice.item'))}</th><th class="num">${Z.esc(Z.t('invoice.total'))}</th></tr></thead>
          <tbody>
            <tr>
              <td>${Z.esc(inv.visit_title || '')}<br /><small class="muted">${Z.esc(Z.t(`specialty.${inv.specialty}`))} · ${Z.esc(
                Z.date(inv.completed_at)
              )}</small></td>
              <td class="num">${Z.esc(Z.money(inv.subtotal))}</td>
            </tr>
          </tbody>
        </table>
        <div class="row" style="justify-content:flex-end;margin-top:1rem">
          <div style="min-width:240px">
            <div class="row" style="justify-content:space-between"><span>${Z.esc(Z.t('invoice.subtotal'))}</span><strong>${Z.esc(
              Z.money(inv.subtotal)
            )}</strong></div>
            <div class="row" style="justify-content:space-between"><span class="muted">${Z.esc(Z.t('invoice.commission'))} (${
              inv.commission_rate || 0
            }%)</span><span class="muted">${Z.esc(Z.money(inv.commission))}</span></div>
            <hr />
            <div class="row" style="justify-content:space-between"><strong>${Z.esc(Z.t('invoice.total'))}</strong><span class="total">${Z.esc(
              Z.money(inv.total)
            )}</span></div>
          </div>
        </div>
        <p class="muted" style="font-size:.78rem;margin-top:1.5rem">${Z.esc(Z.t('invoice.footer'))}</p>
      </div>`);
    const printBtn = root.querySelector('#print-btn');
    if (printBtn) printBtn.addEventListener('click', () => window.print());
  },
};

window.Wallet = Wallet;
