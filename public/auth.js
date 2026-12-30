// Shared sign-in for every page: keeps the session, refreshes it quietly when it expires, and gates the page.
const Auth = (() => {
  const $ = id => document.getElementById(id);
  let s = null, me = null, ready = null;
  try { s = JSON.parse(localStorage.getItem('session')); } catch {}
  const save = v => { s = v; v ? localStorage.setItem('session', JSON.stringify(v)) : localStorage.removeItem('session'); };
  const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  async function refresh() {
    if (!s?.refresh) return false;
    const r = await post('/api/refresh', { refresh_token: s.refresh });
    if (!r.ok) return false;
    const j = await r.json(); save({ token: j.token, refresh: j.refresh }); return true;
  }
  async function call(url, opt = {}) {
    for (let i = 0; i < 2; i++) {
      const r = await fetch(url, { ...opt, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (s?.token || '') } });
      if (r.status === 401 && i === 0 && await refresh()) continue;
      if (r.status === 401) { save(null); show(null); }
      return r;
    }
  }
  async function json(url, opt) {
    const r = await call(url, opt);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || r.statusText);
    return j;
  }
  function show(m) { me = m; $('login').hidden = !!m; $('app').hidden = !m; $('logout').hidden = !m; $('who').textContent = m ? m.email : ''; }
  async function enter(showError) {
    let m;
    try { m = await json('/api/me'); }
    catch (e) { save(null); show(null); if (showError) $('lmsg').textContent = e.message; return; }
    show(m); await ready(m);
  }

  function setupMenu() {
    const btn = $('menutoggle');
    const header = document.querySelector('header');
    if (!btn || !header) return;

    const setOpen = (open) => {
      header.classList.toggle('nav-open', open);
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      btn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
      btn.innerHTML = open
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'
        : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>';
    };

    btn.onclick = () => setOpen(!header.classList.contains('nav-open'));

    header.querySelector('nav')?.addEventListener('click', e => {
      if (e.target.closest('a, button')) setOpen(false);
    });

    window.addEventListener('resize', () => {
      if (window.innerWidth > 900) setOpen(false);
    });
  }

  return {
    call, json,
    init(onReady) {
      ready = onReady;
      setupMenu();
      $('signin').onclick = async () => {
        $('lmsg').textContent = '';
        const r = await post('/api/login', { email: $('email').value.trim(), password: $('pw').value });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) return ($('lmsg').textContent = j.error || 'Sign-in failed.');
        save({ token: j.token, refresh: j.refresh }); $('pw').value = ''; enter(true);
      };
      $('pw').addEventListener('keydown', e => e.key === 'Enter' && $('signin').click());
      $('logout').onclick = () => { save(null); show(null); };
      s ? enter(false) : show(null);
    }
  };
})();
