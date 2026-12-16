#!/usr/bin/env node
//
// Abby en écriture (src/lib/abby-ecriture.ts) contre un FAUX serveur Abby :
// jamais de vraie clé, jamais de vrai devis ni de vraie facture.
//
// Ce que le script vérifie :
//   - le client existant est retrouvé par son nom (sans accents ni casse) ou
//     son e-mail ; sinon il est créé, avec l'adresse seulement si elle est complète ;
//   - devis : POST /v2/billing/estimate/{client} {estimateType: "estimate"} ;
//     facture : POST /v2/billing/invoice/{client} sans corps ;
//   - les lignes : centimes, unité, TVA, produit du catalogue (description et type) ;
//   - le brouillon relu donne les totaux d'Abby et ses conditions de finalisation ;
//   - finaliser : note de pied de page ajoutée (sans écraser l'ancienne) AVANT
//     la finalisation ; refus clair si Abby dit « pas finalisable » ; un second
//     appel sur un document finalisé ne refinalise pas ;
//   - aucune route d'envoi, de paiement, d'annulation ou de suppression n'est appelée.
//
// Usage : node scripts/test-facturation.mjs   (aucune base, aucun serveur Pilot)

import { createServer } from "node:http";
import { register } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const ICI = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(ICI, "..", "src");

// Résolution : « server-only » et « @/lib/secrets » remplacés, « @/… » vers src/ (TypeScript lu par Node).
const crochets = `
const SRC = ${JSON.stringify(pathToFileURL(SRC).href)};
export async function resolve(spec, ctx, next) {
  if (spec === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
  if (spec === "@/lib/secrets") return { url: "data:text/javascript,export async function getSecret(){return {token:'cle-de-test',account:null}}", shortCircuit: true };
  if (spec.startsWith("@/")) return next(SRC + "/" + spec.slice(2) + ".ts", ctx);
  return next(spec, ctx);
}`;
register("data:text/javascript," + encodeURIComponent(crochets), import.meta.url);

/* ------------------------------------------------------- faux serveur -- */
const journal = [];
const docs = new Map();
let n = 0;
const orgs = [{ id: "org-1", name: "Épicentre Studio", commercialName: "", emails: ["studio@epicentre.example"] }];
const catalogue = [{ id: "prod-1", designation: "Site Vitrine", description: "<p><strong>Analyse</strong> et maquette</p>", unitPrice: 169000, vatCode: "FR_850", unit: "unit", type: "commercial_or_craft_services" }];
let bloquerFinalisation = false;

