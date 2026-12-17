#!/usr/bin/env node
//
// Lecture de Pilot par l'admin taochyagency.com (Jarvis) : /api/admin/chiffres
// (revenu mensuel, facturé du mois, devis en attente) et /api/admin/community
// (avancement des publications par client). Vérifié contre un FAUX Abby et une
// base locale, jamais contre un vrai compte.
//
// Ce que le script vérifie :
//   - les règles pures (src/lib/admin-lecture-regles.ts) : mois de La Réunion,
//     facturé du mois (états, dates, HT absent → null), devis en attente,
//     statut retard / à jour / avance / sans objectif ;
//   - les droits : sans clé 401 ; « pipeline:read » 403 ; « admin:lecture » et
//     « admin:prospection » acceptées ;
//   - Abby en panne : « erreur » avec un message, jamais un zéro ; GoCardless
//     non relié : « non_relie », jamais un montant ;
//   - Abby lu : totaux TTC et HT du mois, devis finalisés seulement ;
//   - community : statuts, manque, programmés, validations, retours, échecs,
//     prochaines publications ; client sans objectif signalé ;
//   - aucune écriture vers Abby (GET seulement).
//
// Usage (local uniquement, après npm run build ; le script démarre et arrête le serveur) :
//   PGURL="postgres://postgres@127.0.0.1:5455/pilot" node scripts/test-admin-lecture.mjs

import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ICI = path.dirname(fileURLToPath(import.meta.url));
const RACINE = path.resolve(ICI, "..");
const PGURL = process.env.PGURL ?? process.env.DATABASE_URL;
const PORT = Number(process.env.PORT_TEST ?? 3133);
const BASE = `http://127.0.0.1:${PORT}`;

if (!PGURL || !/localhost|127\.0\.0\.1/.test(PGURL)) {
  console.error("\n  ✗ PGURL local requis (ce test écrit en base).\n");
  process.exit(1);
}

const sql = (q) => execFileSync("psql", [PGURL, "-tA", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }).trim();
const un = (q) => sql(q).split("\n")[0].trim();
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;
const attendre = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (s) => createHash("sha256").update(s).digest("hex");
let verts = 0;
const rouges = [];
const ok = (label, condition) => {
  if (condition) {
    verts += 1;
    console.log(`OK    ${label}`);
  } else {
    rouges.push(label);
    console.log(`ÉCHEC ${label}`);
  }
};

/* ---------------------------------------------------- 1. règles pures -- */

