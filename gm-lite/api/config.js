export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  // WorkOS Client IDs are public identifiers, not API secrets.
  return res.status(200).json({
    workosClientId: process.env.WORKOS_CLIENT_ID || ''
  });
}
