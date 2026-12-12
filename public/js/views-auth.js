/* Login, registration and the profile screen. */

const Auth = {
  tab: 'login',
  role: 'company',

  render(root) {
    const lang = Z.state.lang;
    root.innerHTML = `
      <div class="auth-wrap">
        <div class="auth-card">
          <a class="brand" href="#/login"><span class="brand-mark">زي</span>
            <span>${Z.esc(Z.t('app.name'))}<small>${Z.esc(Z.t('app.tagline'))}</small></span></a>
          <div class="row" style="justify-content:flex-end;margin-bottom:.4rem">
            <button class="btn ghost sm" data-lang-toggle>${lang === 'ar' ? 'English' : 'العربية'}</button>
          </div>
          <div class="seg">
            <button data-tab="login" class="${this.tab === 'login' ? 'active' : ''}">${Z.esc(Z.t('auth.login_title'))}</button>
            <button data-tab="register" class="${this.tab === 'register' ? 'active' : ''}">${Z.esc(Z.t('auth.register_title'))}</button>
          </div>
          ${this.tab === 'login' ? this.loginForm() : this.registerForm()}
          <p class="muted" style="margin-top:1rem;font-size:.8rem">${Z.esc(Z.t('auth.demo_hint'))}</p>
        </div>
      </div>`;

    root.querySelector('[data-lang-toggle]').addEventListener('click', () => Z.setLang(lang === 'ar' ? 'en' : 'ar', false));
    for (const btn of root.querySelectorAll('[data-tab]')) {
      btn.addEventListener('click', () => {
        this.tab = btn.getAttribute('data-tab');
        this.render(root);
      });
    }
    if (this.tab === 'login') this.bindLogin(root);
    else this.bindRegister(root);
  },

  loginForm() {
    return `
      <form id="login-form" autocomplete="on">
        <div class="field"><label for="email">${Z.esc(Z.t('auth.email'))}</label>
          <input id="email" name="email" type="email" required autocomplete="username" /></div>
        <div class="field"><label for="password">${Z.esc(Z.t('auth.password'))}</label>
          <input id="password" name="password" type="password" required autocomplete="current-password" /></div>
        <button class="btn primary block" type="submit">${Z.esc(Z.t('auth.submit_login'))}</button>
      </form>`;
  },

  registerForm() {
    const role = this.role;
    const closed = Z.state.bootstrap && Z.state.bootstrap.platform.allow_registration === false;
    return `
      ${closed ? `<div class="notice">${Z.esc(Z.t('auth.registration_closed'))}</div>` : ''}
      <div class="seg">
        <button data-role="company" class="${role === 'company' ? 'active' : ''}">${Z.esc(Z.t('auth.role_company'))}</button>
        <button data-role="technician" class="${role === 'technician' ? 'active' : ''}">${Z.esc(Z.t('auth.role_technician'))}</button>
      </div>
      <form id="register-form" autocomplete="on">
        <div class="form-grid">
          <div class="field"><label>${Z.esc(Z.t('auth.name'))}</label><input name="name" required minlength="2" /></div>
          <div class="field"><label>${Z.esc(Z.t('auth.email'))}</label><input name="email" type="email" required /></div>
          <div class="field"><label>${Z.esc(Z.t('auth.password'))}</label><input name="password" type="password" required minlength="8" /></div>
          <div class="field"><label>${Z.esc(Z.t('auth.phone'))} <small class="muted">(${Z.esc(Z.t('app.optional'))})</small></label><input name="phone" placeholder="+20 100 000 0000" /></div>
          <div class="field"><label>${Z.esc(Z.t('auth.city'))}</label><input name="city" required /></div>
        </div>
        ${
          role === 'company'
            ? `<div class="form-grid">
                 <div class="field"><label>${Z.esc(Z.t('auth.company_name'))}</label><input name="company_name" /></div>
                 <div class="field"><label>${Z.esc(Z.t('auth.tax_id'))} <small class="muted">(${Z.esc(Z.t('app.optional'))})</small></label><input name="tax_id" /></div>
                 <div class="field"><label>${Z.esc(Z.t('auth.industry'))} <small class="muted">(${Z.esc(Z.t('app.optional'))})</small></label><input name="industry" /></div>
               </div>`
            : `<div class="form-grid">
                 <div class="field"><label>${Z.esc(Z.t('auth.specialty'))}</label>
                   <select name="specialty">${UI.specialtyOptions('network')}</select></div>
                 <div class="field"><label>${Z.esc(Z.t('auth.hourly_rate'))} <small class="muted">(${Z.esc(Z.t('app.optional'))})</small></label>
                   <input name="hourly_rate" type="number" min="0" step="1" /></div>
                 <div class="field"><label>${Z.esc(Z.t('auth.skills'))} <small class="muted">(${Z.esc(Z.t('app.optional'))})</small></label>
                   <input name="skills" placeholder="MikroTik, VLAN, Firewall" /></div>
               </div>
               <div class="field"><label>${Z.esc(Z.t('auth.bio'))} <small class="muted">(${Z.esc(Z.t('app.optional'))})</small></label>
                 <textarea name="bio" rows="2"></textarea></div>
               <div class="notice">${Z.esc(Z.t('auth.technician_review_notice'))}</div>`
        }
        <button class="btn primary block" type="submit" ${closed ? 'disabled' : ''} style="margin-top:.8rem">${Z.esc(
          Z.t('auth.submit_register')
        )}</button>
      </form>`;
  },

  bindLogin(root) {
    const form = root.querySelector('#login-form');
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const btn = form.querySelector('button[type=submit]');
      btn.disabled = true;
      try {
        const data = await Z.api('POST', '/api/auth/login', UI.values(form));
        Z.state.me = data.user;
        Z.state.profile = data.profile;
        Z.state.wallet = data.wallet;
        await Z.loadNotifications();
        Z.go(Z.state.me.role === 'admin' ? '/admin' : Z.state.me.role === 'technician' ? '/tech' : '/company');
      } catch (err) {
        Z.toast(Z.errText(err), 'error');
      } finally {
        btn.disabled = false;
      }
    });
  },

  bindRegister(root) {
    for (const btn of root.querySelectorAll('[data-role]')) {
      btn.addEventListener('click', () => {
        this.role = btn.getAttribute('data-role');
        this.render(root);
      });
    }
    const form = root.querySelector('#register-form');
    if (!form) return;
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const values = UI.values(form);
      const payload = {
        role: this.role,
        name: values.name,
        email: values.email,
        password: values.password,
        phone: values.phone,
        city: values.city,
        lang: Z.state.lang,
      };
      if (this.role === 'company') {
        payload.company = {
          company_name: values.company_name,
          tax_id: values.tax_id,
          industry: values.industry,
        };
      } else {
        payload.technician = {
          specialty: values.specialty,
          skills: values.skills,
          hourly_rate: values.hourly_rate || null,
          bio: values.bio,
        };
      }
      const btn = form.querySelector('button[type=submit]');
      btn.disabled = true;
      try {
        const data = await Z.api('POST', '/api/auth/register', payload);
        Z.state.me = data.user;
        Z.state.profile = data.profile;
        Z.state.wallet = data.wallet;
        Z.toast(Z.t('auth.welcome'), 'ok');
        Z.go(this.role === 'technician' ? '/tech' : '/company');
      } catch (err) {
        Z.toast(Z.errText(err), 'error');
      } finally {
        btn.disabled = false;
      }
    });
  },

  async renderProfile(root) {
    const me = Z.state.me;
    root.innerHTML = Z.shell(Z.loadingView());
    const data = await Z.api('GET', '/api/me');
    Z.state.me = data.user;
    Z.state.profile = data.profile;
    Z.state.wallet = data.wallet;
    const profile = data.profile || {};
    const isTech = me.role === 'technician';
    const isCompany = me.role === 'company';

    root.innerHTML = Z.shell(`
      <div class="page-head"><div><h1>${Z.esc(Z.t('profile.title'))}</h1><p>${Z.esc(Z.t('profile.subtitle'))}</p></div></div>
      <div class="grid two">
        <div class="card">
          <h2>${Z.esc(Z.t('profile.details'))}</h2>
          <form id="profile-form">
            <div class="form-grid">
              <div class="field"><label>${Z.esc(Z.t('auth.name'))}</label><input name="name" value="${Z.esc(data.user.name)}" required /></div>
              <div class="field"><label>${Z.esc(Z.t('auth.phone'))}</label><input name="phone" value="${Z.esc(data.user.phone || '')}" /></div>
              <div class="field"><label>${Z.esc(Z.t('auth.city'))}</label><input name="city" value="${Z.esc(data.user.city || '')}" /></div>
            </div>
            ${
              isCompany
                ? `<div class="form-grid">
                     <div class="field"><label>${Z.esc(Z.t('auth.company_name'))}</label><input name="company_name" value="${Z.esc(profile.company_name || '')}" /></div>
                     <div class="field"><label>${Z.esc(Z.t('auth.tax_id'))}</label><input name="tax_id" value="${Z.esc(profile.tax_id || '')}" /></div>
                     <div class="field"><label>${Z.esc(Z.t('auth.industry'))}</label><input name="industry" value="${Z.esc(profile.industry || '')}" /></div>
                   </div>`
                : ''
            }
            ${
              isTech
                ? `<div class="form-grid">
                     <div class="field"><label>${Z.esc(Z.t('auth.specialty'))}</label><select name="specialty">${UI.specialtyOptions(profile.specialty)}</select></div>
                     <div class="field"><label>${Z.esc(Z.t('auth.hourly_rate'))}</label><input name="hourly_rate" type="number" min="0" value="${profile.hourly_rate ? profile.hourly_rate / 100 : ''}" /></div>
                     <div class="field"><label>${Z.esc(Z.t('auth.skills'))}</label><input name="skills" value="${Z.esc((profile.skills || []).join(', '))}" /></div>
                   </div>
                   <div class="field"><label>${Z.esc(Z.t('auth.bio'))}</label><textarea name="bio" rows="2">${Z.esc(profile.bio || '')}</textarea></div>
                   <div class="field"><label><input type="checkbox" name="available" ${profile.available ? 'checked' : ''} style="width:auto" /> ${Z.esc(Z.t('tech.available'))}</label></div>`
                : ''
            }
            <button class="btn primary" type="submit">${Z.esc(Z.t('app.save'))}</button>
          </form>
        </div>
        <div class="stack">
          <div class="card">
            <h2>${Z.esc(Z.t('profile.language'))}</h2>
            <div class="row">
              <button class="btn ${Z.state.lang === 'ar' ? 'primary' : 'ghost'}" data-set-lang="ar">${Z.esc(Z.t('profile.arabic'))}</button>
              <button class="btn ${Z.state.lang === 'en' ? 'primary' : 'ghost'}" data-set-lang="en">${Z.esc(Z.t('profile.english'))}</button>
            </div>
            <p class="muted" style="margin-top:.6rem;font-size:.82rem">${Z.esc(Z.t('profile.language_hint'))}</p>
          </div>
          <div class="card">
            <h2>${Z.esc(Z.t('profile.security'))}</h2>
            <form id="password-form">
              <div class="field"><label>${Z.esc(Z.t('auth.current_password'))}</label><input name="current_password" type="password" required /></div>
              <div class="field"><label>${Z.esc(Z.t('auth.new_password'))}</label><input name="password" type="password" minlength="8" required /></div>
              <button class="btn ghost" type="submit">${Z.esc(Z.t('profile.change_password'))}</button>
            </form>
          </div>
          <div class="card">
            <h2>${Z.esc(Z.t('profile.data'))}</h2>
            <p class="muted" style="font-size:.85rem">${Z.esc(Z.t('profile.export_hint'))}</p>
            <a class="btn ghost" href="/api/me/export" download>${Z.esc(Z.t('profile.export_data'))}</a>
          </div>
        </div>
      </div>`);

    for (const btn of root.querySelectorAll('[data-set-lang]')) {
      btn.addEventListener('click', () => Z.setLang(btn.getAttribute('data-set-lang')));
    }

    root.querySelector('#profile-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const values = UI.values(ev.target);
      const payload = { name: values.name, phone: values.phone, city: values.city };
      if (isCompany) payload.company = { company_name: values.company_name, tax_id: values.tax_id, industry: values.industry };
      if (isTech) {
        payload.technician = {
          specialty: values.specialty,
          hourly_rate: values.hourly_rate,
          skills: values.skills,
          bio: values.bio,
          available: values.available,
        };
      }
      try {
        const res = await Z.api('PATCH', '/api/me', payload);
        Z.state.profile = res.profile;
        Z.toast(Z.t('profile.saved'), 'ok');
        this.renderProfile(root);
      } catch (err) {
        Z.toast(Z.errText(err), 'error');
      }
    });

    root.querySelector('#password-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        await Z.api('PATCH', '/api/me', UI.values(ev.target));
        Z.toast(Z.t('profile.password_changed'), 'ok');
        ev.target.reset();
      } catch (err) {
        Z.toast(Z.errText(err), 'error');
      }
    });
  },
};

window.Auth = Auth;
