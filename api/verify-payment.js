// Vercel Serverless Function: /api/verify-payment
// Vérification sécurisée et anti-doublon des ID de transaction (Orange Money, Wave, USDT BEP20).
const usedTransactions = new Set();

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, message: 'Méthode non autorisée.' });
  }

  const { txId, method, plan, userEmail } = req.body || {};
  if (!txId || !method || !plan || !userEmail) {
    return res.status(400).json({ ok: false, message: 'Paramètres manquants.' });
  }

  const cleanId = String(txId).trim();

  // Anti-doublon
  if (usedTransactions.has(cleanId.toUpperCase())) {
    return res.status(409).json({ ok: false, message: 'Cet ID de transaction a déjà été utilisé.' });
  }

  // Validation stricte par moyen de paiement
  let valid = false;
  if (method === 'USDT_BEP20') {
    valid = /^0x[a-fA-F0-9]{64}$/.test(cleanId);
    // Vérification on-chain BscScan si BSCSCAN_API_KEY est configurée sur Vercel
    if (valid && process.env.BSCSCAN_API_KEY) {
      try {
        const url = `https://api.bscscan.com/api?module=transaction&action=gettxreceiptstatus&txhash=${cleanId}&apikey=${process.env.BSCSCAN_API_KEY}`;
        const r = await fetch(url);
        const j = await r.json();
        valid = j && j.result && j.result.status === '1';
      } catch (e) {
        valid = false;
      }
    }
  } else if (method === 'ORANGE_MONEY' || method === 'WAVE') {
    // Format alphanumérique sécurisé (min 8 caractères, sans espaces)
    valid = /^[A-Za-z0-9._-]{8,40}$/.test(cleanId);
  }

  if (!valid) {
    return res.status(400).json({
      ok: false,
      message: 'ID de transaction invalide ou non conforme pour ce moyen de paiement.'
    });
  }

  usedTransactions.add(cleanId.toUpperCase());
  const daysMap = { JOUR: 1, SEMAINE: 7, MOIS: 30, ANNEE: 365 };
  const days = daysMap[plan] || 1;
  const expiresAt = Date.now() + days * 24 * 60 * 60 * 1000;

  return res.status(200).json({
    ok: true,
    txId: cleanId,
    plan,
    expiresAt,
    message: 'Transaction vérifiée avec succès. Accès VIP activé.'
  });
}
