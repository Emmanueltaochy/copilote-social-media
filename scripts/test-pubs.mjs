#!/usr/bin/env node
//
// Publicités Meta et publications (src/lib/pubs-regles.ts), sur de fausses
// données : lecture des lignes de l'API sous ses trois formes, cumul d'une pub,
// proposition de la publication d'origine, total organique + payé (portée
// jamais additionnée comme des personnes distinctes), ratios, point community.
//
// Usage : node scripts/test-pubs.mjs

import path from "node:path";
import { fileURLToPath } from "node:url";

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const R = await import(path.join(RACINE, "src/lib/pubs-regles.ts"));

let ok = 0;
let ko = 0;
function vrai(cond, nom, detail) {
  if (cond) {
    ok++;
    console.log(`  ✓ ${nom}`);
  } else {
    ko++;
    console.log(`  ✗ ${nom}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
  }
}
const egal = (a, b, nom) => vrai(JSON.stringify(a) === JSON.stringify(b), nom, { obtenu: a, attendu: b });

console.log("\nLecture des lignes de l'API");
// a) une ligne par pub et par jour (forme constatée sur un vrai compte, valeurs en texte)
const plat = [
  { adId: "A1", adName: "Petite attention", campaignName: "Notoriété", campaignId: "C1", date: "20261213", Cost: "2.01", Impressions: "9135.0", Reach: "8891.0", Clicks: "15.0", imageUrl: "https://static.example/a1.jpeg", boostId: "18017129216987343", "action.post_reaction": 40, "action.comment": 3 },
  { adId: "A1", adName: "Petite attention", campaignName: "Notoriété", campaignId: "C1", date: "20261212", Cost: "1.66", Impressions: "6750.0", Reach: "6531.0", Clicks: "14.0", imageUrl: "https://static.example/a1.jpeg", boostId: "18017129216987343", "action.post_reaction": 30 },
];
const a = R.normalizeAdRows(plat);
egal(a.map((d) => [d.day, d.spendCents, d.impressions, d.reach, d.clicks]), [["2026-12-13", 201, 9135, 8891, 15], ["2026-12-12", 166, 6750, 6531, 14]], "forme a : jours, centimes, nombres lus depuis du texte");
egal(a[0].actions, { post_reaction: 40, comment: 3 }, "forme a : actions « action.* »");

// b) metrics = { jour: { métrique: valeur } }
const b = R.normalizeAdRows([{ adId: "A1", adName: "Petite attention", metrics: { 20261212: { Cost: 1.66, Impressions: 6750, Reach: 6531, Clicks: 14 }, 20261213: { Cost: 2.01, Impressions: 9135, Reach: 8891, Clicks: 15 } }, actions: { "action.post_reaction": 70, comment: 3 } }]);
// c) metrics = { métrique: { jour: valeur } }
const c = R.normalizeAdRows({ data: [{ adId: "A1", adName: "Petite attention", metrics: { Cost: { "2026-12-12": 1.66, "2026-12-13": 2.01 }, Impressions: { "2026-12-12": 6750, "2026-12-13": 9135 }, Reach: { "2026-12-12": 6531, "2026-12-13": 8891 }, Clicks: { "2026-12-12": 14, "2026-12-13": 15 } } }] });
const tot = (rows) => R.aggregateAds(rows)[0];
for (const [nom, rows] of [["b", b], ["c", c]]) {
  const t = tot(rows);
  egal([t.spendCents, t.impressions, t.clicks, t.firstDay, t.lastDay], [367, 15885, 29, "2026-12-12", "2026-12-13"], `forme ${nom} : mêmes totaux que la forme a`);
}
egal(tot(b).actions, { post_reaction: 70, comment: 3 }, "forme b : actions totales gardées une seule fois");
egal(R.normalizeAdRows(null), [], "réponse vide : aucune ligne, pas d'erreur");
egal(R.normalizeAdRows([{ adName: "sans identifiant", Cost: 3 }]), [], "ligne sans identifiant ignorée");

console.log("\nCumul d'une pub");
const t = tot(a);
egal([t.spendCents, t.impressions, t.clicks], [367, 15885, 29], "dépense, impressions, clics additionnés");
egal([t.reach, t.reachDaysSum, t.reachDaysMax], [null, 15422, 8891], "portée sur plusieurs jours : pas de chiffre exact, plancher et plafond");
egal(t.interactions, 73, "interactions payées = réactions + commentaires (+ partages, enregistrements)");
egal(t.results, null, "résultats absents → null, pas zéro");
egal(R.paidInteractions({ post_engagement: 500 }), null, "post_engagement seul ne fait pas des interactions");
egal(tot([{ ...a[0], day: null }]).reach, 8891, "période d'un bloc : portée exacte");

console.log("\nPub ↔ publication");
const jour = (s) => new Date(s);
const posts = [
  { id: "instagram:18017129216987343", network: "instagram", publishedAt: jour("2026-11-20T08:00:00Z"), text: "Une autre publication", imageUrl: null },
  { id: "instagram:111", network: "instagram", publishedAt: jour("2026-12-08T15:00:00Z"), text: "La checklist du dimanche avant de vendre votre voiture", imageUrl: "https://cdn.example/111.jpg", imageHash: "f0f0f0f0f0f0f0f0" },
  { id: "instagram:222", network: "instagram", publishedAt: jour("2026-12-01T15:00:00Z"), text: "GTA : le véhicule de la semaine", imageUrl: "https://cdn.example/222.jpg", imageHash: "0000ffff0000ffff" },
  { id: "tiktok:333", network: "tiktok", publishedAt: jour("2026-12-08T15:00:00Z"), text: "Checklist du dimanche", imageUrl: null },
  { id: "facebook:999_444", network: "facebook", publishedAt: jour("2026-12-14T15:00:00Z"), text: "Checklist du dimanche", imageUrl: null },
];
const s1 = R.suggestPost({ adName: "Petite attention", boostId: "18017129216987343", firstDay: "2026-12-04", imageUrl: null }, posts);
egal([s1?.postId, s1?.certain, s1?.score], ["instagram:18017129216987343", true, 100], "boostId : publication certaine, même ancienne");
const s1b = R.suggestPost({ adName: "x", boostId: "444", firstDay: "2026-12-15", imageUrl: null }, posts);
egal(s1b?.postId, "facebook:999_444", "boostId Facebook « page_post » reconnu");
const s2 = R.suggestPost({ adName: "Checklist du dimanche", boostId: null, firstDay: "2026-12-09", imageUrl: "https://static.example/x.jpeg", imageHash: "f0f0f0f0f0f0f0f1" }, posts);
vrai(s2?.postId === "instagram:111" && !s2.certain && s2.score >= 80, "date + visuel + nom : proposée (à confirmer)", s2);
vrai(/visuel identique/.test(s2?.reason ?? "") && /1 j après/.test(s2?.reason ?? ""), "la raison est dite en clair", s2?.reason);
vrai(R.suggestPost({ adName: "Checklist du dimanche", boostId: null, firstDay: "2026-12-09", imageUrl: null }, posts)?.postId !== "tiktok:333", "TikTok n'est jamais proposé pour une pub Meta");
egal(R.suggestPost({ adName: "Checklist du dimanche", boostId: null, firstDay: "2026-12-10", imageUrl: null }, posts.filter((p) => p.id === "facebook:999_444")), null, "publication postérieure à la pub : exclue");
egal(R.suggestPost({ adName: "Promo hiver", boostId: null, firstDay: "2027-02-20", imageUrl: null }, posts), null, "rien de proche : aucune proposition (sous le seuil)");
const s3 = R.suggestPost({ adName: "GTA", boostId: null, firstDay: "2026-12-09", imageUrl: null }, posts);
egal(s3?.postId, "instagram:222", "nom de la pub retrouvé dans le texte, publication 8 j avant");
egal(R.suggestPost({ adName: "Petite attention", boostId: null, firstDay: "2026-12-09", imageUrl: null }, posts), null, "la date seule ne suffit pas (plusieurs pubs partent le même jour)");
egal(R.hamming("ff", "00"), 8, "distance de Hamming");

console.log("\nTotal organique + payé");
const paid = R.sumPaid([t]);
egal([paid.spendCents, paid.impressions, paid.reachMin, paid.reachMax, paid.reach], [367, 15885, 8891, 15422, null], "une pub sur deux jours : portée payée entre plancher et plafond");
const org = { reach: 1000, views: 2400, interactions: 120, saves: 9, engagement: 12 };
const tt = R.combine(org, paid);
egal([tt.views, tt.interactions], [2400 + 15885, 120 + 73], "vues + impressions et interactions s'additionnent");
egal(tt.interactionsMin, 120, "interactions : au moins le plus grand des deux (publication boostée : pas de double compte affiché comme sûr)");
egal([tt.reachMin, tt.reachMax], [8891, 1000 + 15422], "portée : au moins la plus grande, jusqu'à la somme (jamais présentée comme exacte)");
egal(R.reachLabel(tt.reachMin, tt.reachMax, String), "jusqu'à 16422", "libellé « jusqu'à »");
const seule = R.combine(org, null);
egal([seule.views, seule.interactions, seule.reachMin, seule.reachMax], [2400, 120, 1000, 1000], "sans pub : le total vaut l'organique");
egal(R.reachLabel(seule.reachMin, seule.reachMax, String), "1000", "portée exacte quand il n'y a qu'une source");
const rien = R.combine(null, null);
egal([rien.views, rien.interactions, rien.reachMin, rien.reachMax], [null, null, null, null], "ni organique ni pub : tout « — »");
const p1 = R.sumPaid([{ spendCents: 1000, impressions: 2000, reach: 1500, reachDaysSum: 1500, reachDaysMax: 1500, clicks: 40, results: 4, interactions: null }]);
egal([p1.reach, p1.reachMin, p1.reachMax, p1.interactions], [1500, 1500, 1500, null], "portée exacte d'une pub conservée ; interactions inconnues → null");
const mix = R.sumPaid([{ spendCents: 1000, impressions: 1, reach: 1, reachDaysSum: 1, reachDaysMax: 1, clicks: 1, results: 4, interactions: null }, { spendCents: 3000, impressions: 1, reach: 1, reachDaysSum: 1, reachDaysMax: 1, clicks: 1, results: null, interactions: null }]);
egal(R.ratios(mix).costPerResultCents, 250, "coût par résultat : seule la dépense des pubs qui ont des résultats compte");
egal(R.sumPaid([]), null, "aucune pub : pas de bloc chiffré");

console.log("\nRatios et formats");
const r = R.ratios({ spendCents: 1000, impressions: 2000, clicks: 40, results: 4 });
egal([r.ctr, r.cpmCents, r.cpcCents, r.costPerResultCents], [2, 500, 25, 250], "CTR %, CPM, CPC, coût par résultat (centimes)");
const r0 = R.ratios({ spendCents: 1000, impressions: 0, clicks: 0, results: 0 });
egal([r0.ctr, r0.cpmCents, r0.cpcCents, r0.costPerResultCents], [null, null, null, null], "division par zéro → « — », jamais 0 ni l'infini");
egal(R.euros(123456).replace(/\s/g, " "), "1 234,56 €", "euros au format français");
egal(R.euros(null), "—", "montant absent → —");

console.log("\nPoint community et campagnes");
egal(R.pubDuMois(null), { etat: "aucune" }, "pas de pub ce mois-ci : « aucune », pas un zéro");
const pm = R.pubDuMois({ ads: 2, spendCents: 4567, impressions: 10000, reachMax: 8000, clicks: 120, results: 10 });
vrai(pm.etat === "ok" && pm.depenseCents === 4567 && pm.coutParResultatCents === 457 && /45,67/.test(pm.phrase), "dépense du mois et coût par résultat", pm);
const camps = [
  { campaignId: "C1", campaignName: "Notoriété décembre", firstDay: "2026-12-04" },
  { campaignId: "C2", campaignName: "Trafic", firstDay: "2026-12-09" },
];
egal(R.campaignMatch("Notoriété décembre", "2026-12-03", camps)?.campaignId, "C1", "campagne saisie à la main rapprochée par nom et date");
egal(R.campaignMatch("Recrutement", null, camps), null, "aucune ressemblance : rien proposé");

console.log(`\n${ok} vérifications réussies, ${ko} en échec.\n`);
process.exit(ko ? 1 : 0);
