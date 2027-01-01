// PronoPulse-IA — Application PWA
// - Aucune limitation du nombre de matchs par jour (tous les matchs autorisés avec données complètes sont affichés)
// - Analyse réelle basée sur /api/matches (UNIQUEMENT classement, forme 5 derniers matchs, H2H sur 5 matchs)
// - Garde-fou anti-« aveuglette » : exclusion des matchs sans forme/classement/H2H exploitables
// - Verrouillage journalier localStorage : 0 requête API inutile tant que les pronostics du jour sont déjà disponibles
// - Moteur multi-marchés basé sur le score de confiance (V1, V2, VN, NV, MT, +1.5, +2.5, BTTS Oui)
// - Filtre strict : 10 D1, 5 D2, LDC, Europa, Conférence, Nations, CAN, Mondial, CdM Clubs, Coupes ANG/ITA/FRA/ESP
// - 3 Combinés VIP sans doublon de match avec alternance des options
// - Abonnement VIP via code d'activation + passerelle WhatsApp Admin + panel admin

const PLANS = [
  { id: 'SEMAINE', label: 'SEMAINE', price: '6 000 FCFA', usd: '10 USD', days: 7 },
  { id: 'MOIS', label: 'MOIS', price: '18 000 FCFA', usd: '30 USD', days: 30 },
  { id: 'ANNEE', label: 'ANNÉE', price: '36 000 FCFA', usd: '60 USD', days: 365 }
];

const ADMIN_EMAIL = 'olloblaise@gmail.com';
const ADMIN_PASS = 'Sib@2026';
const ACTIVATION_SECRET = 'PP-PULSE-2026-ADMIN';
const ADMIN_WHATSAPP = '2250708542826'; // +2250708542826

const STORAGE_USERS = 'pp_users_v2';
const STORAGE_SESSION = 'pp_session_v2';
const NO_PICKS_MESSAGE = "Pas de pronostique disponible aujourd'hui";

const BLOCKED_KEYWORDS = [
  'trinidad', 'tobago', 'trinite', 'reserve', 'reserves', 'u23', 'u21', 'u19', 'u18',
  'women', 'feminin', 'feminine', 'futsal', 'beach', 'amateur', 'friendly', 'amical'
];

// Liste blanche stricte (pays + nom exact ou mot-clé exact de la ligue).
// TOUT championnat absent de cette liste est automatiquement éliminé.
const ALLOWED_COMPETITIONS_STRICT = [
  // 13 meilleures 1res divisions
  { countries: ['england'], leagues: ['premier league'] },
  { countries: ['spain'], leagues: ['la liga', 'laliga'] },
  { countries: ['italy'], leagues: ['serie a'] },
  { countries: ['germany'], leagues: ['bundesliga'] },
  { countries: ['france'], leagues: ['ligue 1'] },
  { countries: ['portugal'], leagues: ['primeira liga', 'liga portugal'] },
  { countries: ['netherlands'], leagues: ['eredivisie'] },
  { countries: ['turkey'], leagues: ['super lig', 'süper lig'] },
  { countries: ['belgium'], leagues: ['jupiler pro league', 'pro league'] },
  { countries: ['scotland'], leagues: ['premiership', 'scottish premiership'] },
  { countries: ['saudi arabia'], leagues: ['saudi professional league']  },
  { countries: ['israel'], leagues: ['leumit league']  },
  { countries: ['australia'], leagues: ['a-league']  },
  { countries: ['wales'], leagues: ['cymru premier']  },
  
  // 5 meilleures 2es divisions
  { countries: ['england'], leagues: ['championship', 'efl championship', 'league one', 'league two'] },
  { countries: ['spain'], leagues: ['laliga 2', 'segunda division'] },
  { countries: ['italy'], leagues: ['serie b'] },
  { countries: ['germany'], leagues: ['2. bundesliga', 'bundesliga 2'] },
  { countries: ['france'], leagues: ['ligue 2'] },

  // Compétitions continentales & internationales
  { countries: ['world', 'europe', 'international'], leagues: ['uefa champions league', 'champions league'] },
  { countries: ['world', 'europe', 'international'], leagues: ['uefa europa league', 'europa league'] },
  { countries: ['world', 'europe', 'international'], leagues: ['uefa europa conference league', 'conference league'] },
  { countries: ['world', 'europe', 'international'], leagues: ['uefa nations league', 'nations league', 'ligue des nations'] },
  { countries: ['world', 'africa', 'international'], leagues: ['africa cup of nations', 'afcon', "coupe d'afrique des nations"] },
  { countries: ['world', 'international'], leagues: ['world cup', 'fifa world cup', 'coupe du monde'] },
  { countries: ['world', 'international'], leagues: ['club world cup', 'fifa club world cup', 'coupe du monde des clubs'] },

  // Coupes nationales : Angleterre, Italie, France, Espagne
  { countries: ['england'], leagues: ['fa cup', "coupe d'angleterre"] },
  { countries: ['italy'], leagues: ['coppa italia', "coupe d'italie"] },
  { countries: ['france'], leagues: ['coupe de france'] },
  { countries: ['spain'], leagues: ['copa del rey', "coupe d'espagne"] }
];

