require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
exports.admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY, opts);
exports.newAnon = () => createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, opts);   // fresh client per login so users never share state

// Supabase returns at most 1000 rows per request; this walks through all of them.
exports.paged = async build => {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) return out;
  }
};
