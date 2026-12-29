// PronoPulse-IA — Application PWA
// - Aucune limitation du nombre de matchs par jour (tous les matchs disponibles sont affichés)
// - Analyse réelle basée sur /api/matches (classement, forme 5 derniers matchs, H2H, blessures, contexte)
// - Moteur multi-marchés basé sur le score de confiance (V1, V2, VN, NV, MT, +1.5, +2.5, BTTS, -3.5)
// - 3 Combinés VIP sans doublon de match avec alternance des options
// - Abonnement VIP via code d'activation + passerelle WhatsApp Admin + panel admin

const PLANS = [
  { id: 'JOUR', label: 'JOUR', price: '2 000 FCFA', usd: '3 USD', days: 1 },
  { id: 'SEMAINE', label: 'SEMAINE', price: '6 000 FCFA', usd: '10 USD', days: 7 },
  { id: 'MOIS', label: 'MOIS', price: '18 000 FCFA', usd: '30 USD', days: 30 },
  { id: 'ANNEE', label: 'ANNÉE', price: '36 000 FCFA', usd: '60 USD', days: 365 }
];

const ADMIN_EMAIL = 'olloblaise@gmail.com';
const ADMIN_PASS = 'PP-Admin@2026';
const ACTIVATION_SECRET = 'PP-PULSE-2026-ADMIN';
const ADMIN_WHATSAPP = '2250708542826'; // +2250708542826

const STORAGE_USERS = 'pp_users_v2';
const STORAGE_SESSION = 'pp_session_v2';

let state = {
  freePick: null,
  combos: [],
  picks: [],
  source: 'demo'
};

const SAMPLE_TEAMS = [
  ['Arsenal', 'Chelsea'], ['Real Madrid', 'Séville'], ['Inter Milan', 'Lazio'],
  ['PSG', 'Monaco'], ['Bayern Munich', 'Leipzig'], ['Liverpool', 'Tottenham'],
  ['Barcelone', 'Betis'], ['AC Milan', 'Roma'], ['Man City', 'Newcastle'],
  ['Dortmund', 'Leverkusen'], ['Napoli', 'Atalanta'], ['Marseille', 'Lyon']
];

function todayStr() {
  return new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

function getUsers() {
  try { return JSON.parse(localStorage.getItem(STORAGE_USERS) || '[]'); } catch { return []; }
}
function saveUsers(list) {
  localStorage.setItem(STORAGE_USERS, JSON.stringify(list));
}
function getSession() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_SESSION) || sessionStorage.getItem(STORAGE_SESSION) || 'null');
  } catch { return null; }
}
function setSession(user, remember = true) {
  const payload = JSON.stringify(user);
  localStorage.removeItem(STORAGE_SESSION);
  sessionStorage.removeItem(STORAGE_SESSION);
  if (remember) localStorage.setItem(STORAGE_SESSION, payload);
  else sessionStorage.setItem(STORAGE_SESSION, payload);
}
function clearSession() {
  localStorage.removeItem(STORAGE_SESSION);
  sessionStorage.removeItem(STORAGE_SESSION);
}

function isVip(user) {
  if (!user) return false;
  if (user.email === ADMIN_EMAIL) return true;
  return Boolean(user.vipUntil && user.vipUntil > Date.now());
}

function normalizeForm(formStr = '') {
  return String(formStr)
    .toUpperCase()
    .replace(/V/g, 'W')
    .replace(/N/g, 'D')
    .replace(/[^WDL]/g, '')
    .slice(-5);
}

function formPoints(formStr = '') {
  const s = normalizeForm(formStr);
  if (!s) return 7.5;
  return [...s].reduce((sum, ch) => sum + (ch === 'W' ? 3 : ch === 'D' ? 1 : 0), 0);
}

function weightedFormPoints(formStr = '', contextMult = 1.0) {
  const s = normalizeForm(formStr);
  if (!s) return 1.5 * contextMult;
  const weights = [0.6, 0.75, 0.9, 1.05, 1.2];
  let num = 0;
  let den = 0;
  [...s].forEach((ch, idx) => {
    const w = weights[idx] ?? 1.0;
    const pts = ch === 'W' ? 3 : ch === 'D' ? 1 : 0;
    num += pts * w;
    den += w;
  });
  return (num / den) * contextMult;
}

