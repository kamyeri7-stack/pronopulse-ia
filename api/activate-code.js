// Vercel Serverless Function: /api/activate-code
// Valide un code PP-<PLAN>-<NONCE>-<CHECKSUM> et bloque les réutilisations via Upstash Redis (si configuré)

const DAYS_MAP = { JOUR: 1, SEMAINE: 7, MOIS: 30, ANNEE: 365 };
const memoryUsedCodes = new Set();

function computeChecksum(plan, nonce, secret) {
  const raw = `${plan}|${nonce}|${secret}`;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).toUpperCase().padStart(6, '0').slice(0, 6);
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
    return;
  }
  memoryUsedCodes.add(code);
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, message: 'Méthode non autorisée.' });
  }

  const { code, userEmail } = req.body || {};
  if (!code || !userEmail) {
    return res.status(400).json({ ok: false, message: 'Code et e-mail manquants.' });
  }

  const normalized = String(code).trim().toUpperCase();
  const match = /^PP-(JOUR|SEMAINE|MOIS|ANNEE)-([A-Z0-9]{4,12})-([A-Z0-9]{6})$/.exec(normalized);
  if (!match) {
    return res.status(400).json({ ok: false, message: "Format de code d'activation invalide." });
  }

  const [, plan, nonce, checksum] = match;
  const secret = process.env.ACTIVATION_SECRET || 'PP-PULSE-2026-ADMIN';
  const expected = computeChecksum(plan, nonce, secret);
  if (checksum !== expected) {
    return res.status(401).json({ ok: false, message: "Code d'activation non authentique." });
  }

  try {
    if (await isCodeAlreadyUsed(normalized)) {
      return res.status(409).json({ ok: false, message: 'Ce code a déjà été utilisé sur un compte.' });
    }
    await markCodeUsed(normalized, userEmail, plan);
    const days = DAYS_MAP[plan] || 1;
    const expiresAt = Date.now() + days * 24 * 60 * 60 * 1000;
    return res.status(200).json({
      ok: true,
      plan,
      days,
      expiresAt,
      message: `Abonnement ${plan} activé avec succès.`
    });
  } catch (err) {
    return res.status(500).json({ ok: false, message: "Erreur serveur lors de l'activation." });
  }
}
