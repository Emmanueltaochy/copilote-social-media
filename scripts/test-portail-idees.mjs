#!/usr/bin/env node
//
// Portail client : « Un oubli de dernière minute » sur un contenu validé,
// la boîte à idées (portail et agence), et l'image d'un carrousel cliquable.
//
// Usage (serveur Pilot démarré, base de test) :
//   BASE=http://127.0.0.1:4031 PGURL="postgres://…" node scripts/test-portail-idees.mjs

import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
// Playwright est installé globalement dans l'environnement de test, pas dans le projet.
const { chromium } = (await import(process.env.PLAYWRIGHT ?? "/opt/node22/lib/node_modules/playwright/index.js")).default;

const BASE = process.env.BASE ?? "http://127.0.0.1:4031";
const PGURL = process.env.PGURL ?? process.env.DATABASE_URL;
if (!PGURL) {
  console.error("\n  ✗ PGURL (ou DATABASE_URL) est requis.\n");
  process.exit(1);
}

const sql = (q) => execFileSync("psql", [PGURL, "-tA", "-c", q], { encoding: "utf8" }).trim();
const un = (q) => sql(q).split("\n")[0].trim();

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

const jeu = randomBytes(3).toString("hex");

function ouvrirSession(userId) {
  const jeton = randomBytes(32).toString("base64url");
  un(`insert into sessions (token_hash, user_id, expires_at)
      values ('${createHash("sha256").update(jeton).digest("hex")}','${userId}',
              now() + interval '1 day') returning token_hash`);
  return jeton;
}

/* ------------------------------------------------------------------ décor -- */

const clientA = un(`insert into clients (name, short_name, departments)
  values ('Garage ${jeu}','Garage ${jeu}','["social"]'::jsonb) returning id`);
const clientB = un(`insert into clients (name, short_name, departments)
  values ('Voisin ${jeu}','Voisin ${jeu}','["social"]'::jsonb) returning id`);
const compteA = un(`insert into users (email,name,initials,role,client_id)
  values ('a-${jeu}@garage.re','Julie ${jeu}','JG','client','${clientA}') returning id`);
const compteB = un(`insert into users (email,name,initials,role,client_id)
  values ('b-${jeu}@voisin.re','Zoé ${jeu}','ZV','client','${clientB}') returning id`);
const equipe = un(`insert into users (email,name,initials,role,departments)
  values ('e-${jeu}@agence.re','Emma ${jeu}','EA','direction','["social","web"]'::jsonb) returning id`);
const cA = ouvrirSession(compteA);
const cB = ouvrirSession(compteB);
const cE = ouvrirSession(equipe);

const valide = un(`insert into contents (client_id, title, kind, status, scheduled_at)
  values ('${clientA}','Post validé ${jeu}','feed','pret', now() + interval '2 days') returning id`);
const publie = un(`insert into contents (client_id, title, kind, status, published_at)
  values ('${clientA}','Post publié ${jeu}','feed','publie', now() - interval '1 day') returning id`);
const carrousel = un(`insert into contents (client_id, title, kind, status, submitted_at)
  values ('${clientA}','Carrousel ${jeu}','carrousel','validation', now()) returning id`);
for (const n of [0, 1]) {
  const a = un(`insert into assets (client_id, filename, storage_path, mime_type)
    values ('${clientA}','vue${n}.jpg','x/vue${n}.jpg','image/jpeg') returning id`);
  un(`insert into asset_usages (asset_id, content_id, position) values ('${a}','${carrousel}',${n}) returning asset_id`);
}

const navigateur = await chromium.launch();
async function onglet(jeton) {
  const ctx = await navigateur.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addCookies([{ name: "pilot_session", value: jeton, url: BASE }]);
  return ctx.newPage();
}

/* =============== 1. OUBLI DE DERNIÈRE MINUTE ============================ */
console.log(`\n— oubli de dernière minute (jeu ${jeu}) —`);
const p = await onglet(cA);
await p.goto(`${BASE}/portail/valider`);
ok("« Validés, pas encore publiés » apparaît", await p.getByText("Validés, pas encore publiés").isVisible());
ok("le post validé y est listé", await p.getByText(`Post validé ${jeu}`).first().isVisible());
ok("le post publié n'y est pas", (await p.getByText(`Post publié ${jeu}`).count()) === 0);

