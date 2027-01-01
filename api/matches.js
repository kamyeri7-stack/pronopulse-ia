// Vercel Serverless Function: /api/matches
// Configurez la variable d'environnement FOOTBALL_API_KEY sur Vercel (API-Sports / API-Football)
// Optionnel (recommandé pour persistance multi-instances) : UPSTASH_REDIS_REST_URL et UPSTASH_REDIS_REST_TOKEN
// Analyse complète : Classements, forme (5 derniers matchs), H2H.
// Optimisations : filtrage whitelist avant enrichissement + file d'attente anti-rateLimit + verrou journalier (Mémoire + Upstash Redis).

const API_BASE = 'https://v3.football.api-sports.io';

const BLOCKED_KEYWORDS = [
  'trinidad', 'tobago', 'trinite', 'reserve', 'reserves', 'u23', 'u21', 'u19', 'u18', 'u20', 'u22',
  'women', 'feminin', 'feminine', 'futsal', 'beach', 'amateur', 'friendly', 'amical'
];

const ALLOWED_COMPETITIONS_STRICT = [
  // 10 meilleures 1res divisions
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

  // 5 meilleures 2es divisions
  { countries: ['england'], leagues: ['championship', 'efl championship'] },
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

const DAILY_SERVER_CACHE = new Map(); // clé: YYYY-MM-DD -> { fixtures, meta, lockedAt }
const DAILY_LOCK_TTL_SECONDS = 60 * 60 * 36; // 36h pour couvrir les fuseaux horaires

function getDailyRedisKey(dayKey) {
  return `pronopulse:daily_picks:${dayKey}`;
}

async function redisGetDailyLock(dayKey) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;

  try {
    const key = encodeURIComponent(getDailyRedisKey(dayKey));
    const r = await fetch(`${url}/get/${key}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!r.ok) return null;
    const data = await r.json();
    if (!data?.result) return null;
    return JSON.parse(data.result);
  } catch (err) {
    console.warn('[api/matches] redis get error:', err?.message || err);
    return null;
  }
}

async function redisSetDailyLock(dayKey, payload) {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) return false;

  try {
    const key = encodeURIComponent(getDailyRedisKey(dayKey));
    const value = encodeURIComponent(JSON.stringify(payload));
    const r = await fetch(`${url}/set/${key}/${value}?EX=${DAILY_LOCK_TTL_SECONDS}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` }
    });
    return r.ok;
  } catch (err) {
    console.warn('[api/matches] redis set error:', err?.message || err);
    return false;
  }
}

function getDayKey(dateParam) {
  if (typeof dateParam === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
    return dateParam;
  }
  return new Date().toISOString().split('T')[0];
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

  if (BLOCKED_KEYWORDS.some((kw) => hay.includes(normalizeText(kw)))) {
    return false;
  }

  return ALLOWED_COMPETITIONS_STRICT.some((rule) => {
    const countryMatch = rule.countries.some((c) => normCountry === normalizeText(c));
    if (!countryMatch) return false;
    return rule.leagues.some((l) => {
      const target = normalizeText(l);
      return normLeague === target || normLeague.startsWith(`${target} `);
    });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// File d'attente légère avec concurrence bornée pour éviter les rafales 429 / rateLimit
function createRequestQueue({ concurrency = 3, delayBetweenMs = 280 } = {}) {
  let active = 0;
  const queue = [];

  const next = () => {
    if (active >= concurrency || queue.length === 0) return;
    const { fn, resolve, reject } = queue.shift();
    active++;
    Promise.resolve()
      .then(fn)
      .then(resolve, reject)
      .finally(async () => {
        active--;
        if (delayBetweenMs > 0) await sleep(delayBetweenMs);
        next();
      });
  };

  return (fn) =>
    new Promise((resolve, reject) => {
      queue.push({ fn, resolve, reject });
      next();
    });
}

function formToScore(formStr = '') {
  if (!formStr) return 0.5;
  const last5 = formStr.slice(-5).toUpperCase();
  if (!last5.length) return 0.5;
  let pts = 0;
  for (const ch of last5) {
    if (ch === 'W') pts += 3;
    else if (ch === 'D') pts += 1;
  }
  return pts / (last5.length * 3);
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

async function fetchApiSportsQueued(url, apiKey, enqueue, retries = 2) {
  return enqueue(async () => {
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const r = await fetch(url, {
          headers: { 'x-apisports-key': apiKey }
        });

        if (r.status === 429) {
          await sleep(900 * (attempt + 1));
          continue;
        }

        if (!r.ok) {
          console.warn(`[api/matches] HTTP ${r.status} sur ${url}`);
          return { response: [], rateLimited: false };
        }

        const data = await r.json();
        const errors = data?.errors && typeof data.errors === 'object' ? data.errors : null;

        if (errors && Object.keys(errors).length > 0) {
          if (errors.rateLimit || errors.requests) {
            await sleep(900 * (attempt + 1));
            continue;
          }
          console.warn('[api/matches] API errors:', JSON.stringify(errors));
          return { response: [], rateLimited: false };
        }

        return {
          response: Array.isArray(data?.response) ? data.response : [],
          rateLimited: false
        };
      } catch (err) {
        console.warn('[api/matches] fetch error:', err?.message || err);
        if (attempt === retries) return { response: [], rateLimited: false };
        await sleep(400);
      }
    }

    console.warn('[api/matches] rateLimit persistant après retries:', url);
    return { response: [], rateLimited: true };
  });
}

function buildAnalysisFromData({ fixture, homeStanding, awayStanding, homeLast5, awayLast5, h2hList, injuries }) {
  const home = fixture.teams.home;
  const away = fixture.teams.away;
  const leagueName = fixture.league?.name || 'Compétition';
  const country = fixture.league?.country || 'Monde';
  const round = fixture.league?.round || '';

  // 1. Classements
  const hRank = homeStanding?.rank || null;
  const aRank = awayStanding?.rank || null;
  const hPoints = homeStanding?.points ?? null;
  const aPoints = awayStanding?.points ?? null;
  const hPlayed = homeStanding?.all?.played || 1;
  const aPlayed = awayStanding?.all?.played || 1;
  const hGoalAvg = (homeStanding?.all?.goals?.for ?? 1.3 * hPlayed) / Math.max(1, hPlayed);
  const hConcedeAvg = (homeStanding?.all?.goals?.against ?? 1.1 * hPlayed) / Math.max(1, hPlayed);
  const aGoalAvg = (awayStanding?.all?.goals?.for ?? 1.1 * aPlayed) / Math.max(1, aPlayed);
  const aConcedeAvg = (awayStanding?.all?.goals?.against ?? 1.3 * aPlayed) / Math.max(1, aPlayed);

  // 2. Forme sur les 5 derniers matchs
  const extractForm = (matches, teamId) => {
    if (!Array.isArray(matches) || !matches.length) return { str: '', wins: 0, draws: 0, losses: 0, gf: 0, ga: 0 };
    let str = '';
    let wins = 0, draws = 0, losses = 0, gf = 0, ga = 0;
    for (const m of matches.slice(0, 5)) {
      const isHome = m.teams?.home?.id === teamId;
      const gFor = isHome ? (m.goals?.home ?? 0) : (m.goals?.away ?? 0);
      const gAg = isHome ? (m.goals?.away ?? 0) : (m.goals?.home ?? 0);
      gf += gFor;
      ga += gAg;
      if (gFor > gAg) { str += 'W'; wins++; }
      else if (gFor === gAg) { str += 'D'; draws++; }
      else { str += 'L'; losses++; }
    }
    return { str, wins, draws, losses, gf, ga };
  };

  const hFormObj = extractForm(homeLast5, home.id);
  const aFormObj = extractForm(awayLast5, away.id);
  const hFormStr = hFormObj.str || (homeStanding?.form || '').slice(-5) || 'N/A';
  const aFormStr = aFormObj.str || (awayStanding?.form || '').slice(-5) || 'N/A';
  const hFormScore = formToScore(hFormStr === 'N/A' ? '' : hFormStr);
  const aFormScore = formToScore(aFormStr === 'N/A' ? '' : aFormStr);

  // 3. Historique des confrontations (H2H)
  let h2hHomeWins = 0, h2hAwayWins = 0, h2hDraws = 0, h2hGoals = 0;
  const h2hTotal = Array.isArray(h2hList) ? h2hList.length : 0;
  if (h2hTotal > 0) {
    for (const m of h2hList) {
      const gh = m.goals?.home ?? 0;
      const ga = m.goals?.away ?? 0;
      h2hGoals += gh + ga;
      const mHomeId = m.teams?.home?.id;
      if (gh === ga) h2hDraws++;
      else if ((mHomeId === home.id && gh > ga) || (mHomeId === away.id && ga > gh)) h2hHomeWins++;
      else h2hAwayWins++;
    }
  }
  const h2hAvgGoals = h2hTotal > 0 ? h2hGoals / h2hTotal : null;

  // 4. Blessures / absences (désactivé côté fetch pour économiser le quota)
  const injList = Array.isArray(injuries) ? injuries : [];
  const hInjuries = injList.filter((i) => i.team?.id === home.id).map((i) => i.player?.name).filter(Boolean);
  const aInjuries = injList.filter((i) => i.team?.id === away.id).map((i) => i.player?.name).filter(Boolean);

  // 5. Contexte / actualité internationale
  const isInternational =
    /world|europe|africa|caf|uefa|fifa|nations|champions|europa|conference|copa|qualif|friendly|international/i.test(
      `${country} ${leagueName} ${round}`
    );

  // Contrôle de complétude anti-« aveuglette »
  const hasRealForm = hFormStr !== 'N/A' && aFormStr !== 'N/A' && hFormStr.length >= 3 && aFormStr.length >= 3;
  const hasStandings = Boolean(hRank && aRank);
  const hasH2H = h2hTotal >= 1;
  const dataComplete = hasRealForm && (hasStandings || hasH2H);

  // Calcul déterministe de force & buts attendus
  const rankAdvantage =
    hRank && aRank ? clamp((aRank - hRank) / 20, -0.35, 0.35) : 0;
  const h2hAdvantage =
    h2hTotal > 0 ? clamp((h2hHomeWins - h2hAwayWins) / h2hTotal, -0.25, 0.25) : 0;
  const injuryPenalty = clamp((aInjuries.length - hInjuries.length) * 0.04, -0.18, 0.18);
  const homeField = 0.12;

  const homeStrength = clamp(
    0.5 + (hFormScore - aFormScore) * 0.35 + rankAdvantage * 0.30 + h2hAdvantage * 0.20 + injuryPenalty + homeField,
    0.18,
    0.85
  );
  const awayStrength = clamp(1 - homeStrength - 0.16, 0.12, 0.72);
  const drawProb = clamp(1 - homeStrength - awayStrength, 0.15, 0.36);

  const expectedGoalsHome = clamp((hGoalAvg + aConcedeAvg) / 2 * (1 + (hFormScore - 0.5) * 0.25), 0.5, 3.2);
  const expectedGoalsAway = clamp((aGoalAvg + hConcedeAvg) / 2 * (1 + (aFormScore - 0.5) * 0.25), 0.4, 2.8);
  const totalXG = h2hAvgGoals !== null
    ? (expectedGoalsHome + expectedGoalsAway) * 0.7 + h2hAvgGoals * 0.3
    : expectedGoalsHome + expectedGoalsAway;

  // Sélection du meilleur marché en fonction des indicateurs calculés
  let market = 'Données incomplètes';
  let confidence = 0;
  let odd = 0;

  if (dataComplete) {
    if (homeStrength >= 0.62) {
      market = `Victoire de ${home.name}`;
      confidence = Math.round(clamp(58 + homeStrength * 28, 66, 86));
      odd = Number(clamp(1.28 + (1 - homeStrength) * 1.4, 1.25, 2.40).toFixed(2));
    } else if (awayStrength >= 0.56) {
      market = `Victoire de ${away.name}`;
      confidence = Math.round(clamp(56 + awayStrength * 30, 64, 83));
      odd = Number(clamp(1.35 + (1 - awayStrength) * 1.5, 1.30, 2.65).toFixed(2));
    } else if (totalXG >= 2.75) {
      market = 'Plus de 2.5 buts';
      confidence = Math.round(clamp(55 + (totalXG - 2.0) * 15, 65, 84));
      odd = Number(clamp(1.55 - (totalXG - 2.75) * 0.18, 1.35, 1.95).toFixed(2));
    } else if (expectedGoalsHome >= 1.0 && expectedGoalsAway >= 1.0 && totalXG >= 2.2) {
      market = 'Les deux équipes marquent (BTTS)';
      confidence = Math.round(clamp(62 + Math.min(expectedGoalsHome, expectedGoalsAway) * 10, 65, 82));
      odd = 1.62;
    } else if (totalXG <= 2.15) {
      market = 'Moins de 2.5 buts';
      confidence = Math.round(clamp(64 + (2.5 - totalXG) * 14, 65, 82));
      odd = 1.58;
    } else if (homeStrength >= awayStrength) {
      market = `Double chance 1X (${home.name} ou Nul)`;
      confidence = Math.round(clamp(65 + (homeStrength + drawProb - 0.5) * 32, 68, 86));
      odd = Number(clamp(1.25 + (1 - (homeStrength + drawProb)) * 1.1, 1.22, 1.55).toFixed(2));
    } else {
      market = `Double chance X2 (Nul ou ${away.name})`;
      confidence = Math.round(clamp(64 + (awayStrength + drawProb - 0.5) * 30, 66, 84));
      odd = Number(clamp(1.28 + (1 - (awayStrength + drawProb)) * 1.1, 1.25, 1.60).toFixed(2));
    }
  }

  const parts = [];
  if (hRank && aRank) parts.push(`Classement: ${home.name} #${hRank} vs ${away.name} #${aRank}`);
  if (hFormStr !== 'N/A' || aFormStr !== 'N/A') parts.push(`Forme (5 derniers): ${hFormStr} vs ${aFormStr}`);
  if (h2hTotal > 0) parts.push(`H2H (${h2hTotal} matchs): ${h2hHomeWins}V-${h2hDraws}N-${h2hAwayWins}D (moy. ${h2hAvgGoals.toFixed(1)} buts)`);
  if (hInjuries.length || aInjuries.length) parts.push(`Blessures: ${hInjuries.length} (${home.name}) / ${aInjuries.length} (${away.name})`);
  parts.push(`xG estimé: ${totalXG.toFixed(2)} buts`);
  if (isInternational) parts.push('Contexte: Rencontre internationale / enjeu élevé');

  return {
    dataComplete,
    prediction: market,
    odd,
    confidence,
    analysis: parts.join(' • '),
    factors: {
      dataComplete,
      standings: hRank && aRank ? { homeRank: hRank, awayRank: aRank, homePoints: hPoints, awayPoints: aPoints } : null,
      form: { home: hFormStr, away: aFormStr },
      h2h: h2hTotal > 0 ? { total: h2hTotal, homeWins: h2hHomeWins, draws: h2hDraws, awayWins: h2hAwayWins, avgGoals: Number(h2hAvgGoals.toFixed(2)) } : null,
      injuries: { home: hInjuries.slice(0, 5), away: aInjuries.slice(0, 5) },
      international: isInternational,
      expectedGoals: Number(totalXG.toFixed(2))
    }
  };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');

  const apiKey = process.env.FOOTBALL_API_KEY;
  const today = getDayKey(req.query.date);

  if (!apiKey) {
    console.error('[api/matches] FOOTBALL_API_KEY manquante');
    return res.status(200).json({
      source: 'demo',
      date: today,
      message: "FOOTBALL_API_KEY non configurée sur Vercel. Données synchronisées en mode démonstration.",
      fixtures: []
    });
  }

  // 1. Verrou journalier en mémoire
  const cachedDay = DAILY_SERVER_CACHE.get(today);
  if (cachedDay && Array.isArray(cachedDay.fixtures) && cachedDay.fixtures.length > 0) {
    res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
    return res.status(200).json({
      source: 'api-sports-locked',
      locked: true,
      lockedAt: cachedDay.lockedAt,
      date: today,
      ...cachedDay.meta,
      fixtures: cachedDay.fixtures
    });
  }

  // 2. Verrou journalier persistant (Upstash Redis)
  const redisLockedDay = await redisGetDailyLock(today);
  if (redisLockedDay && Array.isArray(redisLockedDay.fixtures) && redisLockedDay.fixtures.length > 0) {
    DAILY_SERVER_CACHE.set(today, redisLockedDay);
    res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
    return res.status(200).json({
      source: 'upstash-redis-locked',
      locked: true,
      lockedAt: redisLockedDay.lockedAt,
      date: today,
      ...redisLockedDay.meta,
      fixtures: redisLockedDay.fixtures
    });
  }

  const enqueue = createRequestQueue({ concurrency: 3, delayBetweenMs: 280 });

  try {
    // 1. Récupération des matchs du jour
    const fixturesRes = await fetchApiSportsQueued(`${API_BASE}/fixtures?date=${today}`, apiKey, enqueue);
    const rawFixtures = Array.isArray(fixturesRes.response) ? fixturesRes.response : [];

    // 2. Filtrage whitelist AVANT enrichissement (économie massive de requêtes & rateLimit)
    const allowedFixtures = rawFixtures.filter((f) =>
      isAllowedCompetition(f.league?.name || '', f.league?.country || '')
    );

    if (!allowedFixtures.length) {
      console.info('[api/matches]', {
        date: today,
        total: rawFixtures.length,
        filteredTotal: 0,
        completeCount: 0,
        incompleteCount: 0
      });
      return res.status(200).json({
        source: 'api-sports',
        date: today,
        total: rawFixtures.length,
        filteredTotal: 0,
        deepAnalyzed: 0,
        completeCount: 0,
        incompleteCount: 0,
        fixtures: []
      });
    }

    // 3. Cache en mémoire des classements par ligue/saison (uniquement pour les ligues retenues)
    const standingsCache = new Map();
    const getStanding = async (leagueId, season, teamId) => {
      if (!leagueId || !season) return null;
      const cacheKey = `${leagueId}-${season}`;
      if (!standingsCache.has(cacheKey)) {
        const sRes = await fetchApiSportsQueued(
          `${API_BASE}/standings?league=${leagueId}&season=${season}`,
          apiKey,
          enqueue
        );
        const rows = sRes?.response?.[0]?.league?.standings?.[0] || [];
        const map = new Map();
        for (const r of rows) {
          if (r?.team?.id) map.set(r.team.id, r);
        }
        standingsCache.set(cacheKey, { map, rateLimited: Boolean(sRes?.rateLimited) });
      }
      const entry = standingsCache.get(cacheKey);
      return entry?.map?.get(teamId) || null;
    };

    // 4. Enrichissement via file d'attente bornée (max 25 matchs whitelistés pour respecter le timeout Vercel)
    const DEEP_ANALYSIS_LIMIT = 25;
    const targets = allowedFixtures.slice(0, DEEP_ANALYSIS_LIMIT);

    const analyzed = await Promise.all(
      targets.map(async (f) => {
        const leagueId = f.league?.id;
        const season = f.league?.season;
        const homeId = f.teams?.home?.id;
        const awayId = f.teams?.away?.id;

        const [homeStanding, awayStanding, hl5Res, al5Res, h2hRes, injRes] = await Promise.all([
          getStanding(leagueId, season, homeId),
          getStanding(leagueId, season, awayId),
          homeId
            ? fetchApiSportsQueued(`${API_BASE}/fixtures?team=${homeId}&last=5`, apiKey, enqueue)
            : Promise.resolve({ response: [] }),
          awayId
            ? fetchApiSportsQueued(`${API_BASE}/fixtures?team=${awayId}&last=5`, apiKey, enqueue)
            : Promise.resolve({ response: [] }),
          homeId && awayId
            ? fetchApiSportsQueued(`${API_BASE}/fixtures/headtohead?h2h=${homeId}-${awayId}&last=5`, apiKey, enqueue)
            : Promise.resolve({ response: [] }),
          Promise.resolve({ response: [] })
        ]);

        const insight = buildAnalysisFromData({
          fixture: f,
          homeStanding,
          awayStanding,
          homeLast5: hl5Res.response || [],
          awayLast5: al5Res.response || [],
          h2hList: h2hRes.response || [],
          injuries: injRes.response || []
        });

        return {
          fixture: f.fixture,
          league: f.league,
          teams: f.teams,
          goals: f.goals,
          insight
        };
      })
    );

    const completeCount = analyzed.filter((x) => x.insight?.dataComplete).length;
    const meta = {
      total: rawFixtures.length,
      filteredTotal: allowedFixtures.length,
      deepAnalyzed: analyzed.length,
      completeCount,
      incompleteCount: analyzed.length - completeCount
    };

    console.info('[api/matches]', {
      date: today,
      ...meta
    });

    if (completeCount > 0) {
      const lockPayload = {
        fixtures: analyzed,
        meta,
        lockedAt: new Date().toISOString()
      };
      DAILY_SERVER_CACHE.set(today, lockPayload);
      await redisSetDailyLock(today, lockPayload);
      res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
    }

    return res.status(200).json({
      source: 'api-sports',
      locked: completeCount > 0,
      date: today,
      ...meta,
      fixtures: analyzed
    });
  } catch (err) {
    console.error('[api/matches] erreur:', err);
    return res.status(500).json({
      source: 'error',
      message: 'Erreur lors de la synchronisation et analyse des matchs.',
      fixtures: []
    });
  }
}
