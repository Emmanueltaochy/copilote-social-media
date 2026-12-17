/*
 * Publicités Meta (relevées par Metricool) et publications : les règles.
 *
 * Fonctions pures, sans base ni réseau, vérifiées par scripts/test-pubs.mjs
 * sur de fausses données :
 *   - lecture des lignes de l'API (plusieurs formes possibles) ;
 *   - cumul d'une pub sur ses jours ;
 *   - proposition de la publication d'origine d'une pub ;
 *   - total organique + payé, sans additionner deux portées uniques.
 *
 * Aucun chiffre inventé : une donnée absente reste `null` et s'affiche « — ».
 */

/* ---------------------------------------------------------- lecture API -- */

/** Une pub, un jour (ou une période quand l'API ne donne pas le détail par jour). */
export type AdDay = {
  adId: string;
  adName: string | null;
  campaignId: string | null;
  campaignName: string | null;
  adGroupId: string | null;
  adGroupName: string | null;
  imageUrl: string | null;
  boostId: string | null;
  currency: string | null;
  /** « AAAA-MM-JJ », ou null si la ligne couvre toute la période demandée. */
  day: string | null;
  spendCents: number;
  impressions: number;
  reach: number;
  clicks: number;
  /** Résultats déclarés par Meta (conversions, prospects…) ; null si Meta ne dit rien. */
  results: number | null;
  resultsLabel: string | null;
  /** Actions Meta, par nom sans le préfixe « action. » (post_engagement, comment…). */
  actions: Record<string, number>;
};

type Raw = Record<string, unknown>;

const s = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);
const n = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return null;
};

/** « 20261213 », « 2026-12-13 », « 2026-12-13T00:00:00 » → « 2026-12-13 ». */
export function dayOf(v: unknown): string | null {
  const t = s(v);
  if (!t) return null;
  const a = t.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (a) return `${a[1]}-${a[2]}-${a[3]}`;
  const b = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return b ? `${b[1]}-${b[2]}-${b[3]}` : null;
}

/** Le nom d'une métrique, ramené à une clé connue. */
function cle(k: string): string {
  const c = k.trim();
  const l = c.toLowerCase();
  if (l === "cost" || l === "spent" || l === "spend" || l === "amountspent") return "spend";
  if (l === "impressions") return "impressions";
  if (l === "reach") return "reach";
  if (l === "clicks") return "clicks";
  if (l === "conversions") return "conversions";
  if (l === "results") return "results";
  if (l.startsWith("action.")) return "action:" + c.slice(7);
  return c;
}

type Valeurs = Map<string, number>;

function ajoute(m: Valeurs, k: string, v: number | null) {
  if (v == null) return;
  const c = cle(k);
  m.set(c, (m.get(c) ?? 0) + v);
}

function versJour(base: Raw, day: string | null, vals: Valeurs, actionsTotales: Record<string, number>): AdDay | null {
  const adId = s(base.adId) ?? s(base.id);
  if (!adId) return null;
  const actions: Record<string, number> = { ...actionsTotales };
  for (const [k, v] of vals) if (k.startsWith("action:")) actions[k.slice(7)] = (actions[k.slice(7)] ?? 0) + v;
  const results = vals.get("results") ?? n(base.results);
  const conversions = vals.get("conversions") ?? n(base.conversions);
  const res = results != null && results > 0 ? results : conversions != null && conversions > 0 ? conversions : results ?? conversions;
  return {
    adId,
    adName: s(base.adName) ?? s(base.name),
    campaignId: s(base.campaignId) ?? s(base.providerCampaignId),
    campaignName: s(base.campaignName),
    adGroupId: s(base.adGroupId) ?? s(base.adgroupId),
    adGroupName: s(base.adgroupName) ?? s(base.adGroupName),
    imageUrl: s(base.imageUrl),
    boostId: s(base.boostId),
    currency: s(base.currency),
    day,
    spendCents: Math.round((vals.get("spend") ?? 0) * 100),
    impressions: Math.round(vals.get("impressions") ?? 0),
    reach: Math.round(vals.get("reach") ?? 0),
    clicks: Math.round(vals.get("clicks") ?? 0),
    results: res == null ? null : Math.round(res),
    resultsLabel: s(base.resultsLabel),
    actions,
  };
}

const METRIQUES_A_PLAT = ["Cost", "cost", "spent", "spend", "Impressions", "impressions", "Reach", "reach", "Clicks", "clicks", "Conversions", "conversions"];

