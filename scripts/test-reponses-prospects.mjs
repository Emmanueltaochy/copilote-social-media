#!/usr/bin/env node
//
// Réponses des prospects (src/lib/reponses-prospects-regles.ts) : STOP,
// réponse d'une personne, absence, rebond. Règles pures, sans base ni serveur.
//
//   node scripts/test-reponses-prospects.mjs

import path from "node:path";
import { fileURLToPath } from "node:url";

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const R = await import(path.join(RACINE, "src/lib/reponses-prospects-regles.ts"));

let echecs = 0;
const ok = (nom, cond) => {
  console.log(`${cond ? "ok  " : "ÉCHEC"} ${nom}`);
  if (!cond) echecs += 1;
};
const t = (texte, extra = {}) => R.classerReponse({ objet: "Re: Votre site internet", texte, expediteur: "marie@garage-sud.re", ...extra }).type;
const tetes = (o) => new Map(Object.entries(o).map(([k, v]) => [k.toLowerCase(), [v]]));

const NOTRE_MESSAGE = [
  "Le mer. 17 déc. 2026 à 10:02, Emmanuel Taochy <cabinet@taochyconsulting.fr> a",
  "écrit :",
  "> Bonjour Madame Hoarau,",
  "> J'ai regardé votre site…",
  "> Emmanuel Taochy",
  "> Taochy Agency",
  "> Si vous ne souhaitez plus recevoir de message de ma part, répondez simplement STOP.",
].join("\n");

console.log("\n— STOP —");
ok("« STOP » en majuscules avec signature", t("STOP\n\nCordialement,\nMarie Hoarau\nGérante — Garage Sud\n0692 00 00 00\n\n" + NOTRE_MESSAGE) === "stop");
ok("« Stop merci »", t("Stop merci") === "stop");
ok("« stop. » seul", t("stop.") === "stop");
ok("« merci de ne plus m'écrire »", t("Bonjour, merci de ne plus m’écrire. Bonne journée") === "stop");
ok("« Pas intéressé, merci de ne plus me contacter »", t("Pas intéressé, merci de ne plus me contacter.") === "stop");
ok("« je ne souhaite plus recevoir vos mails »", t("Je ne souhaite plus recevoir vos mails") === "stop");
ok("« désinscrivez-moi »", t("Désinscrivez-moi svp") === "stop");
ok("« retirez-moi de votre liste »", t("Retirez-moi de votre liste.") === "stop");
ok("« unsubscribe »", t("Please unsubscribe me") === "stop");
ok("objet « Ne plus me contacter » (lien de désinscription), corps vide", R.classerReponse({ objet: "Ne plus me contacter", texte: "", expediteur: "a@b.fr" }).type === "stop");
ok("objet « STOP »", R.classerReponse({ objet: "Re: STOP", texte: "", expediteur: "a@b.fr" }).type === "stop");

console.log("\n— réponse d'une personne —");
ok("réponse normale", t("Bonjour Emmanuel, oui ça m'intéresse, appelez-moi jeudi.\n\n" + NOTRE_MESSAGE) === "reponse");
ok("réponse citant notre message (« répondez STOP » dans la citation) : PAS un STOP", t("Merci, on en reparle en janvier.\n\n" + NOTRE_MESSAGE) === "reponse");
ok("citation « > » seule contenant STOP : PAS un STOP", t("D'accord pour un appel.\n> répondez simplement STOP.") === "reponse");
ok("citation Outlook (« De : … ») contenant STOP : PAS un STOP", t("Combien ça coûte ?\n\nDe : Emmanuel Taochy <cabinet@taochyconsulting.fr>\nEnvoyé : mercredi\nSi vous ne souhaitez plus recevoir de message de ma part, répondez simplement STOP.") === "reponse");
ok("notre ligne STOP non citée (copiée sans « > ») : PAS un STOP", t("Intéressé.\nSi vous ne souhaitez plus recevoir de message de ma part, répondez simplement STOP.") === "reponse");
ok("« pas intéressé, merci » : STOP (décision d'Emmanuel, 17/12)", t("Pas intéressé, merci.") === "stop");
ok("« pas intéressé pour le moment » : STOP", t("Bonjour, pas intéressé pour le moment. Cordialement") === "stop");
ok("« ça ne m'intéresse pas » : STOP", t("Ça ne m'intéresse pas, bonne journée") === "stop");
ok("« Je suis intéressé » : PAS un STOP", t("Je suis intéressé, appelez-moi") === "reponse");
ok("« intéressé mais pas avant janvier » : PAS un STOP", t("Intéressé mais pas avant janvier") === "reponse");
ok("citation contenant « pas intéressé » : PAS un STOP", t("D'accord pour un appel.\n> Si vous n'êtes pas intéressé, dites-le-moi.") === "reponse");
ok("« non-stop » n'est pas un STOP", t("On travaille non-stop en décembre, recontactez-moi en février") === "reponse");
ok("« n'hésitez pas à me contacter » n'est pas un STOP", t("N'hésitez pas à me contacter au 0692…") === "reponse");

console.log("\n— absence et accusé de réception —");
ok("absence (Auto-Submitted)", t("Je suis absent jusqu'au 5 janvier.", { enTetes: tetes({ "Auto-Submitted": "auto-replied" }) }) === "absence");
ok("absence (objet « Réponse automatique »)", R.classerReponse({ objet: "Réponse automatique : Votre site", texte: "Je suis en congés. STOP", expediteur: "a@b.fr" }).type === "absence");
ok("absence (texte seul)", t("Bonjour, je suis actuellement absente, retour le 6 janvier.") === "absence");
ok("accusé de réception", t("Nous avons bien reçu votre message et vous répondrons sous 48 h.") === "absence");

console.log("\n— rebond —");
const reb = R.classerReponse({
  objet: "Undelivered Mail Returned to Sender",
  texte: "This is the mail system at host mx.\n\n<contact@ancien-site.re>: host said: 550 5.1.1 User unknown\n\nFinal-Recipient: rfc822; contact@ancien-site.re",
  expediteur: "MAILER-DAEMON@mx.hostinger.com",
});
ok("rebond : type et adresse en échec", reb.type === "rebond" && reb.rebond.length === 1 && reb.rebond[0] === "contact@ancien-site.re");
const reb2 = R.classerReponse({
  objet: "Delivery Status Notification (Failure)",
  texte: "L'adresse est introuvable",
  expediteur: "mailer-daemon@googlemail.com",
  enTetes: tetes({ "X-Failed-Recipients": "jean@inconnu.fr" }),
});
ok("rebond : X-Failed-Recipients", reb2.type === "rebond" && reb2.rebond[0] === "jean@inconnu.fr");
ok("rebond : nos adresses ignorées", R.classerReponse({ objet: "Mail delivery failed", texte: "To: cabinet@taochyconsulting.fr\nx@y.re: 550", expediteur: "postmaster@x.fr", ignorer: (a) => a.endsWith("@taochyconsulting.fr") }).rebond.join() === "x@y.re");
ok("retard de remise : pas un rebond", R.classerReponse({ objet: "Delivery Status Notification (Delay)", texte: "a@b.fr", expediteur: "mailer-daemon@googlemail.com" }).type === "absence");

console.log("\n— texte nouveau et extrait —");
ok("texte nouveau : sans la citation sur deux lignes", R.texteNouveau("Oui.\n\n" + NOTRE_MESSAGE) === "Oui.");
ok("extrait : 200 caractères au plus", R.extraitReponse("mot ".repeat(200)).length <= 200);

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