function estimateOddFromProb(prob, minOdd = 1.25, maxOdd = 3.6) {
  const p = Math.max(0.22, Math.min(0.82, prob));
  return Number(Math.max(minOdd, Math.min(maxOdd, 1 / (p * 0.93))).toFixed(2));
}

function evaluateBestMarket({
  home,
  away,
  hRank = 8,
  aRank = 10,
  hForm = '',
  aForm = '',
  hHomeForm = '',
  aAwayForm = '',
  h2hHomeWins = 2,
  h2hAwayWins = 1,
  h2hTotal = 5,
  hInj = 0,
  aInj = 0,
  isIntl = false,
  preferAwayContext = false
}) {
  const cleanH = normalizeForm(hForm);
  const cleanA = normalizeForm(aForm);
  const hasRealForm = cleanH.length >= 3 && cleanA.length >= 3;

  const hPts = cleanH ? formPoints(cleanH) : 7.5;
  const aPts = cleanA ? formPoints(cleanA) : 7.5;

  const hGlobalRate = weightedFormPoints(cleanH, 1.0);
  const aGlobalRate = weightedFormPoints(cleanA, 1.0);
  const hCtxRate = hHomeForm ? weightedFormPoints(hHomeForm, 1.08) : hGlobalRate * 1.03;
  const aCtxRate = aAwayForm ? weightedFormPoints(aAwayForm, 1.08) : aGlobalRate * 0.99;

  const hPower = hCtxRate * 0.65 + hGlobalRate * 0.35 - Math.min(hInj, 5) * 0.22;
  const aPower = aCtxRate * 0.65 + aGlobalRate * 0.35 - Math.min(aInj, 5) * 0.22;

  const rankDiff = (aRank - hRank) / 8;
  const powerDiff = hPower - aPower;
  const h2hRatioHome = h2hTotal > 0 ? h2hHomeWins / h2hTotal : 0.4;
  const h2hRatioAway = h2hTotal > 0 ? h2hAwayWins / h2hTotal : 0.35;
  const injBalance = (aInj - hInj) * 2.5;

  const homeAdvantage = preferAwayContext ? 0.04 : 0.14;
  const edge = powerDiff * 0.55 + rankDiff * 0.35 + (h2hRatioHome - h2hRatioAway) * 0.55 + homeAdvantage;

  const eH = Math.exp(Math.max(-1.6, Math.min(1.6, edge)));
  const eA = Math.exp(Math.max(-1.6, Math.min(1.6, -edge)));
  const eD = Math.exp(0.25 - Math.abs(edge) * 0.8);
  const eSum = eH + eD + eA;

  const pHome = eH / eSum;
  const pDraw = eD / eSum;
  const pAway = eA / eSum;

  const homeCanWin = hPower >= aPower - 0.15 && hGlobalRate >= 1.05 && (aPower - hPower) < 0.85;
  const awayCanWin = aPower >= hPower - 0.15 && aGlobalRate >= 1.05;

  const candidates = [
    {
      market: `Victoire de l'équipe 1 (V1 — ${home})`,
      family: 'result_1',
      odd: estimateOddFromProb(pHome, 1.35, 3.4),
      score: homeCanWin ? 60 + rankDiff * 8 + powerDiff * 13 + h2hRatioHome * 8 + injBalance + (preferAwayContext ? -6 : 0) : 35
    },
    {
      market: `Victoire de l'équipe 2 (V2 — ${away})`,
      family: 'result_2',
      odd: estimateOddFromProb(pAway, 1.35, 3.4),
      score: awayCanWin ? 60 - rankDiff * 8 - powerDiff * 13 + h2hRatioAway * 10 - injBalance + (preferAwayContext ? 5 : 0) : 35
    },
    {
      market: `Double chance 1X (VN — ${home} ou Nul)`,
      family: 'dc_1x',
      odd: estimateOddFromProb(pHome + pDraw, 1.25, 2.05),
      score: 67 + rankDiff * 6 + powerDiff * 9 + h2hRatioHome * 6
    },
    {
      market: `Double chance X2 (NV — Nul ou ${away})`,
      family: 'dc_x2',
      odd: estimateOddFromProb(pAway + pDraw, 1.25, 2.05),
      score: 67 - rankDiff * 6 - powerDiff * 9 + h2hRatioAway * 7 + (preferAwayContext ? 4 : 0)
    },
    {
      market: `But de l'équipe 1 à la mi-temps (${home} MT)`,
      family: 'ht_1',
      odd: estimateOddFromProb(0.45 + (hCtxRate / 3) * 0.25, 1.45, 2.6),
      score: 60 + (hCtxRate / 3) * 14 + (hInj === 0 ? 3 : -3) + (isIntl ? 2 : 0)
    },
    {
      market: `But de l'équipe 2 à la mi-temps (${away} MT)`,
      family: 'ht_2',
      odd: estimateOddFromProb(0.42 + (aCtxRate / 3) * 0.25, 1.45, 2.7),
      score: 59 + (aCtxRate / 3) * 14 + (aInj === 0 ? 3 : -3) + (isIntl ? 2 : 0)
    },
    {
      market: 'Total +1.5 buts dans le match',
      family: 'goals_o15',
      odd: 1.32,
      score: 71 + ((hPts + aPts) / 30) * 9 + (isIntl ? 2 : 0)
    },
    {
      market: 'Total +2.5 buts dans le match',
      family: 'goals_o25',
      odd: 1.78,
      score: 63 + ((hPts + aPts) / 30) * 12 + (isIntl ? 2 : 0)
    },
    {
      market: 'Les deux équipes marquent (BTTS Oui)',
      family: 'btts',
      odd: 1.74,
      score: 64 + Math.min(hPts, aPts) * 0.8
    },
    {
      market: 'Les deux équipes ne marquent pas (BTTS Non)',
      family: 'btts_no',
      odd: 1.95,
      score: hasRealForm ? 54 + (24 - Math.min(24, hPts + aPts)) * 0.35 : 44
    },
    {
      market: 'Moins de 3.5 buts dans le match',
      family: 'goals_u35',
      odd: 1.36,
      score: 68 + (30 - (hPts + aPts)) * 0.3
    }
  ];

  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];

  const maxConf = hasRealForm ? 89 : 74;
  const confidence = Math.max(66, Math.min(maxConf, Math.round(best.score)));
  const odd = best.family === 'btts_no'
    ? Number((1.85 + (hasRealForm ? 0 : 0.25)).toFixed(2))
    : Number(best.odd.toFixed(2));

  return {
    prediction: best.market,
    family: best.family,
    odd,
    confidence,
    alternatives: candidates.slice(1, 3)
  };
}

