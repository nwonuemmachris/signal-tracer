// npm run export [-- "Gboko"]   -> exports/signals-<branch>.xlsx (all branches if no name given)
const { admin } = require('../lib/db');
const exportExcel = require('../lib/export');
(async () => {
  let q = admin.from('branches').select('id, name'); if (process.argv[2]) q = q.ilike('name', process.argv[2]);
  const { data, error } = await q; if (error) throw error; if (!data.length) throw new Error('No such branch.');
  for (const b of data) { const r = await exportExcel(b.id, `exports/signals-${b.name}.xlsx`); console.log(`${b.name}: ${r.rows} signals -> ${r.file}`); }
})().catch(e => { console.error(e.message); process.exit(1); });
