/* Shared render helpers. */

const UI = {
  stat(labelKey, value, hint) {
    return `<div class="stat"><div class="label">${Z.esc(Z.t(labelKey))}</div><div class="value">${value}</div>${
      hint ? `<div class="hint">${Z.esc(hint)}</div>` : ''
    }</div>`;
  },

  sectionTitle(titleKey, actionHtml) {
    return `<div class="section-title"><h2>${Z.esc(Z.t(titleKey))}</h2>${actionHtml || ''}</div>`;
  },

  visitRow(v, href) {
    const tech = v.technician ? v.technician.name : null;
    return `
      <div class="visit-row" data-href="${href}">
        <div class="top">
          <div>
            <div class="title">${Z.esc(v.title)}</div>
            <div class="meta">
              <span>${Z.esc(Z.t(`specialty.${v.specialty}`))}</span>
              <span>${Z.esc(v.city)}</span>
              <span>${Z.esc(Z.dateTime(v.scheduled_at || v.preferred_from || v.created_at))}</span>
              ${tech ? `<span>${Z.esc(Z.t('visit.technician'))}: ${Z.esc(tech)}</span>` : ''}
              ${v.offers_count !== undefined ? `<span>${Z.esc(Z.t('visit.offers_count', { count: v.offers_count }))}</span>` : ''}
            </div>
          </div>
          <div class="row">
            ${v.price ? `<span class="price">${Z.esc(Z.money(v.price))}</span>` : ''}
            ${Z.badge(v.status)}
            ${v.payment_status && v.payment_status !== 'none' ? Z.badge(v.payment_status, 'payment') : ''}
          </div>
        </div>
      </div>`;
  },

  steps(v) {
    const flow = ['requested', 'scheduled', 'in_progress', 'awaiting_confirmation', 'completed'];
    if (v.status === 'cancelled' || v.status === 'expired') {
      return `<div class="steps"><div class="step done" style="flex:1">${Z.esc(Z.t('visit.cancelled'))}</div></div>`;
    }
    if (v.status === 'disputed') {
      return `<div class="steps"><div class="step done" style="flex:1">${Z.esc(Z.t('visit.disputed'))}</div></div>`;
    }
    const index = flow.indexOf(v.status);
    return `<div class="steps">${flow
      .map((s, i) => `<div class="step ${i < index ? 'done' : i === index ? 'current' : ''}">${Z.esc(Z.t(`status.${s}`))}</div>`)
      .join('')}</div>`;
  },

  empty(textKey) {
    return `<div class="empty">${Z.esc(Z.t(textKey))}</div>`;
  },

  values(form) {
    const out = {};
    for (const el of form.querySelectorAll('[name]')) {
      if (el.type === 'checkbox') out[el.name] = el.checked;
      else out[el.name] = el.value;
    }
    return out;
  },

  disabled(flag) {
    return flag ? 'disabled' : '';
  },

  option(value, label, selected) {
    return `<option value="${Z.esc(value)}" ${selected ? 'selected' : ''}>${Z.esc(label)}</option>`;
  },

  specialtyOptions(selected) {
    const list = (Z.state.bootstrap && Z.state.bootstrap.specialties) || ['other'];
    return list.map((s) => UI.option(s, Z.t(`specialty.${s}`), s === selected)).join('');
  },

  spinner() {
    return `<div class="loading"><div class="spinner"></div></div>`;
  },

  bindVisits(root) {
    for (const row of root.querySelectorAll('[data-href]')) {
      row.addEventListener('click', () => Z.go(row.getAttribute('data-href')));
    }
  },
};

window.UI = UI;