function buildFallbackData() {
  const picks = SAMPLE_TEAMS.map(([home, away], i) => {
    const hRank = (i % 6) + 1;
    const aRank = ((i * 2 + 3) % 14) + 5;
    const forms = ['WWWDW', 'WDWLW', 'WLWWW', 'DDWLW', 'WWDLW'];
    const hForm = forms[i % forms.length];
    const aForm = forms[(i + 2) % forms.length];
    const hInj = i % 2;
    const aInj = i % 3;
    const isIntl = i % 4 === 0;

    const evalRes = evaluateBestMarket({
      home,
      away,
      hRank,
      aRank,
      hForm,
      aForm,
      h2hHomeWins: 2 + (i % 2),
      h2hAwayWins: 1 + (i % 2),
      h2hTotal: 5,
      hInj,
      aInj,
      isIntl
    });

    return {
      id: `demo-${i}`,
      country: 'Europe',
      league: i % 2 === 0 ? 'Premier League' : 'La Liga',
      time: `${String(14 + (i % 7)).padStart(2, '0')}:00`,
      home,
      away,
      prediction: evalRes.prediction,
      family: evalRes.family,
      odd: evalRes.odd,
      confidence: evalRes.confidence,
      analysis: `Classement: ${home} #${hRank} vs ${away} #${aRank} • Forme (5 derniers): ${hForm} vs ${aForm} • H2H (5 matchs) • Blessures: ${hInj} / ${aInj} • Mode démonstration (configurez FOOTBALL_API_KEY sur Vercel pour les données en direct).`,
      factors: {
        standings: { homeRank: hRank, awayRank: aRank },
        form: { home: hForm, away: aForm },
        h2h: { total: 5, homeWins: 2 + (i % 2), draws: 1, awayWins: 1 + (i % 2) },
        injuries: { home: Array(hInj).fill('Absent'), away: Array(aInj).fill('Absent') },
        international: isIntl
      }
    };
  });

  state.picks = picks;
  state.combos = buildUniqueCombos(picks);
  state.freePick = state.picks.find((p) => p.odd >= 1.25 && p.odd <= 2.0) || state.picks[0] || null;
  state.source = 'demo';
}