let state = {
  freePick: null,
  combos: [],
  picks: [],
  source: 'api-sports'
};

function getLocalDateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function loadLockedDayPicks(dateKey) {
  try {
    const raw = localStorage.getItem(`${STORAGE_DAILY_PICKS}_${dateKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.dateKey !== dateKey || !Array.isArray(parsed.picks) || parsed.picks.length === 0) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function saveLockedDayPicks(dateKey, payload) {
  try {
    localStorage.setItem(`${STORAGE_DAILY_PICKS}_${dateKey}`, JSON.stringify({
      dateKey,
      savedAt: Date.now(),
      ...payload
    }));
  } catch {}
}

function purgeOldDailyPicks(currentKey) {
  try {
    const prefix = `${STORAGE_DAILY_PICKS}_`;
    Object.keys(localStorage)
      .filter((k) => k.startsWith(prefix) && k !== `${prefix}${currentKey}`)
      .forEach((k) => localStorage.removeItem(k));
  } catch {}
}

function normalizeText(str = '') {
  return String(str)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function isAllowedCompetition(league = '', country = '') {
  const normLeague = normalizeText(league);
  const normCountry = normalizeText(country);
  const hay = `${normCountry} ${normLeague}`.trim();
  if (!normLeague) return false;

  // 1. Rejet immédiat des mots-clés interdits
  if (BLOCKED_KEYWORDS.some((kw) => hay.includes(normalizeText(kw)))) {
    return false;
  }

  // 2. Rejet par défaut de TOUT ce qui n'est pas exactement dans la liste blanche
  return ALLOWED_COMPETITIONS_STRICT.some((rule) => {
    const countryMatch = rule.countries.some((c) => normCountry === normalizeText(c));
    if (!countryMatch) return false;
    return rule.leagues.some((l) => {
      const target = normalizeText(l);
      return normLeague === target || normLeague.startsWith(`${target} `);
    });
  });
}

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

function weightedFormPoints(formStr = '') {
  const s = normalizeForm(formStr);
  if (!s) return 1.5;
  const weights = [0.6, 0.75, 0.9, 1.05, 1.2];
  let num = 0;
  let den = 0;
  [...s].forEach((ch, idx) => {
    const w = weights[idx] ?? 1.0;
    const pts = ch === 'W' ? 3 : ch === 'D' ? 1 : 0;
    num += pts * w;
    den += w;
  });
  return num / den;
}

function estimateOddFromProb(prob, minOdd = 1.25, maxOdd = 3.6) {
  const p = Math.max(0.22, Math.min(0.82, prob));
  return Number(Math.max(minOdd, Math.min(maxOdd, 1 / (p * 0.93))).toFixed(2));
}

function hasRealMatchData(factors) {
  if (!factors) return false;
  if (factors.dataComplete === false) return false;
  const hForm = normalizeForm(factors.form?.home || '');
  const aForm = normalizeForm(factors.form?.away || '');
  const hasForm = hForm.length >= 3 && aForm.length >= 3;
  const hasStandings = Boolean(factors.standings?.homeRank && factors.standings?.awayRank);
  const hasH2H = Number(factors.h2h?.total || 0) >= 1;
  return hasForm && (hasStandings || hasH2H);
}

// Analyse minutieuse basée UNIQUEMENT sur :
// 1) Classement (hRank, aRank)
// 2) Forme des 5 derniers matchs (hForm, aForm)
// 3) H2H sur 5 dernières rencontres (h2hHomeWins, h2hAwayWins, h2hTotal)
function evaluateBestMarket({
  home,
  away,
  hRank = 10,
  aRank = 10,
  hForm = '',
  aForm = '',
  h2hHomeWins = 0,
  h2hAwayWins = 0,
  h2hTotal = 0
}) {
  const cleanH = normalizeForm(hForm);
  const cleanA = normalizeForm(aForm);
  const hasRealForm = cleanH.length === 5 && cleanA.length === 5;

  const hPts = cleanH ? formPoints(cleanH) : 7.5;
  const aPts = cleanA ? formPoints(cleanA) : 7.5;

  const hRate = weightedFormPoints(cleanH);
  const aRate = weightedFormPoints(cleanA);

  const safeHRank = Math.max(1, Math.min(24, Number(hRank) || 12));
  const safeARank = Math.max(1, Math.min(24, Number(aRank) || 12));
  const rankDiff = (safeARank - safeHRank) / 10;

  const formDiff = hRate - aRate;

  const h2hSample = Math.max(0, Math.min(5, Number(h2hTotal) || 0));
  const h2hHomeRate = h2hSample > 0 ? Math.min(h2hSample, Number(h2hHomeWins) || 0) / h2hSample : 0.4;
  const h2hAwayRate = h2hSample > 0 ? Math.min(h2hSample, Number(h2hAwayWins) || 0) / h2hSample : 0.35;
  const h2hDiff = h2hHomeRate - h2hAwayRate;

  const edge = rankDiff * 0.4 + formDiff * 0.45 + h2hDiff * 0.35;

  const eH = Math.exp(Math.max(-1.6, Math.min(1.6, edge)));
  const eA = Math.exp(Math.max(-1.6, Math.min(1.6, -edge)));
  const eD = Math.exp(0.25 - Math.abs(edge) * 0.8);
  const eSum = eH + eD + eA;

  const pHome = eH / eSum;
  const pDraw = eD / eSum;
  const pAway = eA / eSum;

  const homeCanWin = hRate >= aRate - 0.15 && hRate >= 1.0 && (aRate - hRate) < 0.85;
  const awayCanWin = aRate >= hRate - 0.15 && aRate >= 1.0;

  const candidates = [
    {
      market: `Victoire de l'équipe 1 (V1 — ${home})`,
      family: 'result_1',
      odd: estimateOddFromProb(pHome, 1.35, 3.4),
      score: homeCanWin ? 60 + rankDiff * 10 + formDiff * 14 + h2hDiff * 10 : 35
    },
    {
      market: `Victoire de l'équipe 2 (V2 — ${away})`,
      family: 'result_2',
      odd: estimateOddFromProb(pAway, 1.35, 3.4),
      score: awayCanWin ? 60 - rankDiff * 10 - formDiff * 14 - h2hDiff * 10 : 35
    },
    {
      market: `Double chance 1X (VN — ${home} ou Nul)`,
      family: 'dc_1x',
      odd: estimateOddFromProb(pHome + pDraw, 1.25, 2.05),
      score: 67 + rankDiff * 7 + formDiff * 9 + h2hDiff * 7
    },
    {
      market: `Double chance X2 (NV — Nul ou ${away})`,
      family: 'dc_x2',
      odd: estimateOddFromProb(pAway + pDraw, 1.25, 2.05),
      score: 67 - rankDiff * 7 - formDiff * 9 - h2hDiff * 7
    },
    {
      market: `But de l'équipe 1 à la mi-temps (${home} MT)`,
      family: 'ht_1',
      odd: estimateOddFromProb(0.42 + (hRate / 3) * 0.25 + h2hHomeRate * 0.08, 1.45, 2.6),
      score: 59 + (hRate / 3) * 12 + h2hHomeRate * 6
    },
    {
      market: `But de l'équipe 2 à la mi-temps (${away} MT)`,
      family: 'ht_2',
      odd: estimateOddFromProb(0.4 + (aRate / 3) * 0.25 + h2hAwayRate * 0.08, 1.45, 2.7),
      score: 58 + (aRate / 3) * 12 + h2hAwayRate * 6
    },
    {
      market: 'Total +1.5 buts dans le match',
      family: 'goals_o15',
      odd: 1.32,
      score: 70 + ((hPts + aPts) / 30) * 9 + (h2hSample > 0 ? 2 : 0)
    },
    {
      market: 'Total +2.5 buts dans le match',
      family: 'goals_o25',
      odd: 1.78,
      score: 62 + ((hPts + aPts) / 30) * 12 + (h2hSample > 0 ? 2 : 0)
    },
    {
      market: 'Les deux équipes marquent (BTTS Oui)',
      family: 'btts',
      odd: 1.74,
      score: 64 + Math.min(hPts, aPts) * 0.8 + Math.min(h2hHomeRate, h2hAwayRate) * 6
    }
  ];

  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];

  const maxConf = hasRealForm ? 89 : 74;
  const confidence = Math.max(66, Math.min(maxConf, Math.round(best.score)));

  return {
    prediction: best.market,
    family: best.family,
    odd: Number(best.odd.toFixed(2)),
    confidence,
    alternatives: candidates.slice(1, 3)
  };
}