/**
 * Les lignes de /datastudio/fbads/ads, quelle que soit leur forme :
 *  a) une ligne par pub et par jour, métriques à plat (« date », « Cost »…) ;
 *  b) une ligne par pub, `metrics` = { jour: { métrique: valeur } } ;
 *  c) une ligne par pub, `metrics` = { métrique: { jour: valeur } }.
 * Les actions (`actions`) sont des totaux de la ligne.
 */
export function normalizeAdRows(raw: unknown): AdDay[] {
  const rows = Array.isArray(raw) ? raw : raw && typeof raw === "object" && Array.isArray((raw as Raw).data) ? ((raw as Raw).data as unknown[]) : [];
  const out: AdDay[] = [];
  for (const r of rows) {
    if (!r || typeof r !== "object") continue;
    const row = r as Raw;
    const actionsTotales: Record<string, number> = {};
    if (row.actions && typeof row.actions === "object") {
      for (const [k, v] of Object.entries(row.actions as Raw)) {
        const x = n(v);
        if (x != null) actionsTotales[k.replace(/^action\./, "")] = x;
      }
    }
    const metrics = row.metrics && typeof row.metrics === "object" ? (row.metrics as Raw) : null;
    const entrees = metrics ? Object.entries(metrics) : [];
    const imbrique = entrees.length > 0 && entrees.every(([, v]) => v && typeof v === "object");
    if (imbrique) {
      const parJour = entrees.every(([k]) => dayOf(k) && /^\d/.test(k));
      const jours = new Map<string, Valeurs>();
      for (const [k, v] of entrees) {
        for (const [k2, v2] of Object.entries(v as Raw)) {
          const jour = parJour ? dayOf(k)! : dayOf(k2);
          const metrique = parJour ? k2 : k;
          if (!jour) continue;
          const m = jours.get(jour) ?? new Map();
          ajoute(m, metrique, n(v2));
          jours.set(jour, m);
        }
      }
      const tri = [...jours.keys()].sort();
      tri.forEach((j, i) => {
        // Les actions totales ne se répartissent pas : on les garde sur le dernier jour.
        const d = versJour(row, j, jours.get(j)!, i === tri.length - 1 ? actionsTotales : {});
        if (d) out.push(d);
      });
      continue;
    }
    const vals: Valeurs = new Map();
    for (const k of METRIQUES_A_PLAT) if (k in row) ajoute(vals, k, n(row[k]));
    for (const [k, v] of entrees) ajoute(vals, k, n(v));
    for (const [k, v] of Object.entries(row)) if (k.startsWith("action.")) ajoute(vals, k, n(v));
    const d = versJour(row, dayOf(row.date ?? row.day), vals, actionsTotales);
    if (d) out.push(d);
  }
  return out;
}

/* ------------------------------------------------------- cumul d'une pub -- */

/** Interactions payées : réactions + commentaires + partages + enregistrements. Null si Meta n'en dit rien. */
export function paidInteractions(actions: Record<string, number>): number | null {
  const parts = ["post_reaction", "comment", "post", "onsite_conversion.post_save"].map((k) => actions[k]);
  if (parts.every((p) => p == null)) return null;
  return Math.round(parts.reduce<number>((t, p) => t + (p ?? 0), 0));
}

export type AdTotals = {
  adId: string;
  adName: string | null;
  campaignId: string | null;
  campaignName: string | null;
  adGroupId: string | null;
  adGroupName: string | null;
  imageUrl: string | null;
  boostId: string | null;
  currency: string | null;
  firstDay: string | null;
  lastDay: string | null;
  spendCents: number;
  impressions: number;
  /** Portée exacte sur la période, seulement quand l'API la donne d'un bloc. */
  reach: number | null;
  /** Somme des portées quotidiennes : un plafond (une personne revue un autre jour compte deux fois). */
  reachDaysSum: number;
  /** Plus forte portée d'un jour : un plancher. */
  reachDaysMax: number;
  clicks: number;
  results: number | null;
  resultsLabel: string | null;
  interactions: number | null;
  postEngagement: number | null;
  actions: Record<string, number>;
};

