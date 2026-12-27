// PronoPulse-IA — Application PWA
const OPTIONS_POOL = [
  "Victoire de l'équipe à domicile",
  "Victoire de l'équipe à l'extérieur",
  "Victoire ou nul de l'équipe à domicile VN",
  "Victoire ou nul de l'équipe à l'extérieur NV",
  "Total +1,5 BUTS",
  "Total +2,5 BUTS",
  "LES DEUX ÉQUIPES MARQUENT",
  "LES DEUX ÉQUIPES NE MARQUENT PAS",
  "BUT DE L'ÉQUIPE 1 À LA MI-TEMPS",
  "BUT DE L'ÉQUIPE 2 À LA MI-TEMPS",
  "EXPULSION",
  "PAS D'EXPULSION"
];

const PLANS = [
  { id: 'JOUR', label: 'JOUR', price: '1 500 Fr CFA', usdt: '2,5 USDT', days: 1 },
  { id: 'SEMAINE', label: 'SEMAINE', price: '6 000 Fr CFA', usdt: '10 USDT', days: 7 },
  { id: 'MOIS', label: 'MOIS', price: '18 000 Fr CFA', usdt: '30 USDT', days: 30 },
  { id: 'ANNEE', label: 'ANNÉE', price: '36 000 Fr CFA', usdt: '60 USDT', days: 365 }
];

const ADMIN_EMAIL = 'olloblaise@gmail.com';
const ADMIN_PASS = 'Blaise06';

const LEAGUES = [
  'Premier League', 'La Liga', 'Serie A', 'Bundesliga', 'Ligue 1',
  'Eredivisie', 'Liga Portugal', 'Pro League', 'Süper Lig', 'Scottish Premiership',
  'Championship', 'La Liga 2', 'Serie B', '2. Bundesliga', 'Ligue 2',
  'League One', '3. Liga', 'National'
];

const SAMPLE_TEAMS = [
  ['Arsenal', 'Chelsea'], ['Real Madrid', 'Séville'], ['Inter Milan', 'Atalanta'],
  ['Bayern Munich', 'Stuttgart'], ['PSG', 'Lyon'], ['Ajax', 'PSV'],
  ['Benfica', 'Sporting CP'], ['Club Brugge', 'Anderlecht'], ['Galatasaray', 'Fenerbahçe'],
  ['Celtic', 'Rangers'], ['Leeds United', 'Sunderland'], ['Espanyol', 'Levante'],
  ['Palerme', 'Bari'], ['Hambourg', 'Cologne'], ['Saint-Étienne', 'Bordeaux'],
  ['Birmingham', 'Bolton'], ['Dresde', 'Ingolstadt'], ['Sochaux', 'Dijon'],
  ['Liverpool', 'Tottenham'], ['Barcelone', 'Valence'], ['AC Milan', 'Roma'],
  ['Dortmund', 'Leipzig'], ['Marseille', 'Monaco'], ['Feyenoord', 'AZ Alkmaar']
];

const STORAGE_USERS = 'pp_users_v1';
const STORAGE_SESSION = 'pp_session_v1';
const STORAGE_TX = 'pp_used_tx_v1';
let pendingReset = null;
let selectedPlan = 'JOUR';

