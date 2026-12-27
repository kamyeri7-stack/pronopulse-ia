// Vercel Serverless Function: /api/activate-code
// Valide un code PP-<PLAN>-<NONCE>-<CHECKSUM> et bloque les doublons via Upstash Redis (si configuré).

const DAYS_MAP = { JOUR: 1, SEMAINE: 7, MOIS: 30, ANNEE: 365 };
const memoryUsedCodes = new Set();

function computeChecksum(plan, nonce, secret) {
  const raw = `${plan}|${nonce}|${secret}`;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).toUpperCase().padStart(6, '0').slice(-5);
}

async function isCodeAlreadyUsed(code) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  const key = `pp_used_code:${code}`;

  if (url && token) {
    const res = await fetch(`${url}/get/${encodeURIComponent(key)}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    const data = await res.json();
    return Boolean(data?.result);
  }
  return memoryUsedCodes.has(code);
}

async function markCodeUsed(code, userEmail, plan) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  const key = `pp_used_code:${code}`;
  const value = JSON.stringify({ userEmail, plan, usedAt: Date.now() });

  if (url && token) {
    await fetch(`${url}/set/${encodeURIComponent(key)}/${encodeURIComponent(value)}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
  } else {
    memoryUsedCodes.add(code);
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, message: 'Méthode non autorisée.' });
  }

  const { code, userEmail } = req.body || {};
  const cleanCode = String(code || '').trim().toUpperCase();
  const cleanEmail = String(userEmail || '').trim().toLowerCase();

  if (!cleanCode || !cleanEmail) {
    return res.status(400).json({ ok: false, message: 'Code ou e-mail manquant.' });
  }

  const match = /^PP-(JOUR|SEMAINE|MOIS|ANNEE)-([A-Z0-9]{6})-([A-Z0-9]{5})$/.exec(cleanCode);
  if (!match) {
    return res.status(400).json({ ok: false, message: "Format de code d'activation invalide." });
  }

  const [, plan, nonce, sum] = match;
  const secret = process.env.ACTIVATION_SECRET || 'PP-PULSE-2026-ADMIN';

  if (computeChecksum(plan, nonce, secret) !== sum) {
    return res.status(401).json({ ok: false, message: "Code d'activation non authentique." });
  }

  try {
    if (await isCodeAlreadyUsed(cleanCode)) {
      return res.status(409).json({
        ok: false,
        message: 'Ce code a déjà été utilisé sur un compte.'
      });
    }

    await markCodeUsed(cleanCode, cleanEmail, plan);

    const days = DAYS_MAP[plan] || 1;
    const vipUntil = Date.now() + days * 24 * 60 * 60 * 1000;

    return res.status(200).json({
      ok: true,
      plan,
      days,
      vipUntil,
      message: `Accès VIP activé pour la formule ${plan} (${days} j).`
    });
  } catch (e) {
    return res.status(500).json({
      ok: false,
      message: 'Erreur serveur lors de la vérification du code.'
    });
  }
}