function reevaluateLegForCombo(leg, usedFamilies, comboIndex) {
  const fac = leg.factors || {};
  const awayStronger =
    (fac.standings?.awayRank && fac.standings?.homeRank && fac.standings.awayRank + 2 < fac.standings.homeRank) ||
    normalizeForm(fac.form?.away).split('').filter((c) => c === 'W').length >
      normalizeForm(fac.form?.home).split('').filter((c) => c === 'W').length + 1;

  const evalRes = evaluateBestMarket({
    home: leg.home,
    away: leg.away,
    hRank: fac.standings?.homeRank ?? 8,
    aRank: fac.standings?.awayRank ?? 10,
    hForm: fac.form?.home ?? '',
    aForm: fac.form?.away ?? '',
    hHomeForm: fac.homeForm ?? '',
    aAwayForm: fac.awayForm ?? '',
    h2hHomeWins: fac.h2h?.homeWins ?? 2,
    h2hAwayWins: fac.h2h?.awayWins ?? 1,
    h2hTotal: fac.h2h?.total ?? 0,
    hInj: fac.injuries?.home?.length ?? 0,
    aInj: fac.injuries?.away?.length ?? 0,
    isIntl: Boolean(fac.international),
    preferAwayContext: Boolean(awayStronger || comboIndex === 1)
  });

  const chosen =
    !usedFamilies.has(evalRes.family) && !(evalRes.family === 'result_1' && awayStronger)
      ? evalRes
      : (evalRes.alternatives.find((alt) => !usedFamilies.has(alt.family) && !(alt.family === 'result_1' && awayStronger)) ||
          evalRes);

  return {
    ...leg,
    prediction: chosen.market || chosen.prediction,
    family: chosen.family,
    odd: Number(chosen.odd || leg.odd),
    confidence: Math.max(66, Math.min(89, Math.round(chosen.score || leg.confidence || 72)))
  };
}

// Construit 3 Combinés VIP garantissant AUCUN doublon de match et alternant les familles de marchés
function buildUniqueCombos(picks) {
  if (!picks.length) return [];
  const sorted = [...picks].sort((a, b) => b.confidence - a.confidence);
  const usedMatchIds = new Set();
  const combos = [];
  const correctedMap = new Map();

  for (let c = 0; c < 3; c++) {
    const legs = [];
    const usedFamilies = new Set();

    for (const p of sorted) {
      if (legs.length >= 3) break;
      if (usedMatchIds.has(p.id)) continue;
      const leg = reevaluateLegForCombo(p, usedFamilies, c);
      if (usedFamilies.has(leg.family)) continue;
      legs.push(leg);
      usedMatchIds.add(p.id);
      usedFamilies.add(leg.family);
      correctedMap.set(p.id, leg);
    }

    for (const p of sorted) {
      if (legs.length >= 3) break;
      if (usedMatchIds.has(p.id)) continue;
      const leg = reevaluateLegForCombo(p, usedFamilies, c);
      legs.push(leg);
      usedMatchIds.add(p.id);
      usedFamilies.add(leg.family);
      correctedMap.set(p.id, leg);
    }

    if (legs.length > 0) {
      const totalOdd = legs.reduce((acc, item) => acc * Number(item.odd || 1.3), 1);
      const avgConf = Math.round(legs.reduce((acc, item) => acc + Number(item.confidence || 70), 0) / legs.length);
      combos.push({
        id: c + 1,
        title: `Combiné VIP #${c + 1}`,
        totalOdd: totalOdd.toFixed(2),
        confidence: avgConf,
        legs
      });
    }
  }

  if (correctedMap.size > 0) {
    state.picks = picks.map((p) => correctedMap.get(p.id) || p);
  }

  return combos;
}

