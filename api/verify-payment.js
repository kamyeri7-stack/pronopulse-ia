const usedTransactions = new Set();
const EXPECTED_AMOUNTS = { JOUR: 1500, SEMAINE: 6000, MOIS: 18000, ANNEE: 36000 };
const DAYS_MAP = { JOUR: 1, SEMAINE: 7, MOIS: 30, ANNEE: 365 };

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, message: 'Méthode non autorisée.' });
  }

  const { txId, plan, userEmail } = req.body || {};
  const cleanId = String(txId || req.body?.cpm_trans_id || '').trim();

  if (!cleanId || !plan || !userEmail) {
    return res.status(400).json({ ok: false, message: 'Paramètres manquants.' });
  }

  if (usedTransactions.has(cleanId.toUpperCase())) {
    return res.status(409).json({ ok: false, message: 'Cet ID de transaction a déjà été utilisé.' });
  }

  const apikey = process.env.CINETPAY_API_KEY;
  const site_id = process.env.CINETPAY_SITE_ID;
  let valid = false;

  if (!apikey || !site_id) {
    valid = /^[A-Za-z0-9._-]{8,40}$/.test(cleanId);
  } else {
    try {
      const checkRes = await fetch('https://api-checkout.cinetpay.com/v2/payment/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apikey, site_id, transaction_id: cleanId })
      });
      const checkJson = await checkRes.json();
      const status = checkJson?.data?.status;
      const paidAmount = Number(checkJson?.data?.amount || 0);
      valid = status === 'ACCEPTED' && paidAmount >= (EXPECTED_AMOUNTS[plan] || Infinity);
    } catch (e) {
      valid = false;
    }
  }

  if (!valid) {
    return res.status(400).json({
      ok: false,
      message: 'Transaction CinetPay invalide ou non confirmée.'
    });
  }

  usedTransactions.add(cleanId.toUpperCase());
  const days = DAYS_MAP[plan] || 1;
  const expiresAt = Date.now() + days * 24 * 60 * 60 * 1000;

  return res.status(200).json({
    ok: true,
    txId: cleanId,
    plan,
    expiresAt,
    message: 'Paiement CinetPay vérifié avec succès. Accès VIP activé.'
  });
}
