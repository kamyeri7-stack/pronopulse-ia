/* PronoPulse-IA — app.js (architecture d'origine + correctif complet sur les combinés VIP) */
(() => {
  "use strict";

  const ADMIN_WHATSAPP = "2250708542826";
  const STORAGE_KEYS = {
    session: "pronopulse_session_v2",
    vipCode: "pronopulse_vip_code_v2",
    dateFilter: "pronopulse_date_v2"
  };

  const state = {
    matches: [],
    vipCombos: [],
    loading: false,
    error: null,
    isVip: false,
    lastMeta: null
  };

  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

  function todayISO() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function escapeHTML(str = "") {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /* =========================================================================
     1. FORME CONTEXTUELLE (DOMICILE / EXTÉRIEUR) & ANTI-BIAIS
     ========================================================================= */

  function parseFormString(form) {
    if (Array.isArray(form)) {
      return form
        .map((x) => String(x).toUpperCase())
        .filter((c) => ["W", "D", "L", "V", "N"].includes(c))
        .map((c) => (c === "V" ? "W" : c === "N" ? "D" : c));
    }
    if (!form) return [];
    const cleaned = String(form)
      .toUpperCase()
      .replace(/V/g, "W")
      .replace(/N/g, "D")
      .replace(/[^WDL]/g, "");
    return cleaned.slice(-5).split("");
  }

  function formScore(formStr, fallback = null) {
    const seq = parseFormString(formStr);
    if (!seq.length) return fallback;
    const weights = [0.4, 0.55, 0.7, 0.85, 1.0];
    let num = 0;
    let den = 0;
    seq.forEach((ch, idx) => {
      const w = weights[idx] ?? 1.0;
      const pts = ch === "W" ? 3 : ch === "D" ? 1 : 0;
      num += pts * w;
      den += w;
    });
    return Number((num / den).toFixed(2));
  }

  function formatFormBadge(formStr) {
    const seq = parseFormString(formStr);
    return seq.length ? seq.join(" ") : "N/A";
  }

  function computeDataCompleteness(m) {
    let score = 0;
    if (parseFormString(m.homeForm).length) score += 0.25;
    if (parseFormString(m.awayForm).length) score += 0.25;
    if (parseFormString(m.homeHomeForm || m.homeForm).length) score += 0.1;
    if (parseFormString(m.awayAwayForm || m.awayForm).length) score += 0.1;
    if (Number.isFinite(Number(m.homeRank)) && Number.isFinite(Number(m.awayRank))) score += 0.15;
    if (m.injuriesKnown === true || (m.homeInjuries !== null && m.homeInjuries !== undefined)) score += 0.15;
    return Number(clamp(score, 0.2, 1).toFixed(2));
  }

  function analyzeMatch(raw) {
    const home = raw.home || raw.homeTeam || raw.teamHome || "Équipe Domicile";
    const away = raw.away || raw.awayTeam || raw.teamAway || "Équipe Extérieur";

    const homeForm = raw.homeForm ?? raw.formHome ?? "";
    const awayForm = raw.awayForm ?? raw.formAway ?? "";
    const homeHomeForm = raw.homeHomeForm ?? homeForm;
    const awayAwayForm = raw.awayAwayForm ?? awayForm;

    const homeGlobal = formScore(homeForm, null);
    const awayGlobal = formScore(awayForm, null);
    const homeCtx = formScore(homeHomeForm, homeGlobal);
    const awayCtx = formScore(awayAwayForm, awayGlobal);

    const hasHomeForm = homeGlobal !== null;
    const hasAwayForm = awayGlobal !== null;

    const homeRank = Number.isFinite(Number(raw.homeRank)) ? Number(raw.homeRank) : null;
    const awayRank = Number.isFinite(Number(raw.awayRank)) ? Number(raw.awayRank) : null;

    const injuriesKnown =
      raw.injuriesKnown === true ||
      (raw.homeInjuries !== null && raw.homeInjuries !== undefined && raw.homeInjuries !== "N/C") ||
      (raw.awayInjuries !== null && raw.awayInjuries !== undefined && raw.awayInjuries !== "N/C");

    const homeInj = injuriesKnown ? Number(raw.homeInjuries || 0) : null;
    const awayInj = injuriesKnown ? Number(raw.awayInjuries || 0) : null;
    const h2hDiff = Number.isFinite(Number(raw.h2hDiff)) ? clamp(Number(raw.h2hDiff), -1, 1) : 0;

    const hEff =
      (homeCtx ?? 1.25) * 0.6 +
      (homeGlobal ?? 1.25) * 0.4 -
      (homeInj ? Math.min(homeInj, 5) * 0.08 : 0);
    const aEff =
      (awayCtx ?? 1.25) * 0.6 +
      (awayGlobal ?? 1.25) * 0.4 -
      (awayInj ? Math.min(awayInj, 5) * 0.08 : 0);

    const rankEdge =
      homeRank !== null && awayRank !== null ? clamp((awayRank - homeRank) * 0.045, -0.75, 0.75) : 0;

    const homeAdvantage = hasHomeForm && hasAwayForm ? 0.14 : 0.06;
    const edge = (hEff - aEff) * 0.55 + rankEdge + h2hDiff * 0.18 + homeAdvantage;

    const eH = Math.exp(clamp(edge, -1.7, 1.7));
    const eA = Math.exp(clamp(-edge, -1.7, 1.7));
    const eD = Math.exp(0.32 - Math.abs(edge) * 0.85);
    const sum = eH + eD + eA;

    const pHome = eH / sum;
    const pDraw = eD / sum;
    const pAway = eA / sum;

    const xgHome = Number.isFinite(Number(raw.xgHome))
      ? Number(raw.xgHome)
      : Number(clamp(1.15 + (hEff - 1.35) * 0.35 - (aEff - 1.35) * 0.18 + 0.1, 0.55, 2.8).toFixed(2));
    const xgAway = Number.isFinite(Number(raw.xgAway))
      ? Number(raw.xgAway)
      : Number(clamp(1.1 + (aEff - 1.35) * 0.35 - (hEff - 1.35) * 0.18, 0.5, 2.8).toFixed(2));
    const xgTotal = Number((xgHome + xgAway).toFixed(2));

    const candidates = [
      { code: "2", label: `Victoire de ${away}`, prob: pAway, odds: clamp(1 / Math.max(pAway, 0.28), 1.3, 3.2) },
      { code: "X2", label: `Nul ou ${away}`, prob: pAway + pDraw, odds: clamp(1 / Math.max(pAway + pDraw, 0.42), 1.22, 2.2) },
      { code: "1X", label: `${home} ou Nul`, prob: pHome + pDraw, odds: clamp(1 / Math.max(pHome + pDraw, 0.42), 1.22, 2.2) },
      {
        code: "O25",
        label: "Plus de 2.5 buts",
        prob: clamp(0.5 + (xgTotal - 2.5) * 0.2, 0.35, 0.78),
        odds: clamp(xgTotal >= 2.75 ? 1.72 : 2.05, 1.45, 2.6)
      },
      {
        code: "U35",
        label: "Moins de 3.5 buts",
        prob: clamp(0.58 + (2.4 - xgTotal) * 0.16, 0.4, 0.82),
        odds: clamp(xgTotal <= 2.2 ? 1.52 : 1.78, 1.32, 2.2)
      }
    ];

    if (pHome - pAway >= 0.16 && hEff > aEff + 0.15 && hasHomeForm) {
      candidates.unshift({
        code: "1",
        label: `Victoire de ${home}`,
        prob: pHome,
        odds: clamp(1 / Math.max(pHome, 0.28), 1.3, 3.1)
      });
    }

    const best = [...candidates].sort((a, b) => b.prob - a.prob)[0];
    const completeness = computeDataCompleteness({
      ...raw,
      homeForm,
      awayForm,
      homeHomeForm,
      awayAwayForm,
      homeRank,
      awayRank,
      injuriesKnown,
      homeInjuries: homeInj
    });

    const maxConf = completeness < 0.5 ? 64 : completeness < 0.75 ? 74 : 88;
    const confidence = Math.min(Math.round(clamp(best.prob * 100, 52, 88)), maxConf);

    const apiOdds = Number(raw.odds);
    const odds =
      Number.isFinite(apiOdds) && apiOdds >= 1.15
        ? Number(apiOdds.toFixed(2))
        : Number(best.odds.toFixed(2));

    return {
      id: raw.id || `${home}-${away}-${raw.time || ""}`,
      league: raw.league || "Compétition",
      country: raw.country || "",
      time: raw.time || "--:--",
      date: raw.date || todayISO(),
      home,
      away,
      homeRank,
      awayRank,
      hEff,
      aEff,
      homeFormText: formatFormBadge(homeForm),
      awayFormText: formatFormBadge(awayForm),
      injuriesText: injuriesKnown ? `${homeInj} / ${awayInj}` : "N/C",
      completeness,
      isPartialData: completeness < 0.65,
      xgTotal,
      probabilities: {
        home: Math.round(pHome * 100),
        draw: Math.round(pDraw * 100),
        away: Math.round(pAway * 100)
      },
      candidates,
      marketCode: best.code,
      marketLabel: best.label,
      confidence,
      odds,
      comboIndex: null
    };
  }

  /* =========================================================================
     2. CORRECTIF COMPLET APPLIQUÉ AUX MATCHS DES 3 COMBINÉS VIP
     ========================================================================= */

  function selectLegMarketForCombo(match, usedMarketsInCombo, comboIndex) {
    const ordered = [...match.candidates].sort((a, b) => b.prob - a.prob);
    const maxConf = match.completeness < 0.5 ? 64 : match.completeness < 0.75 ? 74 : 88;

    for (const cand of ordered) {
      const count = usedMarketsInCombo.get(cand.code) || 0;
      if (count >= 2) continue;
      if (cand.code === "1" && match.aEff > match.hEff) continue;
      if (comboIndex === 0 && cand.code === "1" && count >= 1) continue;

      const conf = Math.min(Math.round(clamp(cand.prob * 100, 52, 88)), maxConf);
      const legOdds = Number(clamp(cand.odds || match.odds, 1.25, 3.2).toFixed(2));

      return {
        ...match,
        marketCode: cand.code,
        marketLabel: cand.label,
        confidence: conf,
        odds: legOdds,
        comboIndex: comboIndex + 1
      };
    }

    const fallbackCand = ordered.find((c) => c.code !== "1" || match.aEff <= match.hEff) || ordered[0];
    const conf = Math.min(Math.round(clamp(fallbackCand.prob * 100, 52, 88)), maxConf);
    return {
      ...match,
      marketCode: fallbackCand.code,
      marketLabel: fallbackCand.label,
      confidence: conf,
      odds: Number(clamp(fallbackCand.odds || match.odds, 1.25, 3.2).toFixed(2)),
      comboIndex: comboIndex + 1
    };
  }

  function buildVipCombos(matches) {
    const sorted = [...matches].sort((a, b) => b.confidence - a.confidence);
    const usedMatchIds = new Set();
    const combos = [];
    const correctedById = new Map();

    for (let c = 0; c < 3; c++) {
      const legs = [];
      const marketCounts = new Map();

      for (const m of sorted) {
        if (legs.length >= 3) break;
        if (usedMatchIds.has(m.id)) continue;

        const correctedLeg = selectLegMarketForCombo(m, marketCounts, c);
        legs.push(correctedLeg);
        usedMatchIds.add(m.id);
        correctedById.set(m.id, correctedLeg);
        marketCounts.set(correctedLeg.marketCode, (marketCounts.get(correctedLeg.marketCode) || 0) + 1);
      }

      if (legs.length) {
        const totalOdds = Number(legs.reduce((acc, x) => acc * x.odds, 1).toFixed(2));
        const avgConf = Math.round(legs.reduce((acc, x) => acc + x.confidence, 0) / legs.length);
        combos.push({
          index: c + 1,
          legs,
          totalOdds,
          avgConf,
          hasPartialData: legs.some((x) => x.isPartialData)
        });
      }
    }

    // Correctif manquant : synchronise chaque match VIP corrigé dans la liste globale
    const syncedMatches = matches.map((m) => correctedById.get(m.id) || m);
    return { combos, syncedMatches };
  }

  /* =========================================================================
     3. CHARGEMENT API & RENDU
     ========================================================================= */

  async function fetchMatches() {
    state.loading = true;
    state.error = null;
    render();

    const targetDate = localStorage.getItem(STORAGE_KEYS.dateFilter) || todayISO();

    try {
      const res = await fetch(`/api/matches?date=${encodeURIComponent(targetDate)}`, {
        headers: { Accept: "application/json" }
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = await res.json();

      const list = Array.isArray(payload)
        ? payload
        : Array.isArray(payload.matches)
          ? payload.matches
          : Array.isArray(payload.response)
            ? payload.response
            : [];

      state.lastMeta = payload.meta || { source: payload.source || "api" };
      const analyzed = list.map(analyzeMatch);
      const { combos, syncedMatches } = buildVipCombos(analyzed);

      state.matches = syncedMatches;
      state.vipCombos = combos;

      if (!state.matches.length) {
        state.error = "Aucun match retourné par l'API pour cette date.";
      }
    } catch (err) {
      state.error = `Synchronisation API indisponible (${err.message}).`;
      state.matches = [];
      state.vipCombos = [];
    } finally {
      state.loading = false;
      render();
    }
  }

  function matchCardHTML(m) {
    const dataTag = m.isPartialData
      ? `<span class="badge badge-warn">Données partielles</span>`
      : `<span class="badge badge-ok">Forme vérifiée</span>`;
    const rankInfo = m.homeRank && m.awayRank ? ` · Clas. ${m.homeRank}e vs ${m.awayRank}e` : "";
    const comboTag = m.comboIndex ? `<span class="badge badge-vip">VIP #${m.comboIndex}</span>` : "";

    return `
      <article class="match-card" data-match-id="${escapeHTML(m.id)}">
        <div class="match-meta">
          <span>${escapeHTML(m.league)}${escapeHTML(rankInfo)}</span>
          <span>${escapeHTML(m.time)}</span>
        </div>
        <div class="match-teams">
          <strong>${escapeHTML(m.home)}</strong> vs <strong>${escapeHTML(m.away)}</strong>
        </div>
        <div class="match-pick">
          <span class="pick-label">${escapeHTML(m.marketLabel)} (${escapeHTML(m.marketCode)})</span>
          <span class="pick-odds">Cote ${m.odds.toFixed(2)} · Confiance ${m.confidence}%</span>
        </div>
        <div class="match-stats">
          <span>Forme: ${escapeHTML(m.homeFormText)} / ${escapeHTML(m.awayFormText)}</span>
          <span>Blessures: ${escapeHTML(m.injuriesText)}</span>
          <span>xG: ${m.xgTotal.toFixed(2)}</span>
          <span>1X2: ${m.probabilities.home}% / ${m.probabilities.draw}% / ${m.probabilities.away}%</span>
          ${comboTag}
          ${dataTag}
        </div>
      </article>
    `;
  }

  function render() {
    const freeEl = document.querySelector("#free-pick, [data-section='free-pick']");
    const combosEl = document.querySelector("#vip-combos, [data-section='vip-combos']");
    const dailyEl = document.querySelector("#daily-picks, [data-section='daily-picks']");
    const statusEl = document.querySelector("#sync-status, [data-section='sync-status']");

    if (statusEl) {
      if (state.loading) {
        statusEl.textContent = "Analyse des formes domicile/extérieur en cours...";
      } else if (state.error) {
        statusEl.textContent = state.error;
      } else {
        const partialCount = state.matches.filter((m) => m.isPartialData).length;
        statusEl.textContent = `${state.matches.length} matchs analysés (${partialCount} avec données partielles).`;
      }
    }

    if (freeEl && state.matches.length) {
      const best = [...state.matches].sort((a, b) => b.confidence - a.confidence)[0];
      freeEl.innerHTML = matchCardHTML(best);
    }

    if (combosEl) {
      if (!state.isVip) {
        combosEl.innerHTML = `<div class="vip-lock">Activez votre code VIP pour débloquer les 3 combinés corrigés.</div>`;
      } else {
        combosEl.innerHTML = state.vipCombos
          .map(
            (c) => `
            <div class="combo-card">
              <div class="combo-header">
                <strong>Combiné VIP #${c.index}</strong>
                <span>Cote totale ${c.totalOdds.toFixed(2)} · Moy. ${c.avgConf}%${c.hasPartialData ? " · Données partielles" : ""}</span>
              </div>
              ${c.legs.map(matchCardHTML).join("")}
            </div>
          `
          )
          .join("");
      }
    }

    if (dailyEl) {
      dailyEl.innerHTML = state.matches.map(matchCardHTML).join("");
    }
  }

  /* =========================================================================
     4. ACTIVATION VIP & CONTACT ADMIN WHATSAPP
     ========================================================================= */

  async function activateVipCode(code) {
    const clean = String(code || "").trim();
    if (!clean) return;
    try {
      const res = await fetch("/api/activate-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: clean })
      });
      const data = await res.json();
      if (res.ok && data.valid) {
        state.isVip = true;
        localStorage.setItem(STORAGE_KEYS.vipCode, clean);
        const { combos, syncedMatches } = buildVipCombos(state.matches);
        state.matches = syncedMatches;
        state.vipCombos = combos;
        render();
        return;
      }
    } catch (_) {
      // Fallback silencieux
    }
    alert("Code VIP invalide ou expiré. Contactez l'admin sur WhatsApp.");
  }

  function bindEvents() {
    const refreshBtn = document.querySelector("#refresh-matches, [data-action='refresh']");
    if (refreshBtn) refreshBtn.addEventListener("click", fetchMatches);

    const vipForm = document.querySelector("#vip-code-form");
    if (vipForm) {
      vipForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const input = vipForm.querySelector("input[name='code'], input");
        if (input) activateVipCode(input.value);
      });
    }

    document.querySelectorAll("[data-admin-whatsapp]").forEach((el) => {
      el.setAttribute("href", `https://wa.me/${ADMIN_WHATSAPP}`);
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    state.isVip = Boolean(localStorage.getItem(STORAGE_KEYS.vipCode));
    bindEvents();
    fetchMatches();
  });
})();