const serveur = createServer(async (req, res) => {
  let corps = "";
  for await (const c of req) corps += c;
  const url = new URL(req.url, "http://x");
  const json = corps ? JSON.parse(corps) : undefined;
  journal.push({ m: req.method, p: url.pathname, q: Object.fromEntries(url.searchParams), corps: json, auth: req.headers.authorization });
  const ok = (code, data) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(data === undefined ? "" : JSON.stringify(data));
  };
  let m;
  if (req.method === "GET" && url.pathname === "/v2/catalog") return ok(200, { docs: catalogue });
  if (req.method === "GET" && url.pathname === "/organizations") return ok(200, { docs: orgs.filter((o) => o.name.toLowerCase().includes((url.searchParams.get("search") || "").slice(0, 3).toLowerCase()) || true) });
  if (req.method === "POST" && url.pathname === "/organization") {
    const o = { id: `org-${orgs.length + 1}`, ...json };
    orgs.push(o);
    return ok(201, o);
  }
  if (req.method === "POST" && (m = url.pathname.match(/^\/v2\/billing\/(estimate|invoice)\/([^/]+)$/))) {
    const id = `doc-${++n}`;
    docs.set(id, { id, type: m[1], state: "draft", customer: m[2], lines: [], footerNote: "Merci pour votre confiance." });
    return ok(201, docs.get(id));
  }
  if (req.method === "PATCH" && (m = url.pathname.match(/^\/v2\/billing\/([^/]+)\/lines$/))) {
    docs.get(m[1]).lines = json.lines;
    return ok(200, docs.get(m[1]));
  }
  if (req.method === "PATCH" && (m = url.pathname.match(/^\/v2\/billing\/(estimate|invoice)\/([^/]+)\/general-informations$/))) {
    const d = docs.get(m[2]);
    if (d.state !== "draft") return ok(400, { message: "document finalisé" });
    Object.assign(d, json);
    return ok(200, d);
  }
  if (req.method === "PATCH" && (m = url.pathname.match(/^\/v2\/billing\/([^/]+)\/finalize$/))) {
    const d = docs.get(m[1]);
    d.state = "finalized";
    d.number = d.type === "estimate" ? "D-2026-0042" : "F-2026-0099";
    return ok(200, d);
  }
  if (req.method === "GET" && (m = url.pathname.match(/^\/v2\/billing\/([^/]+)$/))) {
    const d = docs.get(m[1]);
    if (!d) return ok(404, { message: "introuvable" });
    const ht = d.lines.reduce((t, l) => t + l.quantity * l.unitPrice, 0);
    const taux = { FR_850: 0.085, FR_2000: 0.2, FR_00HT: 0 };
    const tva = d.lines.reduce((t, l) => t + Math.round(l.quantity * l.unitPrice * (taux[l.vatCode] ?? 0)), 0);
    const finalizable = d.lines.length > 0 && !bloquerFinalisation;
    return ok(200, { ...d, total: { amountWithoutTaxAfterDiscount: ht, amountWithTaxAfterDiscount: ht + tva }, finalizable, finalizeRequirements: finalizable ? [] : [{ name: "hasCustomerAddress", message: "Le client n'a pas d'adresse." }] });
  }
  ok(404, { message: "route inconnue du faux serveur" });
});
await new Promise((r) => serveur.listen(0, "127.0.0.1", r));
process.env.ABBY_API_URL = `http://127.0.0.1:${serveur.address().port}`;

const A = await import(pathToFileURL(path.join(SRC, "lib", "abby-ecriture.ts")).href);

/* ------------------------------------------------------------- essais -- */
// Catalogue
const produits = await A.produitsAbby();
assert.equal(produits[0].prixHtCents, 169000);
assert.equal(produits[0].description, "Analyse et maquette");
assert.ok(!("descriptionHtml" in produits[0]), "pas de HTML dans la réponse du catalogue");

// Client retrouvé par le nom (accents, casse) puis par l'e-mail
assert.deepEqual(await A.trouverOuCreerClient({ nom: "epicentre studio" }), { id: "org-1", nom: "Épicentre Studio", cree: false });
assert.equal((await A.trouverOuCreerClient({ nom: "Autre nom", email: "STUDIO@epicentre.example" })).id, "org-1");
// Client créé : adresse incomplète → pas d'adresse ; complète → adresse
let c = await A.trouverOuCreerClient({ nom: "Plomberie Test", email: "contact@plomberie.example", ville: "Saint-Paul" });
assert.equal(c.cree, true);
let post = journal.filter((j) => j.p === "/organization").at(-1);
assert.deepEqual(post.corps, { name: "Plomberie Test", emails: ["contact@plomberie.example"] });
c = await A.trouverOuCreerClient({ nom: "Garage Test", adresse: "1 rue des Lilas", codePostal: "97460", ville: "Saint-Paul", pays: "RE" });
post = journal.filter((j) => j.p === "/organization").at(-1);
assert.deepEqual(post.corps.billingAddress, { address: "1 rue des Lilas", zipCode: "97460", city: "Saint-Paul", country: "RE" });
// Client déjà relié : aucun appel
const avant = journal.length;
assert.equal((await A.trouverOuCreerClient({ nom: "X", abbyId: "org-9" })).id, "org-9");
assert.equal(journal.length, avant);