async function syncFromServer() {
  const btn = document.getElementById('btn-sync');
  if (btn) btn.textContent = 'Analyse...';
  try {
    const today = new Date().toISOString().split('T')[0];
    const res = await fetch(`/api/matches?date=${today}`);
    const data = await res.json();

    if (Array.isArray(data.fixtures) && data.fixtures.length > 0) {
      const mapped = data.fixtures.map((f, idx) => {
        const home = f.teams?.home?.name || 'Équipe A';
        const away = f.teams?.away?.name || 'Équipe B';
        const league = f.league?.name || 'Championnat';
        const country = f.league?.country || 'Monde';
        const dt = f.fixture?.date ? new Date(f.fixture.date) : null;
        const time = dt
          ? dt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
          : '--:--';
        const ins = f.insight || {};
        const fac = ins.factors || null;

        const evalRes = evaluateBestMarket({
          home,
          away,
          hRank: fac?.standings?.homeRank ?? 8,
          aRank: fac?.standings?.awayRank ?? 10,
          hForm: fac?.form?.home ?? '',
          aForm: fac?.form?.away ?? '',
          hHomeForm: fac?.homeForm ?? '',
          aAwayForm: fac?.awayForm ?? '',
          h2hHomeWins: fac?.h2h?.homeWins ?? 2,
          h2hAwayWins: fac?.h2h?.awayWins ?? 1,
          h2hTotal: fac?.h2h?.total ?? 0,
          hInj: fac?.injuries?.home?.length ?? 0,
          aInj: fac?.injuries?.away?.length ?? 0,
          isIntl: Boolean(fac?.international)
        });

        return {
          id: String(f.fixture?.id || `live-${idx}`),
          country,
          league,
          time,
          home,
          away,
          prediction: evalRes.prediction,
          family: evalRes.family,
          odd: Number(evalRes.odd),
          confidence: Number(evalRes.confidence),
          analysis: ins.analysis || 'Analyse statistique synchronisée.',
          factors: fac
        };
      });

      const seen = new Set();
      const deduped = mapped.filter((item) => {
        const key = `${item.home.toLowerCase()}|${item.away.toLowerCase()}|${item.time}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });

      state.picks = deduped;
      state.combos = buildUniqueCombos(deduped);
      state.freePick = state.picks.find((p) => p.odd >= 1.25 && p.odd <= 2.0) || state.picks[0] || null;
      state.source = 'api-sports';
    } else {
      buildFallbackData();
    }
  } catch (e) {
    buildFallbackData();
  } finally {
    if (btn) btn.textContent = 'Actualiser';
    renderAll();
  }
}

function renderFactorChips(factors) {
  if (!factors) return '';
  const chips = [];
  if (factors.standings) chips.push(`<span class="factor-chip">Classement #${factors.standings.homeRank} vs #${factors.standings.awayRank}</span>`);
  if (factors.form) chips.push(`<span class="factor-chip">Forme: ${factors.form.home} / ${factors.form.away}</span>`);
  if (factors.h2h) chips.push(`<span class="factor-chip">H2H: ${factors.h2h.total} matchs</span>`);
  if (factors.injuries) chips.push(`<span class="factor-chip">Blessures: ${factors.injuries.home.length}/${factors.injuries.away.length}</span>`);
  if (factors.international) chips.push(`<span class="factor-chip">Actu internationale</span>`);
  return chips.length ? `<div class="factor-row">${chips.join('')}</div>` : '';
}

function renderMatchCard(p, extraClass = '') {
  return `
    <article class="card ${extraClass}">
      <div class="card-head">
        <div>
          <div class="match-title">${p.home} vs ${p.away}</div>
          <div class="match-meta">${p.country} — ${p.league} • ${p.time}</div>
        </div>
        <span class="badge badge-blue">Confiance ${p.confidence}%</span>
      </div>
      <div class="pred-box">
        <span>${p.prediction}</span>
        <span class="odd-pill">Cote ${Number(p.odd).toFixed(2)}</span>
      </div>
      ${renderFactorChips(p.factors)}
      <p class="analysis-text">${p.analysis}</p>
    </article>
  `;
}

function openWhatsAppActivation(selectedPlan = '') {
  const user = getSession();
  const emailPart = user?.email ? ` (Compte : ${user.email})` : '';
  const planPart = selectedPlan ? ` — Formule : ${selectedPlan}` : '';
  const text = encodeURIComponent(
    `Bonjour Admin PronoPulse-IA (+${ADMIN_WHATSAPP}), je souhaite obtenir mon code d'activation VIP${planPart}${emailPart}.`
  );
  window.open(`https://wa.me/${ADMIN_WHATSAPP}?text=${text}`, '_blank', 'noopener,noreferrer');
}

function renderAll() {
  const user = getSession();
  const vip = isVip(user);

  document.getElementById('today-label').textContent = todayStr();
  document.getElementById('stat-count').textContent = String(state.picks.length);

  const authBtn = document.getElementById('btn-open-auth');
  const banner = document.getElementById('user-banner');
  if (user) {
    authBtn.textContent = 'Déconnexion';
    banner.classList.remove('hidden');
    const roleLabel = user.email === ADMIN_EMAIL
      ? 'Administrateur (Accès VIP illimité)'
      : vip
        ? `VIP actif jusqu'au ${new Date(user.vipUntil).toLocaleDateString('fr-FR')}`
        : 'Compte Gratuit';
    banner.innerHTML = `<span>Connecté : <strong>${user.name || user.email}</strong> — ${roleLabel}</span><span class="badge ${vip ? 'badge-green' : 'badge-orange'}">${vip ? 'VIP' : 'GRATUIT'}</span>`;
  } else {
    authBtn.textContent = 'Connexion';
    banner.classList.add('hidden');
  }

  // Tab Free
  const freeEl = document.getElementById('tab-free');
  if (!user) {
    freeEl.innerHTML = `
      <div class="lock-box">
        <h3>Pronostic gratuit réservé aux membres inscrits</h3>
        <p>Créez un compte gratuitement ou connectez-vous pour accéder au pronostic analysé du jour.</p>
        <button class="btn btn-orange" type="button" onclick="openAuthModal('register')">S'inscrire gratuitement</button>
      </div>
    `;
  } else if (state.freePick) {
    freeEl.innerHTML = renderMatchCard(state.freePick, 'card-free');
  } else {
    freeEl.innerHTML = `<div class="card">Aucun match disponible pour le moment.</div>`;
  }

  // Tab 3 Combinés VIP
  const combosEl = document.getElementById('tab-combos');
  if (!vip) {
    combosEl.innerHTML = `
      <div class="lock-box">
        <h3>3 Combinés VIP (sans doublon)</h3>
        <p>Activez un abonnement VIP pour débloquer les 3 combinés construits sans doublon de match avec alternance des options.</p>
        <button class="btn btn-orange" type="button" onclick="selectTab('vip')">Voir les offres VIP</button>
      </div>
    `;
  } else {
    combosEl.innerHTML = state.combos.map((c) => `
      <article class="card">
        <div class="card-head">
          <div class="match-title">${c.title}</div>
          <span class="odd-pill">Cote totale ${c.totalOdd}</span>
        </div>
        <div class="match-meta">Confiance moyenne : ${c.confidence}% • Options alternées • Sans doublon</div>
        ${c.legs.map((l) => `
          <div class="combo-leg">
            <strong>${l.home} vs ${l.away}</strong> <span class="match-meta">(${l.league} • ${l.time})</span>
            <div class="pred-box">
              <span>${l.prediction}</span>
              <span class="badge badge-orange">Cote ${Number(l.odd).toFixed(2)}</span>
            </div>
          </div>
        `).join('')}
      </article>
    `).join('') || `<div class="card">Aucun combiné disponible aujourd'hui.</div>`;
  }

  // Tab Sélections du Jour (TOUS les matchs disponibles, sans limitation)
  const picksEl = document.getElementById('tab-picks');
  if (!vip) {
    picksEl.innerHTML = `
      <div class="lock-box">
        <h3>Sélections du Jour (${state.picks.length} matchs analysés)</h3>
        <p>Activez un abonnement VIP pour accéder à l'intégralité des pronostics analysés du jour.</p>
        <button class="btn btn-orange" type="button" onclick="selectTab('vip')">Activer VIP</button>
      </div>
    `;
  } else {
    picksEl.innerHTML = `<div class="grid">${state.picks.map((p) => renderMatchCard(p)).join('')}</div>`;
  }

  // Tab Abonnement VIP
  const vipEl = document.getElementById('tab-vip');
  vipEl.innerHTML = `
    <div class="plan-grid">
      ${PLANS.map((pl) => `
        <div class="plan-card ${user && user.plan === pl.id && vip ? 'active' : ''}">
          <div class="badge badge-blue">${pl.label}</div>
          <div class="plan-price">${pl.price}</div>
          <div class="plan-sub">${pl.usd} • ${pl.days} jour(s)</div>
        </div>
      `).join('')}
    </div>

    <div class="card">
      <div class="match-title" style="margin-bottom:8px;">Activer mon code VIP</div>
      <div class="field">
        <label for="vip-code-input">Code d'activation (format PP-PLAN-NONCE-CHECKSUM)</label>
        <input id="vip-code-input" type="text" placeholder="Ex: PP-MOIS-AB12CD-9X8Y7Z" />
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:8px;">
        <button class="btn btn-orange" type="button" onclick="activateVipCode()">Activer mon abonnement</button>
        <button class="btn btn-primary" type="button" onclick="openWhatsAppActivation(document.getElementById('admin-plan')?.value || '')">
          Demander mon code sur WhatsApp (+2250708542826)
        </button>
      </div>
      <div id="vip-msg" class="msg"></div>
    </div>

    ${user && user.email === ADMIN_EMAIL ? `
      <div class="card">
        <div class="match-title" style="margin-bottom:8px;">Générateur Admin de codes d'activation</div>
        <div class="field">
          <label for="admin-plan">Formule</label>
          <select id="admin-plan">
            <option value="JOUR">JOUR (1 jour)</option>
            <option value="SEMAINE">SEMAINE (7 jours)</option>
            <option value="MOIS">MOIS (30 jours)</option>
            <option value="ANNEE">ANNÉE (365 jours)</option>
          </select>
        </div>
        <button class="btn btn-primary" type="button" onclick="generateAdminCode()">Générer un code</button>
        <div id="admin-generated-code" class="msg" style="margin-top:8px;"></div>
      </div>
    ` : ''}
  `;
}

function selectTab(tabName) {
  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((p) => {
    p.classList.toggle('hidden', p.id !== `tab-${tabName}`);
  });
}

function computeChecksum(plan, nonce, secret) {
  const raw = `${plan}|${nonce}|${secret}`;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).toUpperCase().padStart(6, '0').slice(0, 6);
}

function generateAdminCode() {
  const plan = document.getElementById('admin-plan').value;
  const nonce = Math.random().toString(36).substring(2, 8).toUpperCase();
  const checksum = computeChecksum(plan, nonce, ACTIVATION_SECRET);
  const code = `PP-${plan}-${nonce}-${checksum}`;
  document.getElementById('admin-generated-code').innerHTML =
    `<div class="alert-ok">Code généré : <strong>${code}</strong></div>`;
}

async function activateVipCode() {
  const user = getSession();
  const msgEl = document.getElementById('vip-msg');
  if (!user) {
    openAuthModal('login');
    return;
  }
  const code = (document.getElementById('vip-code-input').value || '').trim().toUpperCase();
  if (!code) {
    msgEl.innerHTML = `<div class="alert-err">Veuillez saisir un code d'activation.</div>`;
    return;
  }
  try {
    const res = await fetch('/api/activate-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, userEmail: user.email })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      msgEl.innerHTML = `<div class="alert-err">${data.message || 'Code invalide.'}</div>`;
      return;
    }
    user.vipUntil = data.expiresAt;
    user.plan = data.plan;
    setSession(user, true);
    const users = getUsers();
    const idx = users.findIndex((u) => u.email === user.email);
    if (idx !== -1) {
      users[idx] = { ...users[idx], vipUntil: data.expiresAt, plan: data.plan };
      saveUsers(users);
    }
    msgEl.innerHTML = `<div class="alert-ok">${data.message}</div>`;
    renderAll();
  } catch (err) {
    msgEl.innerHTML = `<div class="alert-err">Erreur réseau lors de la vérification du code.</div>`;
  }
}

function openAuthModal(mode = 'login') {
  document.getElementById('auth-modal').classList.remove('hidden');
  switchAuthMode(mode);
}
function closeAuthModal() {
  document.getElementById('auth-modal').classList.add('hidden');
}
function switchAuthMode(mode) {
  document.getElementById('login-form').classList.toggle('hidden', mode !== 'login');
  document.getElementById('register-form').classList.toggle('hidden', mode !== 'register');
  document.getElementById('forget-form').classList.toggle('hidden', mode !== 'forget');
  document.getElementById('auth-title').textContent =
    mode === 'login' ? 'Connexion' : mode === 'register' ? 'Inscription' : 'Mot de passe oublié';
}

document.addEventListener('DOMContentLoaded', () => {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => selectTab(btn.dataset.tab));
  });

  document.getElementById('btn-sync').addEventListener('click', syncFromServer);

  document.getElementById('btn-open-auth').addEventListener('click', () => {
    if (getSession()) {
      clearSession();
      renderAll();
    } else {
      openAuthModal('login');
    }
  });

  document.getElementById('auth-close').addEventListener('click', closeAuthModal);
  document.getElementById('go-register').addEventListener('click', () => switchAuthMode('register'));
  document.getElementById('go-forgot').addEventListener('click', () => switchAuthMode('forget'));
  document.getElementById('go-login-from-reg').addEventListener('click', () => switchAuthMode('login'));
  document.getElementById('go-login-from-fg').addEventListener('click', () => switchAuthMode('login'));

  document.querySelectorAll('.pw-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.target);
      const isPw = input.type === 'password';
      input.type = isPw ? 'text' : 'password';
      btn.textContent = isPw ? 'Cacher' : 'Voir';
    });
  });

  document.getElementById('login-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const id = document.getElementById('login-id').value.trim().toLowerCase();
    const pw = document.getElementById('login-pw').value;
    const remember = document.getElementById('remember-me').checked;
    const msg = document.getElementById('login-msg');

    if (id === ADMIN_EMAIL && pw === ADMIN_PASS) {
      setSession({ name: 'Administrateur', email: ADMIN_EMAIL, vipUntil: Date.now() + 3650 * 86400000 }, remember);
      closeAuthModal();
      renderAll();
      return;
    }

    const user = getUsers().find((u) => u.email.toLowerCase() === id || (u.phone && u.phone === id));
    if (!user || user.password !== pw) {
      msg.innerHTML = `<div class="alert-err">Identifiants incorrects.</div>`;
      return;
    }
    setSession(user, remember);
    closeAuthModal();
    renderAll();
  });

  document.getElementById('register-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('reg-name').value.trim();
    const email = document.getElementById('reg-email').value.trim().toLowerCase();
    const phone = document.getElementById('reg-phone').value.trim();
    const password = document.getElementById('reg-pw').value;
    const msg = document.getElementById('reg-msg');

    if (password.length < 6) {
      msg.innerHTML = `<div class="alert-err">Mot de passe trop court (6 caractères min.).</div>`;
      return;
    }
    const users = getUsers();
    if (users.some((u) => u.email.toLowerCase() === email)) {
      msg.innerHTML = `<div class="alert-err">Cet e-mail est déjà enregistré.</div>`;
      return;
    }
    const newUser = { name, email, phone, password, vipUntil: null, plan: null };
    users.push(newUser);
    saveUsers(users);
    setSession(newUser, true);
    closeAuthModal();
    renderAll();
  });

  document.getElementById('forget-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const email = document.getElementById('fg-email').value.trim().toLowerCase();
    const newPw = document.getElementById('fg-pw').value;
    const msg = document.getElementById('fg-msg');
    const users = getUsers();
    const idx = users.findIndex((u) => u.email.toLowerCase() === email);
    if (idx === -1) {
      msg.innerHTML = `<div class="alert-err">Aucun compte trouvé pour cet e-mail.</div>`;
      return;
    }
    users[idx].password = newPw;
    saveUsers(users);
    msg.innerHTML = `<div class="alert-ok">Mot de passe mis à jour ! Vous pouvez vous connecter.</div>`;
  });

  syncFromServer();
});
