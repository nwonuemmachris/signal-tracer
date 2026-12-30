// npm run sync-sheet [-- "Gboko"]   -> pushes the database to each branch's Google Sheet
const { admin } = require('../lib/db');
const sheets = require('../lib/sheets');
(async () => {
  let q = admin.from('branches').select('id, name'); if (process.argv[2]) q = q.ilike('name', process.argv[2]);
  const { data, error } = await q; if (error) throw error; if (!data.length) throw new Error('No such branch.');
  for (const b of data) { const r = await sheets.sync(b.id); console.log(`${b.name}: ${r.skipped ? 'no Google Sheet linked, skipped' : r.rows + ' signals synced'}`); }
})().catch(e => { console.error(e.message); process.exit(1); });