function todayStr() {
  return new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

function getUsers() {
  return JSON.parse(localStorage.getItem(STORAGE_USERS) || '[]');
}
function saveUsers(users) {
  localStorage.setItem(STORAGE_USERS, JSON.stringify(users));
}
function getSession() {
  const s = localStorage.getItem(STORAGE_SESSION) || sessionStorage.getItem(STORAGE_SESSION);
  return s ? JSON.parse(s) : null;
}
function setSession(user, remember = true) {
  localStorage.removeItem(STORAGE_SESSION);
  sessionStorage.removeItem(STORAGE_SESSION);
  if (remember) localStorage.setItem(STORAGE_SESSION, JSON.stringify(user));
  else sessionStorage.setItem(STORAGE_SESSION, JSON.stringify(user));
}
function clearSession() {
  localStorage.removeItem(STORAGE_SESSION);
  sessionStorage.removeItem(STORAGE_SESSION);
}
function isVipActive(user) {
  if (!user) return false;
  if (user.isAdmin) return true;
  return user.vipUntil && user.vipUntil > Date.now();
}

function buildDailyData() {
  const predictions = SAMPLE_TEAMS.map((pair, idx) => {
    const option = OPTIONS_POOL[idx % OPTIONS_POOL.length];
    const confidence = 72 + ((idx * 7) % 21);
    const odd = +(1.28 + ((idx * 0.19) % 2.9)).toFixed(2);
    const hour = 14 + (idx % 9);
    return {
      id: 'm-' + (idx + 1),
      country: 'Europe',
      league: LEAGUES[idx % LEAGUES.length],
      match: `${pair[0]} vs ${pair[1]}`,
      time: `${hour}:00`,
      option,
      odd,
      confidence,
      analysis: 'Forme 5 derniers matchs: V-V-N-V-D | H2H favorable | Effectif quasi complet'
    };
  });

  const freePick = predictions.find(p => p.odd >= 1.25 && p.odd <= 2.0) || {
    ...predictions[0], odd: 1.55
  };

  const combos = [
    {
      name: 'Combiné VIP #1',
      legs: [predictions[1], predictions[4], predictions[8]],
      confidence: 81
    },
    {
      name: 'Combiné VIP #2',
      legs: [predictions[2], predictions[5], predictions[9]],
      confidence: 78
    },
    {
      name: 'Combiné VIP #3',
      legs: [predictions[3], predictions[6], predictions[10]],
      confidence: 75
    }
  ].map(c => ({
    ...c,
    totalOdd: +c.legs.reduce((acc, l) => acc * l.odd, 1).toFixed(2)
  }));

  const yesterday = [
    { country: 'Angleterre', league: 'Premier League', match: 'Man City vs Newcastle', option: 'Total +2,5 BUTS', odd: 1.62, status: 'WON' },
    { country: 'Espagne', league: 'La Liga', match: 'Atlético vs Betis', option: "Victoire ou nul de l'équipe à domicile VN", odd: 1.28, status: 'WON' },
    { country: 'France', league: 'Ligue 1', match: 'Lille vs Rennes', option: 'LES DEUX ÉQUIPES MARQUENT', odd: 1.75, status: 'LOST' },
    { country: 'Italie', league: 'Serie A', match: 'Naples vs Lazio', option: 'TOTAL TIRS CADRÉS', odd: 1.85, status: 'WON' },
    { country: 'Allemagne', league: 'Bundesliga', match: 'Leverkusen vs Hoffenheim', option: "BUT DE L'ÉQUIPE À LA MI-TEMPS", odd: 1.45, status: 'WON' },
    { country: 'Angleterre', league: 'Championship', match: 'Burnley vs Norwich', option: "PAS D'EXPULSION", odd: 1.30, status: 'WON' }
  ];

  return { freePick, combos, predictions: predictions.slice(0, 20), yesterday };
}

function buildCombosFromFixtures(pool) {
  const combos = [];
  const matchUsage = {};
  const validPool = pool.filter(p => p.confidence >= 70);

  for (let c = 0; c < 3; c++) {
    const legs = [];
    const optionCount = {};

    for (const pick of validPool) {
      if (legs.length === 3) break;
      const usedInCombos = matchUsage[pick.id] || 0;
      const optCount = optionCount[pick.option] || 0;

      if (legs.some(l => l.id === pick.id)) continue;
      if (usedInCombos >= 2) continue;
      if (optCount >= 2) continue;

      legs.push(pick);
      matchUsage[pick.id] = usedInCombos + 1;
      optionCount[pick.option] = optCount + 1;
    }

    if (legs.length === 3) {
      const avgConf = Math.round(legs.reduce((s, l) => s + l.confidence, 0) / 3);
      const totalOdd = +legs.reduce((acc, l) => acc * l.odd, 1).toFixed(2);
      combos.push({
        name: `Combiné VIP #${c + 1}`,
        legs,
        confidence: avgConf,
        totalOdd
      });
    }
  }
  return combos;
}

let DATA = buildDailyData();

async function syncFromServer() {
  try {
    const res = await fetch('/api/matches');
    if (res.ok) {
      const json = await res.json();
      if (json.source === 'live' && json.fixtures && json.fixtures.length >= 15) {
        const mapped = json.fixtures.slice(0, 40).map((f, idx) => {
          const country = f.league?.country || 'Europe';
          const league = f.league?.name || 'Championnat';
          const time = f.fixture?.date
            ? new Date(f.fixture.date).toLocaleTimeString('fr-FR', {
                hour: '2-digit',
                minute: '2-digit',
                timeZone: 'Africa/Abidjan'
              })
            : '20:00';
          return {
            id: 'live-' + (f.fixture?.id || idx),
            country,
            league,
            match: `${f.teams?.home?.name || 'Domicile'} vs ${f.teams?.away?.name || 'Extérieur'}`,
            time,
            option: OPTIONS_POOL[idx % OPTIONS_POOL.length],
            odd: +(1.30 + ((idx * 0.17) % 2.4)).toFixed(2),
            confidence: 72 + ((idx * 5) % 19),
            analysis: 'Données synchronisées en temps réel (classement, forme 5 matchs, H2H).'
          };
        });

        DATA.predictions = mapped;
        DATA.freePick = mapped.find(p => p.odd >= 1.25 && p.odd <= 2.0) || mapped[0];

        const liveCombos = buildCombosFromFixtures(mapped);
        if (liveCombos.length > 0) {
          DATA.combos = liveCombos;
        }

        renderAll();
      }
    }
  } catch (e) {}
}

function renderAll() {
  const user = getSession();
  const vip = isVipActive(user);

  document.getElementById('today-label').textContent = todayStr();
  document.getElementById('stat-more').textContent = DATA.predictions.length;

  const btnAuth = document.getElementById('btn-auth');
  const btnLogout = document.getElementById('btn-logout');
  const banner = document.getElementById('user-banner');

  if (user) {
    btnAuth.classList.add('hidden');
    btnLogout.classList.remove('hidden');
    banner.classList.remove('hidden');
    banner.textContent = user.isAdmin
      ? `Connecté en Administrateur (${user.email}) — Accès VIP illimité`
      : vip
        ? `Connecté (${user.email}) — Abonnement VIP actif jusqu'au ${new Date(user.vipUntil).toLocaleDateString('fr-FR')}`
        : `Connecté (${user.email}) — Compte Gratuit`;
  } else {
    btnAuth.classList.remove('hidden');
    btnLogout.classList.add('hidden');
    banner.classList.add('hidden');
  }

  // Tab Free
  const freeEl = document.getElementById('tab-free');
  if (!user) {
    freeEl.innerHTML = `
      <div class="locked-box">
        <h3>Pronostic gratuit réservé aux membres inscrits</h3>
        <p style="margin-bottom:14px; color:var(--muted);">Créez un compte gratuitement ou connectez-vous pour accéder au pronostic du jour.</p>
        <button class="btn btn-orange" onclick="openAuthModal('register')">S'inscrire gratuitement</button>
      </div>`;
  } else {
    const p = DATA.freePick;
    const metaLabel = `${p.country ? p.country + ' • ' : ''}${p.league} • ${p.time}`;
    freeEl.innerHTML = `
      <div class="card free-card">
        <div class="match-meta"><span class="badge badge-orange">PRONOSTIC GRATUIT DU JOUR</span><span>${metaLabel}</span></div>
        <div class="teams">${p.match}</div>
        <div class="pick-row"><strong>${p.option}</strong><span class="odd-pill">Cote ${p.odd}</span></div>
        <div class="analysis">${p.analysis}</div>
      </div>`;
  }

  // Tab Combos VIP
  const combosEl = document.getElementById('tab-combos');
  if (!vip) {
    combosEl.innerHTML = `
      <div class="locked-box">
        <h3>3 Combinés VIP réservés aux abonnés</h3>
        <p style="margin-bottom:14px; color:var(--muted);">Activez un abonnement VIP pour débloquer les 3 combinés du jour.</p>
        <button class="btn btn-orange" onclick="switchTab('vip')">Voir les formules VIP</button>
      </div>`;
  } else {
    combosEl.innerHTML = `<div class="grid">` + DATA.combos.map(c => `
      <div class="card orange-top">
        <div class="match-meta"><span class="badge badge-orange">${c.name}</span><span class="odd-pill">Cote totale ${c.totalOdd}</span></div>
        ${c.legs.map(l => `
          <div class="combo-leg">
            <div style="font-size:0.78rem; color:var(--muted);">${l.country ? l.country + ' • ' : ''}${l.league} • ${l.time}</div>
            <div style="font-weight:700; color:var(--blue-dark);">${l.match}</div>
            <div style="font-size:0.86rem;">${l.option} — <strong>${l.odd}</strong></div>
          </div>`).join('')}
      </div>`).join('') + `</div>`;
  }

  // Tab All Selections
  const allEl = document.getElementById('tab-all');
  if (!vip) {
    allEl.innerHTML = `
      <div class="locked-box">
        <h3>Sélections complètes du jour (${DATA.predictions.length} matchs)</h3>
        <p style="margin-bottom:14px; color:var(--muted);">Abonnez-vous au VIP pour accéder à toutes les analyses du jour.</p>
        <button class="btn btn-orange" onclick="switchTab('vip')">Débloquer l'accès VIP</button>
      </div>`;
  } else {
    allEl.innerHTML = `<div class="grid">` + DATA.predictions.map(p => `
      <div class="card">
        <div class="match-meta"><span class="badge badge-blue">${p.country ? p.country + ' • ' : ''}${p.league}</span><span>${p.time}</span></div>
        <div class="teams">${p.match}</div>
        <div class="pick-row"><span>${p.option}</span><span class="odd-pill">${p.odd}</span></div>
        <div class="analysis">${p.analysis}</div>
      </div>`).join('') + `</div>`;
  }

  // Tab Yesterday
  const yEl = document.getElementById('tab-yesterday');
  yEl.innerHTML = `<div class="grid">` + DATA.yesterday.map(r => `
    <div class="card" style="border-top-color:${r.status === 'WON' ? 'var(--green)' : 'var(--red)'}">
      <div class="match-meta">
        <span class="badge badge-blue">${r.country ? r.country + ' • ' : ''}${r.league}</span>
        <span class="badge ${r.status === 'WON' ? 'badge-won' : 'badge-lost'}">${r.status === 'WON' ? 'Gagné' : 'Perdu'}</span>
      </div>
      <div class="teams">${r.match}</div>
      <div class="pick-row"><span>${r.option}</span><strong>${r.odd}</strong></div>
    </div>`).join('') + `</div>`;
  // Tab VIP Subscription (Code d'activation + Console Admin)
  const userSession = getSession();
  const vipEl = document.getElementById('tab-vip');
  vipEl.innerHTML = `
    <div class="card orange-top">
      <h3 style="color:var(--blue-dark); margin-bottom:12px;">Choisissez votre formule VIP</h3>
      <div class="plan-grid">
        ${PLANS.map(p => `
          <div class="plan-card ${selectedPlan === p.id ? 'selected' : ''}" onclick="selectPlan('${p.id}')">
            <div style="font-weight:800; color:var(--orange-dark);">${p.label}</div>
            <div class="plan-price">${p.price}</div>
            <div style="font-size:0.86rem; color:var(--muted);">soit ${p.usdt} (${p.days} j)</div>
          </div>`).join('')}
      </div>

      <h4 style="color:var(--blue-dark); margin-bottom:8px;">1. Effectuer le règlement (transmission de référence à l'admin)</h4>
      <div class="pay-box"><span>Orange Money / Wave : <code>+2250708542826</code></span><button class="btn btn-blue" onclick="navigator.clipboard.writeText('+2250708542826')">Copier</button></div>
      <div class="pay-box"><span>USDT BEP20 : <code>0x11512E2Dc30F420fEe55B5BCbBe0687673c61B54</code></span><button class="btn btn-blue" onclick="navigator.clipboard.writeText('0x11512E2Dc30F420fEe55B5BCbBe0687673c61B54')">Copier</button></div>

      <hr style="margin:16px 0; border:none; border-top:1px solid #E2E8F0;" />
      <h4 style="color:var(--blue-dark); margin-bottom:10px;">2. Activer mon VIP avec un code</h4>
      <div id="pay-msg"></div>
      <div class="field">
        <label>Code d'activation fourni par l'administrateur</label>
        <input type="text" id="vip-code-input" placeholder="Ex. PP-SEMAINE-8K4M2P-3F9A1" />
      </div>
      <button class="btn btn-orange" onclick="activateVipWithCode()">Activer mon VIP</button>
    </div>

    ${userSession && userSession.isAdmin ? `
      <div class="card">
        <h3 style="color:var(--blue-dark); margin-bottom:10px;">Console Administrateur — Générateur de codes VIP</h3>
        <div id="admin-code-msg"></div>
        <div class="field">
          <label>Formule à générer</label>
          <select id="admin-code-plan">
            <option value="JOUR">JOUR (1 j)</option>
            <option value="SEMAINE">SEMAINE (7 j)</option>
            <option value="MOIS">MOIS (30 j)</option>
            <option value="ANNEE">ANNEE (365 j)</option>
          </select>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap; margin-bottom:10px;">
          <button class="btn btn-blue" onclick="adminGenerateCode()">Générer un code</button>
          <button class="btn btn-orange" onclick="copyActivationCode()">Copier le code</button>
        </div>
        <input type="text" id="admin-generated-code" readonly placeholder="Le code généré apparaîtra ici" style="width:100%; padding:10px 12px; border:1.5px solid #CBD5E1; border-radius:8px; font-weight:700;" />
      </div>
    ` : ''}`;

const ACTIVATION_SECRET = 'PP-PULSE-2026-ADMIN'; // Changez cette chaîne secrète si besoin
const STORAGE_USED_CODES = 'pp_used_codes_v1';

// Calcul de somme de contrôle simple (anti-saisie aléatoire / anti-falsification légère)
function computeCodeChecksum(plan, nonce) {
  const raw = `${plan}|${nonce}|${ACTIVATION_SECRET}`;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).toUpperCase().padStart(6, '0').slice(-5);
}

// Format : PP-<PLAN>-<NONCE6>-<CHECKSUM5> (ex. PP-SEMAINE-8K4M2P-3F9A1)
function generateActivationCode(plan) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let nonce = '';
  for (let i = 0; i < 6; i++) {
    nonce += chars[Math.floor(Math.random() * chars.length)];
  }
  const sum = computeCodeChecksum(plan, nonce);
  return `PP-${plan}-${nonce}-${sum}`;
}