console.log("\n— règles (src/lib/admin-lecture-regles.ts) —");
const R = await import(path.join(RACINE, "src/lib/admin-lecture-regles.ts"));
const m = R.moisReunion(new Date("2026-11-30T21:30:00Z")); // 1er décembre 1 h 30 à La Réunion
ok("mois de La Réunion : le 30/11 21 h 30 UTC est déjà décembre", m.cle === "2026-12" && m.debut.toISOString() === "2026-11-30T20:00:00.000Z" && m.fin.toISOString() === "2026-12-31T20:00:00.000Z");
const doc = (x) => ({ type: "invoice", state: "paid", number: "F", customerName: "C", amountCents: 10850, amountHtCents: 10000, emittedAt: new Date("2026-12-05T08:00:00Z"), ...x });
const NOW = new Date("2026-12-17T08:00:00Z");
let f = R.factureDuMois([doc({}), doc({ state: "finalized", amountCents: 21700, amountHtCents: 20000 }), doc({ state: "draft" }), doc({ emittedAt: new Date("2026-11-20T08:00:00Z") }), doc({ type: "estimate" })], NOW);
ok("facturé du mois : finalisées + payées de décembre seulement (2 factures, 325,50 € TTC, 300 € HT)", f.nombre === 2 && f.ttcCents === 32550 && f.htCents === 30000 && f.mois === "2026-12");
f = R.factureDuMois([doc({}), doc({ amountHtCents: null })], NOW);
ok("facturé du mois : un HT absent → HT inconnu (null), TTC compté", f.htCents === null && f.ttcCents === 21700);
const d = R.devisEnAttente([doc({ type: "estimate", state: "finalized", number: "D1" }), doc({ type: "estimate", state: "signed" }), doc({ type: "estimate", state: "refused" }), doc({ type: "estimate", state: "finalized", number: "D2", emittedAt: new Date("2026-12-10T08:00:00Z") })]);
ok("devis en attente : finalisés seulement, le plus récent d'abord", d.nombre === 2 && d.liste[0].numero === "D2" && d.ttcCents === 21700);
ok("statut : sous le rythme et couverture < objectif → retard, manque 7", R.statutCommunity(12, 2, 3, "late", 6.6).statut === "retard" && R.statutCommunity(12, 2, 3, "late", 6.6).manque === 7 && R.statutCommunity(12, 2, 3, "late", 6.6).retardADate === 5);
ok("statut : sous le rythme mais programmés suffisants → à jour", R.statutCommunity(8, 2, 6, "late", 4.4).statut === "a_jour");
ok("statut : couverture atteinte et publiés au-dessus du rythme → avance", R.statutCommunity(4, 4, 1, "ahead", 2.2).statut === "avance");
ok("statut : au rythme, couverture incomplète → à jour (manque dit)", R.statutCommunity(8, 4, 2, "ontime", 4.4).statut === "a_jour" && R.statutCommunity(8, 4, 2, "ontime", 4.4).manque === 2);
ok("statut : objectif 0 → sans objectif, aucun manque inventé", R.statutCommunity(0, 3, 1, "none", 0).statut === "sans_objectif" && R.statutCommunity(0, 3, 1, "none", 0).manque === null);

/* ------------------------------------------------------- 2. faux Abby -- */

if (!existsSync(path.join(RACINE, ".next", "BUILD_ID"))) {
  console.error("\n  ✗ Lancer d'abord npm run build pour la suite (routes).\n");
  process.exit(rouges.length ? 1 : 0);
}
const jeu = randomBytes(3).toString("hex");
const maintenant = Date.now();
const moisCourant = R.moisReunion(new Date(maintenant));
// Un instant sûr dans le mois en cours (avant maintenant), et un dans le mois précédent.
const dansLeMois = new Date(Math.max(moisCourant.debut.getTime() + 3_600_000, maintenant - 3_600_000));
const moisAvant = new Date(moisCourant.debut.getTime() - 5 * 86_400_000);
const sec = (dt) => Math.floor(dt.getTime() / 1000);
const DOCS = [
  { id: "i1", type: "invoice", state: "finalized", number: `F-${jeu}-1`, customer: { id: "c1", name: "Garage Test" }, totalAmountWithTax: 108500, totalAmountWithoutTax: 100000, emittedAt: sec(dansLeMois) },
  { id: "i2", type: "invoice", state: "paid", number: `F-${jeu}-2`, customer: { id: "c2", name: "Boulangerie Test" }, totalAmountWithTax: 54250, totalAmountWithoutTax: 50000, emittedAt: sec(dansLeMois) },
  { id: "i3", type: "invoice", state: "paid", number: `F-${jeu}-3`, customer: { id: "c2", name: "Boulangerie Test" }, totalAmountWithTax: 99999, totalAmountWithoutTax: 92165, emittedAt: sec(moisAvant) },
  { id: "e1", type: "estimate", state: "finalized", number: `D-${jeu}-1`, customer: { id: "c3", name: "Traiteur Test" }, totalAmountWithTax: 130200, totalAmountWithoutTax: 120000, emittedAt: sec(dansLeMois) },
  { id: "e2", type: "estimate", state: "finalized", number: `D-${jeu}-2`, customer: { id: "c4", name: "Atelier Test" }, totalAmountWithTax: 32550, totalAmountWithoutTax: 30000, emittedAt: sec(moisAvant) },
  { id: "e3", type: "estimate", state: "signed", number: `D-${jeu}-3`, customer: { id: "c5", name: "Signé Test" }, totalAmountWithTax: 500000, totalAmountWithoutTax: 460829, emittedAt: sec(moisAvant) },
  { id: "e4", type: "estimate", state: "refused", number: `D-${jeu}-4`, customer: { id: "c6", name: "Refusé Test" }, totalAmountWithTax: 70000, totalAmountWithoutTax: 64516, emittedAt: sec(dansLeMois) },
];
let abbyEnPanne = true;
const methodesAbby = [];
const fauxAbby = createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  methodesAbby.push(req.method);
  const json = (code, body) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (abbyEnPanne) return json(503, { message: "maintenance" });
  if (req.method === "GET" && u.pathname === "/v2/billings") {
    const types = u.searchParams.getAll("type");
    const etats = u.searchParams.getAll("state");
    return json(200, { docs: DOCS.filter((x) => (!types.length || types.includes(x.type)) && (!etats.length || etats.includes(x.state))), hasNextPage: false });
  }
  json(404, {});
});
await new Promise((r) => fauxAbby.listen(0, "127.0.0.1", r));

