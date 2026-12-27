const PLAN_AMOUNTS = { JOUR: 1500, SEMAINE: 6000, MOIS: 18000, ANNEE: 36000 };

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ ok: false });

  const { plan, userEmail } = req.body || {};
  const amount = PLAN_AMOUNTS[plan];
  const apikey = process.env.CINETPAY_API_KEY;
  const site_id = process.env.CINETPAY_SITE_ID;

  if (!amount || !userEmail || !apikey || !site_id) {
    return res.status(400).json({ ok: false, message: 'Paramètres ou clés CinetPay manquants.' });
  }

  const origin = req.headers.origin || `https://${req.headers.host}`;
  const transaction_id = `PP-${plan}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

  const response = await fetch('https://api-checkout.cinetpay.com/v2/payment', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      apikey,
      site_id,
      transaction_id,
      amount,
      currency: 'XOF',
      description: `Abonnement VIP PronoPulse-IA (${plan})`,
      return_url: `${origin}/?payment=return&tx=${transaction_id}`,
      notify_url: `${origin}/api/verify-payment`,
      channels: 'ALL',
      metadata: JSON.stringify({ plan, userEmail })
    })
  });

  const json = await response.json();
  const payment_url = json?.data?.payment_url;
  if (!payment_url) {
    return res.status(502).json({ ok: false, message: json?.message || 'Réponse CinetPay invalide.' });
  }

  return res.status(200).json({ ok: true, transaction_id, payment_url });
}