// Devis en brouillon : produit du catalogue + ligne libre
const b = await A.creerBrouillon("devis", "org-1", [
  { productId: "prod-1", designation: "Site Vitrine", quantite: 1, prixHtCents: 150000 },
  { designation: "Rédaction des textes", quantite: 2, prixHtCents: 25000, tva: "FR_850", unite: "page" },
]);
const creation = journal.find((j) => j.m === "POST" && j.p === "/v2/billing/estimate/org-1");
assert.deepEqual(creation.corps, { estimateType: "estimate" });
assert.equal(creation.auth, "Bearer cle-de-test");
const lignes = journal.find((j) => j.p === `/v2/billing/${b.id}/lines`).corps.lines;
assert.equal(lignes[0].productId, "prod-1");
assert.equal(lignes[0].unitPrice, 150000, "le prix saisi par Emmanuel l'emporte sur celui du catalogue");
assert.equal(lignes[0].type, "commercial_or_craft_services");
assert.match(lignes[0].description, /Analyse/);
assert.deepEqual(lignes[1], { designation: "Rédaction des textes", quantity: 2, quantityUnit: "page", unitPrice: 25000, type: "service_delivery", vatCode: "FR_850" });
assert.equal(b.etat, "draft");
assert.equal(b.numero, "");
assert.equal(b.totalHtCents, 200000);
assert.equal(b.totalTtcCents, 217000);
assert.equal(b.finalisable, true);

// Produit inconnu : refus, rien de créé
const nDocs = docs.size;
await assert.rejects(() => A.creerBrouillon("devis", "org-1", [{ productId: "prod-x", designation: "?", quantite: 1, prixHtCents: 1 }]), /Produit Abby inconnu/);
assert.equal(docs.size, nDocs);

// Finaliser : la note s'ajoute à l'ancienne, avant la finalisation
const f = await A.finaliser(b.id, "devis", "Paiement en ligne : https://buy.stripe.com/test_123");
assert.equal(f.etat, "finalized");
assert.equal(f.numero, "D-2026-0042");
assert.equal(docs.get(b.id).footerNote, "Merci pour votre confiance.\n\nPaiement en ligne : https://buy.stripe.com/test_123");
const iNote = journal.findIndex((j) => j.p.endsWith(`/estimate/${b.id}/general-informations`));
const iFin = journal.findIndex((j) => j.p === `/v2/billing/${b.id}/finalize`);
assert.ok(iNote > -1 && iNote < iFin, "note posée avant la finalisation");
// Second appel : rien de plus
const nFin = journal.filter((j) => j.p.endsWith("/finalize")).length;
assert.equal((await A.finaliser(b.id, "devis", "autre note")).numero, "D-2026-0042");
assert.equal(journal.filter((j) => j.p.endsWith("/finalize")).length, nFin);

// Facture : création sans corps, finalisation refusée tant qu'Abby dit non
const fa = await A.creerBrouillon("facture", "org-2", [{ designation: "Acompte site", quantite: 1, prixHtCents: 50000, tva: "FR_850" }]);
assert.equal(journal.find((j) => j.p === "/v2/billing/invoice/org-2").corps, undefined);
bloquerFinalisation = true;
await assert.rejects(() => A.finaliser(fa.id, "facture", "Lien"), /pas encore finaliser.*adresse/);
assert.equal(docs.get(fa.id).state, "draft");
assert.equal(docs.get(fa.id).footerNote, "Merci pour votre confiance.\n\nLien", "note posée sur la facture (chemin invoice)");
bloquerFinalisation = false;
assert.equal((await A.finaliser(fa.id, "facture", "Lien")).numero, "F-2026-0099");
assert.equal(docs.get(fa.id).footerNote, "Merci pour votre confiance.\n\nLien", "pas de note en double");

// Jamais d'envoi, de paiement, d'annulation ni de suppression
const interdits = journal.filter((j) => /send-by-email|reconciliate|cancel|mark-as|archive|sign|activate-online-payment/.test(j.p) || j.m === "DELETE");
assert.deepEqual(interdits, []);

serveur.close();
console.log(`facturation : OK (${journal.length} appels au faux Abby)`);
