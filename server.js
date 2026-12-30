const express = require('express');
const path = require('path');
const { admin, newAnon, paged } = require('./lib/db');
const exportExcel = require('./lib/export');
const sheets = require('./lib/sheets');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
const wrap = fn => (req, res) => fn(req, res).catch(e => res.status(e.status || 500).json({ error: e.message }));
const fail = (status, message) => Object.assign(new Error(message), { status });
const esc = s => String(s ?? '').replace(/[\\%_]/g, '\\$&');   // makes user text safe inside ilike

/* ---------- audit log ---------- */
async function audit(user, action, item, summary, details = null, signalId = null) {
  const { error } = await admin.from('audit_log').insert({ branch_id: user?.branch_id || null, user_id: user?.id || null, user_email: user?.email || 'unknown', action, item, summary, details, signal_id: signalId });
  if (error) console.error('Audit log failed:', error.message);   // never block the admin's work because logging failed
}
// One signal in the flat shape the admin form uses. Returns null unless it belongs to the given branch (this is the branch guard for edits/deletes).
async function flatSignal(id, branchId) {
  const { data: s } = await admin.from('signals')
    .select('*, unit:units!inner(name, branch_id), equipment(tag, description, location), hops:signal_hops(seq, jb_tag, jb:junction_boxes(jb_number, type, location))')
    .eq('id', id).eq('unit.branch_id', branchId).maybeSingle();
  if (!s) return null;
  s.hops.sort((a, b) => a.seq - b.seq);
  return {
    id: s.id, unit: s.unit?.name, equipment_tag: s.equipment?.tag, equipment_desc: s.equipment?.description, equipment_location: s.equipment?.location,
    io_panel: s.io_panel, io_number: s.io_number, equipment_terminal: s.equipment_terminal,
    signal_type: s.signal_type, description: s.description, signal_code: s.signal_code, ter_grp: s.ter_grp, ter_no: s.ter_no,
    hops: s.hops.map(h => ({ jb_type: h.jb?.type, jb_number: h.jb?.jb_number, jb_tag: h.jb_tag, jb_location: h.jb?.location }))
  };
}
function diff(a, b) {
  const ch = {};
  for (const k of Object.keys(b)) if (k !== 'id' && JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null)) ch[k] = [a[k] ?? null, b[k] ?? null];
  return ch;
}
const short = v => (v == null || v === '' ? '—' : String(v).slice(0, 40));
const summarize = ch => Object.entries(ch).map(([k, [o, n]]) => (k === 'hops' ? 'route changed' : `${k}: ${short(o)} → ${short(n)}`)).join('; ');