/* ------------------------------------------------------ 3. serveur Pilot -- */

const dir = mkdtempSync(path.join(os.tmpdir(), "pilot-test-admin-lecture-"));
const MEDIA = path.join(dir, "media");
mkdirSync(path.join(MEDIA, ".secrets"), { recursive: true, mode: 0o700 });
writeFileSync(path.join(MEDIA, ".secrets", "pilot-secrets.key"), randomBytes(32).toString("hex"), { mode: 0o600 });
let serveur = null;
const sortie = [];
serveur = spawn(path.join(RACINE, "node_modules/.bin/next"), ["start", "-p", String(PORT), "-H", "127.0.0.1"], {
  cwd: RACINE,
  env: { ...process.env, DATABASE_URL: PGURL, MEDIA_ROOT: MEDIA, NODE_ENV: "production", ABBY_API_URL: `http://127.0.0.1:${fauxAbby.address().port}`, ABBY_API_KEY: "", GOCARDLESS_API_BASE: "http://127.0.0.1:9", TRELLO_API_BASE: "http://127.0.0.1:9" },
  stdio: ["ignore", "pipe", "pipe"],
});
serveur.stdout.on("data", (x) => sortie.push(x.toString()));
serveur.stderr.on("data", (x) => sortie.push(x.toString()));
process.on("exit", () => serveur?.kill("SIGKILL"));
let pret = false;
for (let i = 0; i < 120 && !pret; i++) {
  try {
    pret = (await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1500) })).ok;
  } catch {
    // pas prêt
  }
  if (!pret) await attendre(500);
}
if (!pret) {
  console.error(sortie.join("").slice(-2000));
  process.exit(1);
}