/** Regroupe les jours de chaque pub. */
export function aggregateAds(days: AdDay[]): AdTotals[] {
  const by = new Map<string, AdDay[]>();
  for (const d of days) by.set(d.adId, [...(by.get(d.adId) ?? []), d]);
  return [...by.values()].map((list) => {
    const dated = list.filter((d) => d.day).map((d) => d.day!).sort();
    const last = list[list.length - 1];
    const pick = <K extends keyof AdDay>(k: K) => list.map((d) => d[k]).find((v) => v != null) ?? null;
    const actions: Record<string, number> = {};
    for (const d of list) for (const [k, v] of Object.entries(d.actions)) actions[k] = (actions[k] ?? 0) + v;
    const resultsList = list.map((d) => d.results).filter((r): r is number => r != null);
    const periode = list.length === 1 && !list[0].day;
    return {
      adId: last.adId,
      adName: pick("adName") as string | null,
      campaignId: pick("campaignId") as string | null,
      campaignName: pick("campaignName") as string | null,
      adGroupId: pick("adGroupId") as string | null,
      adGroupName: pick("adGroupName") as string | null,
      imageUrl: pick("imageUrl") as string | null,
      boostId: pick("boostId") as string | null,
      currency: pick("currency") as string | null,
      firstDay: dated[0] ?? null,
      lastDay: dated[dated.length - 1] ?? null,
      spendCents: list.reduce((t, d) => t + d.spendCents, 0),
      impressions: list.reduce((t, d) => t + d.impressions, 0),
      reach: periode ? list[0].reach : list.length === 1 ? list[0].reach : null,
      reachDaysSum: list.reduce((t, d) => t + d.reach, 0),
      reachDaysMax: list.reduce((m, d) => Math.max(m, d.reach), 0),
      clicks: list.reduce((t, d) => t + d.clicks, 0),
      results: resultsList.length ? resultsList.reduce((t, r) => t + r, 0) : null,
      resultsLabel: pick("resultsLabel") as string | null,
      interactions: paidInteractions(actions),
      postEngagement: actions.post_engagement != null ? Math.round(actions.post_engagement) : null,
      actions,
    };
  });
}

/* --------------------------------------------- pub ↔ publication d'origine -- */

export type CandidatePost = {
  id: string; // « réseau:identifiant »
  network: string;
  publishedAt: Date;
  text: string | null;
  imageUrl: string | null;
  /** Empreinte visuelle (dHash 64 bits, hexadécimal), si calculée. */
  imageHash?: string | null;
};

export type AdForMatch = {
  adName: string | null;
  boostId: string | null;
  firstDay: string | null;
  imageUrl: string | null;
  imageHash?: string | null;
};

export type Suggestion = { postId: string; score: number; reason: string; certain: boolean };

/** Distance de Hamming entre deux empreintes hexadécimales de même longueur. */
export function hamming(a: string, b: string): number {
  if (a.length !== b.length) return 64;
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x) {
      d += x & 1;
      x >>= 1;
    }
  }
  return d;
}

const plain = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/#[\p{L}\p{N}_]+/gu, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Mots du nom de la pub (3 lettres et plus, hors mots vides et noms techniques) retrouvés dans le texte. */
export function nameOverlap(adName: string | null, text: string | null): number {
  if (!adName || !text) return 0;
  const vides = new Set(["les", "des", "une", "pour", "avec", "dans", "sur", "pub", "post", "copie", "copy", "nouvelle", "publicite", "annonce", "campagne", "trafic", "notoriete"]);
  const mots = [...new Set(plain(adName).split(" ").filter((m) => m.length >= 3 && !vides.has(m) && !/^\d+$/.test(m)))];
  if (!mots.length) return 0;
  const corps = ` ${plain(text)} `;
  const trouves = mots.filter((m) => corps.includes(` ${m}`)).length;
  return trouves / mots.length;
}

const DAY = 86_400_000;
export const SEUIL_PROPOSITION = 35;

/**
 * La publication la plus probable pour une pub.
 *  1. `boostId` égal à l'identifiant de la publication : certain (pub « booster »).
 *  2. Sinon un score (plafonné à 99) : date de début de la pub proche de la publication
 *     (25 au plus), vignette identique ou visuellement proche (45 / 25), mots du nom
 *     de la pub retrouvés dans le texte (35 au plus).
 * La date seule ne suffit jamais (plusieurs pubs partent souvent le même jour) :
 * sous SEUIL_PROPOSITION, rien n'est proposé, mieux vaut « à relier » qu'une erreur.
 */