/* ---------- auth: every request is tied to a member of exactly one plant branch ---------- */
async function requireUser(req, res, next) {
  try {
    const token = (req.headers.authorization || '').replace('Bearer ', '');
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data.user) throw fail(401, 'Please sign in.');
    const { data: m } = await admin.from('members').select('role, branch_id, branch:branches(name)').eq('user_id', data.user.id).maybeSingle();
    if (!m) throw fail(403, 'This email is not registered for any plant branch. Ask your administrator.');
    req.user = { id: data.user.id, email: data.user.email, role: m.role, branch_id: m.branch_id, branch: m.branch?.name };
    next();
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
}
const requireAdmin = (req, res, next) => requireUser(req, res, () =>
  req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Admin access required.' }));

app.post('/api/login', wrap(async (req, res) => {
  const { data, error } = await newAnon().auth.signInWithPassword({ email: req.body.email, password: req.body.password });
  if (error) throw fail(401, error.message);
  const { data: m } = await admin.from('members').select('branch_id').eq('user_id', data.user.id).maybeSingle();
  if (!m) throw fail(403, 'This email is not registered for any plant branch. Ask your administrator.');
  await audit({ id: data.user.id, email: data.user.email, branch_id: m.branch_id }, 'login', null, 'Signed in');
  res.json({ token: data.session.access_token, refresh: data.session.refresh_token });
}));

app.post('/api/refresh', wrap(async (req, res) => {
  const { data, error } = await newAnon().auth.refreshSession({ refresh_token: req.body.refresh_token });
  if (error || !data.session) throw fail(401, 'Session expired. Please sign in again.');
  res.json({ token: data.session.access_token, refresh: data.session.refresh_token });
}));

app.get('/api/me', requireUser, (req, res) => res.json({ email: req.user.email, role: req.user.role, branch: req.user.branch }));

/* ---------- read (any member, own branch only) ---------- */
const LIST = 'id, io_panel, io_number, signal_code, ter_grp, ter_no, signal_type, description, equipment_terminal, updated_at, updated_by, unit:units!inner(name, branch_id), equipment(tag), hops:signal_hops(seq)';
const strip = (u, rows) => { if (u.role !== 'admin') rows.forEach(r => { delete r.updated_at; delete r.updated_by; }); return rows; };   // who-edited is for admins only

app.get('/api/units', requireUser, wrap(async (req, res) => {
  const { data, error } = await admin.from('units').select('name').eq('branch_id', req.user.branch_id).order('name');
  if (error) throw error;
  res.json(data.map(u => u.name));
}));

app.get('/api/signals', requireUser, wrap(async (req, res) => {
  const rows = await paged(() => {
    let q = admin.from('signals').select(LIST).eq('unit.branch_id', req.user.branch_id).order('io_number').order('id');
    if (req.query.unit) q = q.eq('unit.name', req.query.unit);
    return q;
  });
  res.json(strip(req.user, rows));
}));

// Every signal whose signal_code contains the typed text (several words = all must match)
app.get('/api/search', requireUser, wrap(async (req, res) => {
  const terms = String(req.query.q || '').trim().split(/\s+/).filter(Boolean);
  if (!terms.length) throw fail(400, 'Type a signal code, or part of one.');
  let q = admin.from('signals').select(LIST).eq('unit.branch_id', req.user.branch_id).order('signal_code').order('id').limit(500);
  if (req.query.unit) q = q.eq('unit.name', req.query.unit);
  for (const t of terms) q = q.ilike('signal_code', `%${esc(t)}%`);
  const { data, error } = await q;
  if (error) throw error;
  res.json(strip(req.user, data));
}));

// Everything the drawing needs for one signal, ordered I/O -> JBs -> equipment
app.get('/api/path', requireUser, wrap(async (req, res) => {
  const { equipment, io, unit } = req.query;
  let q = admin.from('equipment').select('id, tag, description, location, unit:units!inner(name, branch_id)')
    .eq('unit.branch_id', req.user.branch_id).ilike('tag', esc(equipment)).limit(2);
  if (unit) q = q.eq('unit.name', unit);
  const { data: found, error: e1 } = await q;
  if (e1) throw e1;
  if (!found.length) throw fail(404, `No equipment with tag "${equipment}"${unit ? ` in ${unit}` : ''}.`);
  if (found.length > 1) throw fail(409, 'That tag exists in more than one unit. Choose the unit first.');
  const { unit: u, ...eq } = found[0];
  const { data: s, error } = await admin.from('signals')
    .select('*, hops:signal_hops(seq, jb_tag, jb:junction_boxes(jb_number, type, location))')
    .eq('equipment_id', eq.id).ilike('io_number', esc(io)).maybeSingle();
  if (error) throw error;
  if (!s) throw fail(404, `${eq.tag} has no signal with I/O number "${io}".`);
  s.hops.sort((a, b) => a.seq - b.seq);
  res.json({ equipment: eq, unit: u.name, signal: strip(req.user, [s])[0] });
}));

/* ---------- admin write (admins of that branch only) ---------- */
async function ensure(table, key, row) {
  const { data, error } = await admin.from(table).upsert(row, { onConflict: key }).select().single();
  if (error) throw error;
  return data;
}

// Runs after every admin save/delete. Awaited (not fire-and-forget) so it also finishes on serverless hosts like Vercel.
async function afterChange(branchId) {
  try {
    if (process.env.AUTO_EXPORT === 'true' && !process.env.VERCEL) await exportExcel(branchId);   // a file on disk only makes sense locally
    if (sheets.enabled()) await sheets.sync(branchId);
  } catch (e) { console.error('Post-save export/sync failed:', e.message); }
}

app.post('/api/admin/signal', requireAdmin, wrap(async (req, res) => {
  const b = req.body, bid = req.user.branch_id;
  const t = k => String(b[k] ?? '').trim();
  if (!t('unit') || !t('equipment_tag') || !t('io_number')) throw fail(400, 'Unit, equipment tag and I/O number are required.');
  const unit = await ensure('units', 'branch_id,name', { branch_id: bid, name: t('unit') });
  const eq = await ensure('equipment', 'unit_id,tag', { unit_id: unit.id, tag: t('equipment_tag'), ...(t('equipment_desc') ? { description: t('equipment_desc') } : {}), ...(t('equipment_location') ? { location: t('equipment_location') } : {}) });
  const row = {
    unit_id: unit.id, equipment_id: eq.id, io_number: t('io_number'), io_panel: t('io_panel') || null,
    equipment_terminal: t('equipment_terminal') || null, signal_type: t('signal_type') || null, description: t('description') || null,
    signal_code: t('signal_code') || null, ter_grp: t('ter_grp') || null, ter_no: t('ter_no') || null,
    updated_at: new Date().toISOString(), updated_by: req.user.email
  };
  let before = null;
  if (b.id) { before = await flatSignal(b.id, bid); if (!before) throw fail(404, 'Signal not found.'); }
  else {
    const { data: ex } = await admin.from('signals').select('id').eq('equipment_id', eq.id).ilike('io_number', esc(row.io_number)).maybeSingle();
    if (ex) before = await flatSignal(ex.id, bid);
  }
  let sig;
  if (b.id) {   // editing: update that row, even if its tag / I/O number / unit changed
    const { data, error } = await admin.from('signals').update(row).eq('id', b.id).select().single();
    if (error) throw error;
    sig = data;
  } else sig = await ensure('signals', 'equipment_id,io_number', row);
  await admin.from('signal_hops').delete().eq('signal_id', sig.id);
  const hops = [];
  for (const [i, h] of (b.hops || []).filter(h => String(h.jb_number || '').trim()).entries()) {
    const jb = await ensure('junction_boxes', 'unit_id,jb_number', { unit_id: unit.id, jb_number: h.jb_number.trim(), type: h.jb_type || 'IJB', ...(h.jb_location ? { location: h.jb_location } : {}) });
    hops.push({ signal_id: sig.id, seq: i + 1, jb_id: jb.id, jb_tag: h.jb_tag || null });
  }
  if (hops.length) { const { error } = await admin.from('signal_hops').insert(hops); if (error) throw error; }
  const after = await flatSignal(sig.id, bid), label = `${after.equipment_tag} / ${after.io_number}`;
  if (!before) await audit(req.user, 'create', label, `New signal (${after.unit})`, after, sig.id);
  else { const ch = diff(before, after); if (Object.keys(ch).length) await audit(req.user, 'update', label, summarize(ch), ch, sig.id); }
  await afterChange(bid);
  res.json({ ok: true, id: sig.id });
}));

app.get('/api/admin/signal/:id', requireAdmin, wrap(async (req, res) => {
  const s = await flatSignal(req.params.id, req.user.branch_id);
  if (!s) throw fail(404, 'Signal not found.');
  res.json(s);
}));

app.delete('/api/admin/signal/:id', requireAdmin, wrap(async (req, res) => {
  const before = await flatSignal(req.params.id, req.user.branch_id);
  if (!before) throw fail(404, 'Signal not found.');
  const { error } = await admin.from('signals').delete().eq('id', req.params.id);
  if (error) throw error;
  await audit(req.user, 'delete', `${before.equipment_tag} / ${before.io_number}`, `Signal deleted (${before.unit})`, before, before.id);
  await afterChange(req.user.branch_id);
  res.json({ ok: true });
}));

app.get('/api/admin/audit', requireAdmin, wrap(async (req, res) => {
  let q = admin.from('audit_log').select('*').eq('branch_id', req.user.branch_id).order('at', { ascending: false }).limit(Math.min(+req.query.limit || 100, 500));
  if (req.query.user) q = q.ilike('user_email', `%${esc(req.query.user)}%`);
  if (req.query.action) q = q.eq('action', req.query.action);
  const { data, error } = await q;
  if (error) throw error;
  res.json(data);
}));

app.get('/api/admin/export/download', requireAdmin, wrap(async (req, res) => {
  const { buffer } = await exportExcel.exportBuffer(req.user.branch_id);   // always fresh, built in memory
  await audit(req.user, 'export', null, 'Downloaded Excel');
  res.set({
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': `attachment; filename="signals-${String(req.user.branch).replace(/[^\w.-]+/g, '_')}.xlsx"`,
    'Content-Length': buffer.length, 'Cache-Control': 'no-store'
  });
  res.send(buffer);
}));

app.post('/api/admin/sheet-sync', requireAdmin, wrap(async (req, res) => {
  if (!sheets.enabled()) throw fail(400, 'Google service account is not configured on the server.');
  const r = await sheets.sync(req.user.branch_id);
  if (r.skipped) throw fail(400, 'No Google Sheet is linked to this branch yet. Ask the system owner to set branches.google_sheet_id.');
  await audit(req.user, 'sheet_sync', null, `Manual sync, ${r.rows} signals`);
  res.json(r);
}));

// Local development
if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log('Signal Tracer running on http://localhost:' + port));
}

// Vercel serverless
module.exports = app;