await p.goto(`${BASE}/portail/contenu/${valide}`);
const bouton = p.getByRole("button", { name: "Un oubli de dernière minute ?" });
ok("le bouton est sur la page du contenu validé", await bouton.isVisible());
await bouton.click();
await p.getByRole("button", { name: "Envoyer la modification" }).click();
await p.getByText("Dites en un mot ce qui doit changer.").waitFor({ timeout: 10000 });
ok("un envoi vide est refusé avec un message", true);
await p.locator("textarea[name=note]").fill(`Le prix est 49 € ${jeu}`);
await p.getByRole("button", { name: "Envoyer la modification" }).click();
await p.getByText("C'est noté").first().waitFor({ timeout: 15000 }).catch(() => {});
await p.getByText("C'est noté").waitFor({ timeout: 5000 });
ok("le client reçoit une confirmation", true);
ok("le contenu repart en fabrication", un(`select status from contents where id='${valide}'`) === "creation");
ok(
  "la remarque est enregistrée en commentaire",
  un(`select count(*) from comments where content_id='${valide}' and body like 'Oubli de dernière minute : Le prix est 49 € ${jeu}'`) === "1",
);
ok(
  "l'équipe est notifiée",
  Number(un(`select count(*) from notifications where content_id='${valide}' and title like 'Oubli de dernière minute%'`)) >= 1,
);

await p.goto(`${BASE}/portail/contenu/${publie}`);
ok("pas de bouton sur un contenu déjà publié", (await p.getByRole("button", { name: "Un oubli de dernière minute ?" }).count()) === 0);

/* =============== 2. IMAGE DU CARROUSEL CLIQUABLE ======================== */
console.log("\n— image du carrousel —");
await p.goto(`${BASE}/portail/valider`);
const lien = p.locator(`a[aria-label="Voir le contenu en grand"][href="/portail/contenu/${carrousel}"]`);
ok("l'image du carrousel porte un lien vers le contenu", (await lien.count()) === 1);
await p.getByRole("button", { name: "Vue suivante" }).first().click();
ok("les flèches font toujours défiler sans quitter la liste", p.url().endsWith("/portail/valider"));
ok("… et la vue a changé", await p.getByText("2 / 2").first().isVisible());
await lien.click();
await p.waitForURL(`**/portail/contenu/${carrousel}`);
ok("cliquer sur l'image ouvre le contenu en grand", p.url().endsWith(`/portail/contenu/${carrousel}`));

/* =============== 3. BOÎTE À IDÉES ======================================= */
console.log("\n— boîte à idées —");
await p.goto(`${BASE}/portail`);
ok("l'onglet « Idées » est dans la navigation", (await p.locator('nav a[href="/portail/idees"]').count()) === 1);
await p.goto(`${BASE}/portail/idees`);
await p.locator("textarea[name=body]").fill(`Filmer la vitrine de Noël ${jeu}`);
await p.getByRole("button", { name: "Ajouter l'idée" }).click();
await p.getByText("Merci, votre idée est notée.").waitFor({ timeout: 10000 });
ok("l'idée est enregistrée", un(`select count(*) from client_ideas where client_id='${clientA}'`) === "1");
await p.reload();
ok("elle s'affiche sur le mur avec son auteur", await p.getByText(`Filmer la vitrine de Noël ${jeu}`).isVisible() && await p.getByText(`Julie ${jeu}`).first().isVisible());
ok("l'équipe est notifiée de l'idée", un(`select count(*) from notifications where title = 'Nouvelle idée de Julie ${jeu}'`) !== "0");

const pB = await onglet(cB);
await pB.goto(`${BASE}/portail/idees`);
ok("un autre client ne voit pas cette idée", (await pB.getByText(`Filmer la vitrine de Noël ${jeu}`).count()) === 0);

const pE = await onglet(cE);
await pE.goto(`${BASE}/idees`);
ok("l'agence voit l'idée dans « Idées clients »", await pE.getByText(`Filmer la vitrine de Noël ${jeu}`).isVisible());
await pE.getByRole("button", { name: "Retenir" }).first().click();
await pE.waitForTimeout(1500);
ok("l'agence peut la retenir", un(`select status from client_ideas where client_id='${clientA}'`) === "retenue");
await p.reload();
ok("le client voit « Retenue par l'équipe »", await p.getByText("Retenue par l'équipe").isVisible());

// L'agence, en aperçu du portail, peut aussi noter une idée.
await pE.goto(`${BASE}/contacts`);
const ctxE = pE.context();
await ctxE.addCookies([{ name: "pilot-apercu", value: clientA, url: BASE }]);
await pE.goto(`${BASE}/portail/idees`);
await pE.locator("textarea[name=body]").fill(`Idée de l'équipe ${jeu}`);
await pE.getByRole("button", { name: "Ajouter l'idée" }).click();
await pE.getByText("Merci, votre idée est notée.").waitFor({ timeout: 10000 });
ok("l'équipe peut ajouter une idée depuis l'aperçu", un(`select from_agency from client_ideas where body='Idée de l''équipe ${jeu}'`) === "t");
await p.reload();
ok("le client la voit, signée de l'équipe", await p.getByText(`Emma ${jeu} (équipe)`).isVisible());

await p.screenshot({ path: process.env.CAPTURE ?? "/tmp/idees.png", fullPage: true });
await navigateur.close();

console.log(`\n${"─".repeat(58)}\n${verts} vertes, ${rouges.length} rouges`);
if (rouges.length) {
  for (const r of rouges) console.log(`  · ${r}`);
  process.exitCode = 1;
}
