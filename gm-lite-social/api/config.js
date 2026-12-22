module.exports = (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const url = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !anonKey) {
    return res.status(503).json({ configured: false, message: "Supabase environment variables are not configured." });
  }
  return res.status(200).json({ configured: true, url, anonKey });
};