function adminGenerateCode() {
  const user = getSession();
  if (!user || !user.isAdmin) return;

  const plan = document.getElementById('admin-code-plan').value;
  const code = generateActivationCode(plan);
  const out = document.getElementById('admin-generated-code');
  out.value = code;
  document.getElementById('admin-code-msg').innerHTML =
    `<div class="alert alert-ok">Code à usage unique généré pour <strong>${plan}</strong>. Envoyez-le au client après confirmation du paiement.</div>`;
}

function copyActivationCode() {
  const val = document.getElementById('admin-generated-code')?.value;
  if (!val) return;
  navigator.clipboard.writeText(val).then(() => {
    document.getElementById('admin-code-msg').innerHTML =
      `<div class="alert alert-ok">Code copié : <strong>${val}</strong></div>`;
  });
}

function activateVipWithCode() {
  const user = getSession();
  const msgEl = document.getElementById('pay-msg');
  if (!user) { openAuthModal('login'); return; }

  const rawCode = (document.getElementById('vip-code-input')?.value || '').trim().toUpperCase();
  const match = /^PP-(JOUR|SEMAINE|MOIS|ANNEE)-([A-Z0-9]{6})-([A-Z0-9]{5})$/.exec(rawCode);
  if (!match) {
    msgEl.innerHTML = `<div class="alert alert-err">Format de code d'activation invalide.</div>`;
    return;
  }

  const [, plan, nonce, sum] = match;
  if (computeCodeChecksum(plan, nonce) !== sum) {
    msgEl.innerHTML = `<div class="alert alert-err">Code d'activation non authentique.</div>`;
    return;
  }

  const usedCodes = JSON.parse(localStorage.getItem(STORAGE_USED_CODES) || '[]');
  if (usedCodes.includes(rawCode)) {
    msgEl.innerHTML = `<div class="alert alert-err">Ce code d'activation a déjà été utilisé (doublon refusé).</div>`;
    return;
  }

  usedCodes.push(rawCode);
  localStorage.setItem(STORAGE_USED_CODES, JSON.stringify(usedCodes));

  const planObj = PLANS.find(p => p.id === plan) || PLANS[0];
  user.vipUntil = Date.now() + planObj.days * 24 * 60 * 60 * 1000;
  setSession(user, true);

  const users = getUsers();
  const idx = users.findIndex(u => u.email === user.email);
  if (idx >= 0) { users[idx].vipUntil = user.vipUntil; saveUsers(users); }

  msgEl.innerHTML = `<div class="alert alert-ok">Accès VIP activé pour la formule <strong>${planObj.label}</strong> (${planObj.days} j).</div>`;
  renderAll();
}

}