export function suggestPost(ad: AdForMatch, posts: CandidatePost[]): Suggestion | null {
  if (ad.boostId) {
    const p = posts.find((x) => x.id.split(":").slice(1).join(":") === ad.boostId || x.id.endsWith(`_${ad.boostId}`));
    if (p) return { postId: p.id, score: 100, reason: "publication boostée (identifiant Meta)", certain: true };
  }
  const debut = ad.firstDay ? new Date(ad.firstDay + "T12:00:00Z").getTime() : null;
  let best: Suggestion | null = null;
  for (const p of posts) {
    if (p.network !== "instagram" && p.network !== "facebook") continue;
    const raisons: string[] = [];
    let score = 0;
    if (debut != null) {
      const ecart = (debut - p.publishedAt.getTime()) / DAY; // jours entre publication et début de la pub
      if (ecart < -2) continue; // la pub ne peut pas commencer avant la publication
      const j = Math.max(0, Math.round(ecart));
      const pts = ecart <= 2 ? 25 : ecart <= 7 ? 18 : ecart <= 30 ? 8 : 0;
      if (pts) {
        score += pts;
        raisons.push(j === 0 ? "pub lancée le jour de la publication" : `pub lancée ${j} j après la publication`);
      }
    }
    const urlNue = (u: string | null) => (u ? u.replace(/[?#].*$/, "") : null);
    if (ad.imageUrl && p.imageUrl && urlNue(ad.imageUrl) === urlNue(p.imageUrl)) {
      score += 45;
      raisons.push("même vignette");
    } else if (ad.imageHash && p.imageHash) {
      const d = hamming(ad.imageHash, p.imageHash);
      if (d <= 10) {
        score += 45;
        raisons.push("visuel identique");
      } else if (d <= 16) {
        score += 25;
        raisons.push("visuel proche");
      }
    }
    const o = nameOverlap(ad.adName, p.text);
    if (o > 0) {
      score += Math.round(35 * o);
      raisons.push("nom de la pub retrouvé dans le texte");
    }
    if (!best || score > best.score)
      best ={ postId: p.id, score: Math.min(99, score), reason: raisons.join(" · "), certain: false };
  }
  return best && best.score >= SEUIL_PROPOSITION ? best : null;
}

/* ------------------------------------------------ organique + payé -- */

export type Organic = { reach: number | null; views: number | null; interactions: number | null; saves: number | null; engagement: number | null };
export type Paid = {
  ads: number;
  spendCents: number;
  impressions: number;
  /** Portée exacte (une seule pub, période d'un bloc) ou null. */
  reach: number | null;
  reachMin: number;
  reachMax: number;
  clicks: number;
  results: number | null;
  /** Dépense des seules pubs qui déclarent des résultats (pour le coût par résultat). */
  resultsSpendCents: number;
  interactions: number | null;
};

export const REGLE_TOTAL =
  "Total : vues + impressions payées s'additionnent. La portée et les interactions ne s'additionnent pas tout à fait : une même personne peut avoir vu la publication et la pub, et sur une publication boostée le compteur public inclut souvent déjà les réactions venues de la pub, d'où « jusqu'à » (la somme) et « au moins » (le plus grand des deux).";

/** Additionne plusieurs pubs reliées à une même publication. */
export function sumPaid(ads: Pick<AdTotals, "spendCents" | "impressions" | "reach" | "reachDaysSum" | "reachDaysMax" | "clicks" | "results" | "interactions">[]): Paid | null {
  if (!ads.length) return null;
  const nn = (k: "results" | "interactions") => {
    const v = ads.map((a) => a[k]).filter((x): x is number => x != null);
    return v.length ? v.reduce((t, x) => t + x, 0) : null;
  };
  const exact = ads.length === 1 && ads[0].reach != null ? ads[0].reach : null;
  return {
    ads: ads.length,
    spendCents: ads.reduce((t, a) => t + a.spendCents, 0),
    impressions: ads.reduce((t, a) => t + a.impressions, 0),
    reach: exact,
    reachMin: exact ?? Math.max(...ads.map((a) => a.reach ?? a.reachDaysMax)),
    reachMax: exact ?? ads.reduce((t, a) => t + (a.reach ?? a.reachDaysSum), 0),
    clicks: ads.reduce((t, a) => t + a.clicks, 0),
    results: nn("results"),
    resultsSpendCents: ads.filter((a) => a.results != null).reduce((t, a) => t + a.spendCents, 0),
    interactions: nn("interactions"),
  };
}

export type Combined = {
  /** Vues organiques + impressions payées. */
  views: number | null;
  /** Interactions : au moins `interactionsMin` (le plus grand des deux), jusqu'à `interactions` (la somme). */
  interactions: number | null;
  interactionsMin: number | null;
  /** Portée : au moins `reachMin` (la plus grande des deux), jusqu'à `reachMax` (la somme). */
  reachMin: number | null;
  reachMax: number | null;
};

const plus = (a: number | null, b: number | null) => (a == null && b == null ? null : (a ?? 0) + (b ?? 0));

export function combine(o: Organic | null, p: Paid | null): Combined {
  const reachO = o?.reach ?? null;
  return {
    views: plus(o?.views ?? null, p ? p.impressions : null),
    interactions: plus(o?.interactions ?? null, p?.interactions ?? null),
    interactionsMin:
      o?.interactions == null && p?.interactions == null ? null : Math.max(o?.interactions ?? 0, p?.interactions ?? 0),
    reachMin: reachO == null && !p ? null : Math.max(reachO ?? 0, p?.reachMin ?? 0),
    reachMax: reachO == null && !p ? null : (reachO ?? 0) + (p?.reachMax ?? 0),
  };
}

/* ---------------------------------------------------------- ratios -- */

/** CTR en %, CPM et CPC en centimes ; null quand le dénominateur manque. */
export function ratios(p: Pick<Paid, "spendCents" | "impressions" | "clicks" | "results"> & { resultsSpendCents?: number }) {
  return {
    ctr: p.impressions > 0 ? (p.clicks / p.impressions) * 100 : null,
    cpmCents: p.impressions > 0 ? (p.spendCents / p.impressions) * 1000 : null,
    cpcCents: p.clicks > 0 ? p.spendCents / p.clicks : null,
    // Une pub sans résultats déclarés ne gonfle pas le coût d'un résultat.
    costPerResultCents: p.results != null && p.results > 0 ? (p.resultsSpendCents ?? p.spendCents) / p.results : null,
  };
}

/** « 1 234,56 € » ; « — » si absent. */
export function euros(cents: number | null | undefined, decimals = 2): string {
  if (cents == null || !Number.isFinite(cents)) return "—";
  return (cents / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** Fenêtre « jusqu'à » de la portée : un seul nombre quand les deux bornes se rejoignent. */
export function reachLabel(min: number | null, max: number | null, f: (x: number) => string): string {
  if (min == null || max == null) return "—";
  if (min === max) return f(max);
  return `jusqu'à ${f(max)}`;
}

/* ------------------------------------------- campagnes saisies à la main -- */

/**
 * La campagne Metricool qui ressemble le plus à une campagne saisie à la main :
 * nom (mots communs) et date de début proche. Null sous le seuil.
 */
export function campaignMatch<T extends { campaignId: string | null; campaignName: string | null; firstDay: string | null }>(
  name: string,
  startsOn: string | null,
  list: T[],
): T | null {
  let best: { c: T; score: number } | null = null;
  for (const c of list) {
    if (!c.campaignId) continue;
    let score = 0;
    const a = c.campaignName ? plain(c.campaignName) : "";
    const b = plain(name);
    if (a && a === b) score += 60;
    else score += Math.round(40 * Math.max(nameOverlap(name, c.campaignName), nameOverlap(c.campaignName, name)));
    if (startsOn && c.firstDay) {
      const d = Math.abs(new Date(startsOn).getTime() - new Date(c.firstDay).getTime()) / DAY;
      score += d <= 3 ? 30 : d <= 10 ? 15 : 0;
    }
    if (!best || score > best.score) best = { c, score };
  }
  return best && best.score >= 40 ? best.c : null;
}

/* ---------------------------------------------- point community (Jarvis) -- */

export const REGLE_PUB_DU_MOIS =
  "Publicité Meta du mois (relevé Metricool, mois en cours heure de La Réunion) : dépense, impressions, clics, résultats déclarés par Meta et coût par résultat. " +
  "« aucune » = aucune pub Meta relevée ce mois-ci pour ce client (pas de compte publicitaire connecté, ou pas de pub).";

/** Ce que la CM peut dire de la pub d'un client ce mois-ci ; jamais un zéro inventé. */
export function pubDuMois(m: { ads: number; spendCents: number; impressions: number; reachMax: number; clicks: number; results: number | null; resultsSpendCents?: number } | null) {
  if (!m || m.ads === 0) return { etat: "aucune" as const };
  const r = ratios({ spendCents: m.spendCents, impressions: m.impressions, clicks: m.clicks, results: m.results, resultsSpendCents: m.resultsSpendCents });
  const arrondi = (c: number | null) => (c == null ? null : Math.round(c));
  return {
    etat: "ok" as const,
    pubs: m.ads,
    depenseCents: m.spendCents,
    depense: euros(m.spendCents),
    impressions: m.impressions,
    porteePayeeJusqua: m.reachMax,
    clics: m.clicks,
    resultats: m.results,
    coutParResultatCents: arrondi(r.costPerResultCents),
    coutParResultat: r.costPerResultCents == null ? null : euros(r.costPerResultCents),
    phrase:
      `${euros(m.spendCents)} dépensés en pub Meta ce mois-ci, ${m.clicks.toLocaleString("fr-FR")} clics` +
      (m.results != null && m.results > 0 ? `, ${m.results.toLocaleString("fr-FR")} résultats (${euros(r.costPerResultCents)} l'un)` : "") +
      ".",
  };
}