try {
  /* ------------------------------------------------------- 4. le décor -- */
  sql(`insert into integrations (id, token) values ('abby', 'abby-test-${jeu}') on conflict (id) do update set token = excluded.token`);
  sql(`delete from integrations where id = 'gocardless'`);
  const cle = (scopes) => {
    const jeton = `tpk_${randomBytes(24).toString("base64url")}`;
    un(`insert into api_keys (name, token_hash, prefix, scopes, departments) values ('test ${jeu}', '${sha(jeton)}', '${jeton.slice(0, 12)}', '${JSON.stringify(scopes)}'::jsonb, '["social","web"]'::jsonb) returning id`);
    return jeton;
  };
  const LECTURE = cle(["admin:lecture"]);
  const PROSPECTION = cle(["admin:prospection"]);
  const PIPELINE = cle(["pipeline:read"]);
  // Clients du pôle social. Les dates « dans le mois » sont prises à partir de maintenant, à rebours.
  const client = (nom, objectif, plan = "[]") => un(`insert into clients (name, short_name, departments, content_target, posting_plan) values (${lit(nom)}, ${lit(nom)}, '["social"]'::jsonb, ${objectif}, '${plan}'::jsonb) returning id`);
  const RETARD = `Retard ${jeu}`;
  const AJOUR = `AJour ${jeu}`;
  const AVANCE = `Avance ${jeu}`;
  const SANS = `Sans ${jeu}`;
  const cR = client(RETARD, 40, '[{"day":1,"time":"18:00","networks":["instagram"],"kind":"reel"}]');
  const cA = client(AJOUR, 0);
  const cV = client(AVANCE, 1);
  const cS = client(SANS, 0);
  // À jour : objectif = publiés + programmés (le rythme du jour dépend de la date, la couverture non)
  const publie = (c, n) => {
    for (let i = 0; i < n; i++) sql(`insert into contents (client_id, title, status, scheduled_at, published_at) values ('${c}', 'Publié ${i}', 'publie', now() - interval '${i + 1} minutes', now() - interval '${i + 1} minutes')`);
  };
  const programme = (c, n) => {
    for (let i = 0; i < n; i++) sql(`insert into contents (client_id, title, status, scheduled_at) values ('${c}', 'Programmé ${i}', 'pret', least(now() + interval '${i + 1} minutes', date_trunc('month', now()) + interval '1 month' - interval '1 minute'))`);
  };
  publie(cR, 1);
  programme(cR, 2);
  publie(cA, 2);
  programme(cA, 1);
  sql(`update clients set content_target = 3 where id = '${cA}'`);
  publie(cV, 1);
  programme(cV, 1);
  publie(cS, 1);
  // Retard : un contenu en validation chez le client depuis 3 jours, un retour client ouvert, une publication en échec.
  const enValidation = un(`insert into contents (client_id, title, status, submitted_at) values ('${cR}', 'À valider', 'validation', now() - interval '3 days') returning id`);
  const portail = un(`insert into users (email, name, initials, role, client_id) values ('portail-${jeu}@exemple.test', 'Client ${jeu}', 'CL', 'client', '${cR}') returning id`);
  sql(`insert into comments (content_id, author_id, body, status) values ('${enValidation}', '${portail}', 'Changer la musique', 'ouvert')`);
  sql(`insert into contents (client_id, title, status, scheduled_at, metricool_state) values ('${cR}', 'Échec Metricool', 'pret', now() - interval '2 hours', 'erreur')`);

  const get = async (route, jeton) => {
    const r = await fetch(`${BASE}${route}`, { headers: jeton ? { Authorization: `Bearer ${jeton}` } : {} });
    return { code: r.status, corps: await r.json().catch(() => null) };
  };

  /* --------------------------------------------------------- 5. droits -- */
  console.log("\n— droits —");
  ok("sans clé : 401", (await get("/api/admin/chiffres")).code === 401);
  const refus = await get("/api/admin/community", PIPELINE);
  ok("clé « pipeline:read » : 403, droit nommé", refus.code === 403 && /admin:lecture/.test(refus.corps?.error ?? ""));
  ok("clé « admin:prospection » (déjà collée dans l'admin) : acceptée", (await get("/api/admin/community", PROSPECTION)).code === 200);

  /* ------------------------------------------------------- 6. chiffres -- */
  console.log("\n— chiffres —");
  let c = await get("/api/admin/chiffres", LECTURE);
  ok("Abby en panne : « erreur » avec un message, aucun montant", c.code === 200 && c.corps.facture.etat === "erreur" && c.corps.devis.etat === "erreur" && !("valeur" in c.corps.facture) && /Abby/.test(c.corps.facture.message));
  ok("GoCardless non relié : « non_relie », aucun montant", c.corps.revenu.etat === "non_relie" && !("valeur" in c.corps.revenu));
  abbyEnPanne = false;
  c = await get("/api/admin/chiffres", LECTURE);
  const fa = c.corps.facture.valeur;
  ok(`facturé ce mois : 2 factures, 1 627,50 € TTC, 1 500 € HT (reçu ${fa?.nombre}, ${fa?.ttcCents}, ${fa?.htCents})`, c.corps.facture.etat === "ok" && fa.nombre === 2 && fa.ttcCents === 162750 && fa.htCents === 150000);
  const dv = c.corps.devis.valeur;
  ok(`devis en attente : 2 finalisés, 1 627,50 € TTC, ni signé ni refusé (reçu ${dv?.nombre}, ${dv?.ttcCents})`, c.corps.devis.etat === "ok" && dv.nombre === 2 && dv.ttcCents === 162750 && dv.htCents === 150000 && !dv.liste.some((x) => /Signé|Refusé/.test(x.client)));
  ok("règles de calcul renvoyées en clair", /finalisées ou payées/.test(c.corps.regles.facture) && /ni signés ni refusés/.test(c.corps.regles.devis));
  ok("Abby : lecture seule (GET uniquement)", methodesAbby.length > 0 && methodesAbby.every((x) => x === "GET"));

  /* ------------------------------------------------------ 7. community -- */
  console.log("\n— community —");
  const p = (await get("/api/admin/community", LECTURE)).corps;
  if (!p?.clients) {
    console.log("réponse inattendue :", JSON.stringify(p), sortie.join("").slice(-2500));
    throw new Error("community illisible");
  }
  const de = (nom) => p.clients.find((x) => x.nom === nom);
  const r = de(RETARD);
  ok(`retard : objectif 40, 1 publié, 2 programmés, manque 37 (reçu ${r?.statut}, ${r?.manque})`, r?.statut === "retard" && r.objectif === 40 && r.publies === 1 && r.programmes === 2 && r.manque === 37);
  ok("retard : 1 contenu en attente de validation depuis 3 jours, 1 retour client ouvert", r?.enAttenteValidation.nombre === 1 && r.enAttenteValidation.plusAncienJours === 3 && r.retoursNonTraites === 1);
  ok("retard : publication en échec signalée (Metricool : erreur)", r?.echecs.length === 1 && /Metricool : erreur/.test(r.echecs[0].raison));
  ok("retard : rythme convenu lu (1 créneau par semaine)", r?.rythme.creneauxParSemaine === 1);
  ok(`à jour : couverture = objectif (reçu ${de(AJOUR)?.statut}, manque ${de(AJOUR)?.manque})`, ["a_jour", "avance"].includes(de(AJOUR)?.statut) && de(AJOUR).manque === 0 && de(AJOUR).couverture === 3);
  ok(`avance : objectif 1 déjà publié (reçu ${de(AVANCE)?.statut})`, de(AVANCE)?.statut === "avance" || (de(AVANCE)?.statut === "a_jour" && de(AVANCE).manque === 0));
  ok("sans objectif : signalé, aucun manque inventé", de(SANS)?.statut === "sans_objectif" && de(SANS).objectif === null && de(SANS).manque === null);
  ok("ordre : les retards d'abord", p.clients.findIndex((x) => x.nom === RETARD) < p.clients.findIndex((x) => x.nom === SANS) && p.clients[0].statut === "retard");
  ok("synthèse et règle en clair", p.synthese.retard >= 1 && p.synthese.sans_objectif >= 1 && /Couverture du mois/.test(p.regle));
  ok("prochaines publications : programmées, à venir", r?.prochaines.length === 2 && r.prochaines.every((x) => new Date(x.date).getTime() >= maintenant - 60_000));
} finally {
  serveur.kill("SIGTERM");
  await Promise.race([new Promise((r) => serveur.once("exit", r)), attendre(8000)]);
  fauxAbby.close();
}

console.log(`\n${verts} vert(s), ${rouges.length} rouge(s)`);
if (rouges.length) {
  console.log(sortie.join("").slice(-1500));
  process.exit(1);
}
process.exit(0);
