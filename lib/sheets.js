const path = require('path');
const { google } = require('googleapis');
const { admin } = require('./db');
const { fetchTable } = require('./export');

const TAB = 'Signals';
exports.enabled = () => !!(process.env.GOOGLE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_FILE);

// Each branch has its own spreadsheet (branches.google_sheet_id), so staff of one branch can never see another's data.
async function write(branchId) {
  const { data: br, error } = await admin.from('branches').select('name, google_sheet_id').eq('id', branchId).single();
  if (error) throw error;
  if (!br.google_sheet_id) return { skipped: true, rows: 0 };

  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  const credentials = raw ? JSON.parse(raw) : require(path.resolve(process.env.GOOGLE_SERVICE_ACCOUNT_FILE));
  const auth = new google.auth.GoogleAuth({ credentials, scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
  const api = google.sheets({ version: 'v4', auth });
  const spreadsheetId = br.google_sheet_id;

  const meta = await api.spreadsheets.get({ spreadsheetId });
  if (!meta.data.sheets.some(s => s.properties.title === TAB))
    await api.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: [{ addSheet: { properties: { title: TAB, gridProperties: { frozenRowCount: 1 } } } }] } });

  const { cols, rows } = await fetchTable(branchId);
  await api.spreadsheets.values.clear({ spreadsheetId, range: TAB });
  await api.spreadsheets.values.update({ spreadsheetId, range: `${TAB}!A1`, valueInputOption: 'RAW', requestBody: { values: [cols, ...rows] } });
  return { rows: rows.length };
}

// Syncs of the same branch run one after another, so overlapping saves can't interleave clear/write.
const chains = new Map();
exports.sync = branchId => {
  const next = (chains.get(branchId) || Promise.resolve()).catch(() => {}).then(() => write(branchId));
  chains.set(branchId, next);
  return next;
};