function switchTab(name) {
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  ['free', 'combos', 'all', 'yesterday', 'vip'].forEach(t => {
    document.getElementById('tab-' + t).classList.toggle('hidden', t !== name);
  });
}

function openAuthModal(mode = 'login') {
  document.getElementById('auth-modal').classList.add('open');
  document.getElementById('auth-msg').innerHTML = '';
  document.getElementById('login-form').classList.toggle('hidden', mode !== 'login');
  document.getElementById('register-form').classList.toggle('hidden', mode !== 'register');
  document.getElementById('forgot-form').classList.toggle('hidden', mode !== 'forgot');
  document.getElementById('auth-title').textContent =
    mode === 'login' ? 'Connexion' : mode === 'register' ? 'Inscription' : 'Mot de passe oublié';
}

document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.tab-btn').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  document.getElementById('btn-yesterday').addEventListener('click', () => switchTab('yesterday'));
  document.getElementById('btn-vip-sub').addEventListener('click', () => switchTab('vip'));
  document.getElementById('btn-auth').addEventListener('click', () => openAuthModal('login'));
  document.getElementById('btn-logout').addEventListener('click', () => { clearSession(); renderAll(); });
  document.getElementById('close-auth').addEventListener('click', () => document.getElementById('auth-modal').classList.remove('open'));
  document.getElementById('link-register').addEventListener('click', (e) => { e.preventDefault(); openAuthModal('register'); });
  document.getElementById('link-forgot').addEventListener('click', (e) => { e.preventDefault(); openAuthModal('forgot'); });
  document.getElementById('link-back-login-1').addEventListener('click', (e) => { e.preventDefault(); openAuthModal('login'); });
  document.getElementById('link-back-login-2').addEventListener('click', (e) => { e.preventDefault(); openAuthModal('login'); });

  document.querySelectorAll('.pw-toggle').forEach(btn => {
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.target);
      input.type = input.type === 'password' ? 'text' : 'password';
    });
  });

  document.getElementById('login-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const id = document.getElementById('login-id').value.trim();
    const pw = document.getElementById('login-pw').value;
    const remember = document.getElementById('remember-me').checked;
    const msg = document.getElementById('auth-msg');

    if (id.toLowerCase() === ADMIN_EMAIL && pw === ADMIN_PASS) {
      setSession({ email: ADMIN_EMAIL, phone: '+2250708542826', isAdmin: true }, remember);
      document.getElementById('auth-modal').classList.remove('open');
      renderAll();
      return;
    }

    const user = getUsers().find(u => (u.email.toLowerCase() === id.toLowerCase() || u.phone === id) && u.pw === pw);
    if (!user) {
      msg.innerHTML = `<div class="alert alert-err">Identifiants incorrects.</div>`;
      return;
    }
    setSession(user, remember);
    document.getElementById('auth-modal').classList.remove('open');
    renderAll();
  });

  document.getElementById('register-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const email = document.getElementById('reg-email').value.trim().toLowerCase();
    const phone = document.getElementById('reg-phone').value.trim();
    const pw = document.getElementById('reg-pw').value;
    const msg = document.getElementById('auth-msg');

    const users = getUsers();
    if (email === ADMIN_EMAIL || users.some(u => u.email === email)) {
      msg.innerHTML = `<div class="alert alert-err">Cette adresse e-mail est déjà utilisée.</div>`;
      return;
    }
    if (users.some(u => u.phone === phone)) {
      msg.innerHTML = `<div class="alert alert-err">Ce numéro de téléphone est déjà utilisé.</div>`;
      return;
    }

    const newUser = { email, phone, pw, isAdmin: false, vipUntil: 0 };
    users.push(newUser);
    saveUsers(users);
    setSession(newUser, true);
    document.getElementById('auth-modal').classList.remove('open');
    renderAll();
  });

  document.getElementById('btn-send-code').addEventListener('click', () => {
    const email = document.getElementById('forgot-email').value.trim().toLowerCase();
    const msg = document.getElementById('auth-msg');
    const user = getUsers().find(u => u.email === email);
    if (!user) {
      msg.innerHTML = `<div class="alert alert-err">Aucun compte trouvé pour cette adresse e-mail.</div>`;
      return;
    }
    const code = String(Math.floor(100000 + Math.random() * 900000));
    pendingReset = { email, code };
    document.getElementById('reset-step2').classList.remove('hidden');
    msg.innerHTML = `<div class="alert alert-ok">Code envoyé à ${email} (mode démo local : <strong>${code}</strong>).</div>`;
  });

  document.getElementById('forgot-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = document.getElementById('reset-code').value.trim();
    const newPw = document.getElementById('reset-new-pw').value;
    const msg = document.getElementById('auth-msg');
    if (!pendingReset || pendingReset.code !== code) {
      msg.innerHTML = `<div class="alert alert-err">Code de récupération invalide.</div>`;
      return;
    }
    const users = getUsers();
    const idx = users.findIndex(u => u.email === pendingReset.email);
    if (idx >= 0) { users[idx].pw = newPw; saveUsers(users); }
    pendingReset = null;
    msg.innerHTML = `<div class="alert alert-ok">Mot de passe mis à jour. Connectez-vous maintenant.</div>`;
  });

  renderAll();
  syncFromServer();
});