function clearNoPicksState() {
  state.picks = [];
  state.combos = [];
  state.freePick = null;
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
    hRank: fac.standings?.homeRank ?? 12,
    aRank: fac.standings?.awayRank ?? 12,
    hForm: fac.form?.home ?? '',
    aForm: fac.form?.away ?? '',
    h2hHomeWins: fac.h2h?.homeWins ?? 0,
    h2hAwayWins: fac.h2h?.awayWins ?? 0,
    h2hTotal: Math.min(5, Number(fac.h2h?.total ?? 0))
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

async function syncFromServer(options = {}) {
  const force = Boolean(options && options.force);
  const btn = document.getElementById('btn-sync');
  const today = getLocalDateKey();
  purgeOldDailyPicks(today);

  if (!force) {
    const locked = loadLockedDayPicks(today);
    if (locked) {
      state.picks = locked.picks;
      state.combos = Array.isArray(locked.combos) && locked.combos.length
        ? locked.combos
        : buildUniqueCombos(locked.picks);
      state.freePick = locked.freePick || state.picks.find((p) => p.odd >= 1.25 && p.odd <= 2.0) || state.picks[0] || null;
      state.source = 'locked-cache';
      renderAll();
      return;
    }
  }

  if (btn) btn.textContent = 'Analyse...';
  try {
    const res = await fetch(`/api/matches?date=${today}`);
    const data = await res.json();

    if (Array.isArray(data.fixtures) && data.fixtures.length > 0) {
      const filteredFixtures = data.fixtures.filter((f) =>
        isAllowedCompetition(f.league?.name || '', f.league?.country || '')
      );

      if (!filteredFixtures.length) {
        clearNoPicksState();
        state.source = 'api-sports';
        return;
      }

      const mapped = filteredFixtures
        .filter((f) => hasRealMatchData(f.insight?.factors))
        .map((f, idx) => {
          const home = f.teams?.home?.name || 'Équipe A';
          const away = f.teams?.away?.name || 'Équipe B';
          const league = f.league?.name || 'Championnat';
          const country = f.league?.country || 'Monde';
          const dt = f.fixture?.date ? new Date(f.fixture.date) : null;
          const time = dt
            ? dt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
            : '--:--';
          const ins = f.insight || {};
          const fac = ins.factors || {};

          const evalRes = evaluateBestMarket({
            home,
            away,
            hRank: fac?.standings?.homeRank ?? 12,
            aRank: fac?.standings?.awayRank ?? 12,
            hForm: fac?.form?.home ?? '',
            aForm: fac?.form?.away ?? '',
            h2hHomeWins: fac?.h2h?.homeWins ?? 0,
            h2hAwayWins: fac?.h2h?.awayWins ?? 0,
            h2hTotal: Math.min(5, Number(fac?.h2h?.total ?? 0))
          });

          const cleanFactors = {
            dataComplete: true,
            standings: fac.standings || null,
            form: fac.form || null,
            h2h: fac.h2h || null
          };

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
            analysis: `Classement, forme (5 derniers matchs) et H2H • ${league}.`,
            factors: cleanFactors
          };
        });

      const seen = new Set();
      const deduped = mapped.filter((item) => {
        const key = `${item.home.toLowerCase()}|${item.away.toLowerCase()}|${item.time}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });

      if (!deduped.length) {
        clearNoPicksState();
        state.source = 'api-sports';
        return;
      }

      const combos = buildUniqueCombos(deduped);
      const freePick = state.picks.find((p) => p.odd >= 1.25 && p.odd <= 2.0) || deduped[0] || null;

      state.combos = combos;
      state.freePick = freePick;
      state.source = 'api-sports';

      saveLockedDayPicks(today, {
        picks: state.picks,
        combos: state.combos,
        freePick: state.freePick
      });
    } else {
      clearNoPicksState();
      state.source = 'empty';
    }
  } catch (e) {
    clearNoPicksState();
    state.source = 'empty';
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
    freeEl.innerHTML = `<div class="card">${NO_PICKS_MESSAGE}</div>`;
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
    `).join('') || `<div class="card">${NO_PICKS_MESSAGE}</div>`;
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
  } else if (!state.picks.length) {
    picksEl.innerHTML = `<div class="card">${NO_PICKS_MESSAGE}</div>`;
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

  document.getElementById('btn-sync').addEventListener('click', () => syncFromServer({ force: false }));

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
