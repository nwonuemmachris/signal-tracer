const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const api = (url, opt) => Auth.json(url, opt);
const nat = (a, b) => (a || '').localeCompare(b || '', undefined, { numeric: true });
let signals = [], hits = [];

async function start(me) {
  $('branch').textContent = '· ' + me.branch;
  $('adminlink').hidden = me.role !== 'admin';
  try {
    const units = await api('/api/units');
    $('unit').innerHTML = units.map(u => `<option>${esc(u)}</option>`).join('');
    $('empty').textContent = units.length ? '' : 'No units yet for this plant branch.';
    if (units.length) await loadSignals();
  } catch (e) { $('empty').textContent = e.message; }
}

async function loadSignals() {
  $('diagram').innerHTML = ''; $('status').textContent = '';
  signals = (await api('/api/signals?unit=' + encodeURIComponent($('unit').value))).sort((a, b) => nat(a.io_panel, b.io_panel) || nat(a.io_number, b.io_number));
  $('rows').innerHTML = signals.map((s, i) => `<tr class="click" data-i="${i}"><td>${esc(s.io_number)}</td><td>${esc(s.io_panel)}</td><td>${esc(s.signal_code)}</td><td>${esc(s.equipment?.tag)}</td><td>${esc(s.equipment_terminal)}</td><td>${esc(s.signal_type)}</td><td>${s.hops.length}</td></tr>`).join('');
  $('eqlist').innerHTML = [...new Set(signals.map(s => s.equipment?.tag))].map(t => `<option value="${esc(t)}">`).join('');
}

async function trace() {
  $('status').className = 'msg'; $('status').textContent = 'Loading…';
  try {
    const { equipment, signal } = await api(`/api/path?unit=${encodeURIComponent($('unit').value)}&equipment=${encodeURIComponent($('eq').value.trim())}&io=${encodeURIComponent($('io').value.trim())}`);
    $('status').textContent = [signal.signal_code, signal.description].filter(Boolean).join(' – ');
    draw([
      { kind: 'io', title: signal.io_number, lines: [signal.io_panel || 'I/O module', `Ter Grp ${signal.ter_grp || '—'} / No ${signal.ter_no || '—'}`, signal.signal_type || ''] },
      ...signal.hops.map(h => ({ kind: 'jb', title: h.jb.jb_number, lines: [h.jb.type, 'Tag: ' + (h.jb_tag || '—')], loc: h.jb.location })),
      { kind: 'eq', title: equipment.tag, lines: [equipment.description || '', 'Tag: ' + (signal.equipment_terminal || '—')], loc: equipment.location }
    ]);
  } catch (e) { $('status').className = 'msg err'; $('status').textContent = e.message; $('diagram').innerHTML = ''; }
}

async function openSignal(s) {
  if ($('unit').value !== s.unit.name) { $('unit').value = s.unit.name; await loadSignals(); }
  $('eq').value = s.equipment.tag; $('io').value = s.io_number; trace(); scrollTo({ top: 0, behavior: 'smooth' });
}

async function search() {
  const q = $('q').value.trim(); if (!q) return;
  $('hitmsg').className = 'msg'; $('hitmsg').textContent = 'Searching…';
  try {
    hits = await api('/api/search?q=' + encodeURIComponent(q) + ($('thisunit').checked ? '&unit=' + encodeURIComponent($('unit').value) : ''));
    $('hits').innerHTML = hits.map((s, i) => `<tr class="click" data-i="${i}"><td>${esc(s.signal_code)}</td><td>${esc(s.unit.name)}</td><td>${esc(s.equipment?.tag)}</td><td>${esc(s.io_number)}</td><td>${esc(s.description)}</td></tr>`).join('');
    $('hitmsg').textContent = hits.length ? `${hits.length}${hits.length === 500 ? '+ (showing first 500)' : ''} signals contain “${q}”. Click one to trace it.` : `No signal code contains “${q}”.`;
  } catch (e) { $('hitmsg').className = 'msg err'; $('hitmsg').textContent = e.message; }
}

const wrap = (t, n) => {
  if (!t) return [];
  const out = []; let cur = '';
  for (const w of ('Location: ' + t).split(' ')) { if ((cur + ' ' + w).trim().length > n) { out.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); }
  out.push(cur); return out.slice(0, 4);
};

// The drawing is built purely from the data: N hops in the database = N+2 boxes.
function draw(nodes) {
  nodes.forEach(n => (n.locLines = wrap(n.loc, 26)));
  const W = 200, G = 70, P = 16, H = 116 + 16 * Math.max(0, ...nodes.map(n => n.locLines.length)), color = { io: 'var(--io)', jb: 'var(--jb)', eq: 'var(--eq)' };
  const label = { io: 'I/O MODULE', jb: 'JUNCTION BOX', eq: 'EQUIPMENT' };
  let svg = `<svg width="${P * 2 + nodes.length * W + (nodes.length - 1) * G}" height="${H + P * 2}" role="img" aria-label="Cable path">
  <defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="var(--mute)"/></marker></defs>`;
  nodes.forEach((n, i) => {
    const x = P + i * (W + G), y = P;
    if (i) svg += `<line x1="${x - G}" y1="${y + H / 2}" x2="${x - 2}" y2="${y + H / 2}" stroke="var(--mute)" stroke-width="2" marker-end="url(#a)"/>`;
    svg += `<rect x="${x}" y="${y}" width="${W}" height="${H}" rx="4" fill="var(--panel)" stroke="${color[n.kind]}" stroke-width="2.5"/>
      <rect x="${x}" y="${y}" width="${W}" height="22" rx="4" fill="${color[n.kind]}"/>
      <text x="${x + 8}" y="${y + 15}" font-size="11" font-weight="600" style="fill:#fff">${label[n.kind]}</text>
      <text x="${x + 8}" y="${y + 46}" font-size="16" font-weight="600">${esc(n.title)}</text>
      ${n.lines.map((l, k) => `<text x="${x + 8}" y="${y + 66 + k * 16}" font-size="12" style="fill:var(--mute)">${esc(l)}</text>`).join('')}
      ${n.locLines.map((l, k) => `<text x="${x + 8}" y="${y + 66 + (n.lines.length + k) * 16}" font-size="12" font-weight="600">${esc(l)}</text>`).join('')}`;
  });
  $('diagram').innerHTML = svg + '</svg>';
}

$('go').onclick = trace;
[$('eq'), $('io')].forEach(el => el.addEventListener('keydown', e => e.key === 'Enter' && trace()));
$('q').addEventListener('keydown', e => e.key === 'Enter' && search());
$('searchgo').onclick = search;
$('unit').onchange = () => loadSignals().catch(e => ($('empty').textContent = e.message));
$('rows').onclick = e => { const tr = e.target.closest('tr'); if (tr) openSignal(signals[tr.dataset.i]); };
$('hits').onclick = e => { const tr = e.target.closest('tr'); if (tr) openSignal(hits[tr.dataset.i]); };
Auth.init(start);
