/*
 * Les réponses des prospects de l'agent ventes, reconnues au relevé Gmail :
 * STOP (ne plus jamais écrire), réponse d'une personne (plus de relance
 * automatique, à trier par Emmanuel), absence ou accusé de réception (rien),
 * rebond (adresse invalide : plus d'envoi vers elle).
 *
 * Volontairement isolé (aucun import), comme gmail-regles.ts : le script
 * scripts/test-reponses-prospects.mjs charge ce fichier tel quel.
 *
 * Seul le texte NOUVEAU du message compte : la citation du message d'origine
 * (« Le … a écrit : », lignes « > », « De : … », « -----Original Message----- »),
 * la signature marquée « -- » et notre propre ligne « … répondez simplement
 * STOP » sont retirées avant de chercher un STOP. Un prospect qui répond
 * « Oui, intéressé » sous notre message cité n'est donc jamais pris pour un STOP.
 */

export type TypeReponse = "stop" | "reponse" | "absence" | "rebond";

export type Classement = { type: TypeReponse; raison: string; rebond: string[] };

/** Minuscules, sans accents, apostrophes droites, espaces resserrés. */
export function normaliser(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[\u2019\u2018`´]/g, "'")
    .replace(/[\u00a0\u202f]/g, " ");
}

/* ------------------------------------------------------- texte nouveau -- */

/** Une ligne qui ouvre la citation du message précédent. */
const DEBUT_CITATION = [
  /^(le|on) .{3,200}(a ecrit|wrote)\s*:?\s*$/,
  /^-{2,}\s*(original message|message d'origine|message original|forwarded message|message transfere)\s*-{2,}/,
  /^_{5,}\s*$/,
  /^(de|from|envoye|sent|expediteur)\s*:\s*.+(@|\d{4})/,
  /^envoye (de|depuis) mon (iphone|ipad|android|mobile|smartphone)/,
  /^sent from my /,
  /^(obtenir|get) outlook pour /,
];

/** « Le mer. 17 déc. 2026 à 10:02, Emmanuel <…> a » + « écrit : » à la ligne suivante (Gmail coupe la ligne). */
const CITATION_SUR_DEUX_LIGNES = /^(le|on) .{3,200}$/;
const FIN_CITATION_DEUX = /^(a ecrit|ecrit|wrote)\s*:?\s*$/;

/**
 * Le texte écrit par l'expéditeur : tout ce qui précède la citation et la
 * signature marquée « -- », sans les lignes citées (« > »). 4 000 caractères au plus.
 */
export function texteNouveau(texte: string): string {
  const lignes = texte.replace(/\r\n?/g, "\n").split("\n");
  const garde: string[] = [];
  for (let i = 0; i < lignes.length; i++) {
    const brute = lignes[i].trimEnd();
    const n = normaliser(brute.trim());
    if (brute === "--" || brute === "-- ") break;
    if (DEBUT_CITATION.some((re) => re.test(n))) break;
    if (CITATION_SUR_DEUX_LIGNES.test(n) && FIN_CITATION_DEUX.test(normaliser((lignes[i + 1] ?? "").trim()))) break;
    if (/^\s*>/.test(brute)) continue;
    garde.push(brute);
    if (garde.join("\n").length > 4000) break;
  }
  return garde.join("\n").trim();
}

/** Nos propres phrases de retrait, au cas où la citation n'aurait pas été reconnue. */
const NOTRE_LIGNE_STOP = [
  /si vous ne souhaitez plus recevoir de messages? de ma part,? repondez (simplement )?(par )?["«]?\s*stop\s*["»]?\.?/g,
  /repondez (simplement |juste )?(par )?["«]?\s*stop\s*["»]?/g,
  /if now isn't the right time, just let me know and i won't contact you again\.?/g,
  /reply ["«]?stop["»]? to unsubscribe/g,
];

/* ----------------------------------------------------------- les mots -- */

const STOP_TEXTE: RegExp[] = [
  // « STOP », « stop. », « Stop merci » — pas « non-stop », pas « stopper le moteur »
  /(^|[^a-z0-9-])stop($|[^a-z0-9-])/,
  /ne plus (me |nous )?(re)?(contacter|ecrire|solliciter|deranger|relancer|envoyer)/,
  /ne (plus|pas) (recevoir|etre (re)?contacte|etre sollicite|etre relance)/,
  /ne (souhaite|souhaitons|veux|voulons|desire|desirons|voudrais|souhaiterais)( vraiment)? (plus|pas) (recevoir|etre (re)?contacte|etre sollicite|etre relance|de (vos )?(mails|e-?mails|messages))/,
  /(merci|veuillez|svp|s'il vous plait|je vous prie) de ne plus/,
  /ne (m|nous)'(ecrivez|envoyez|relancez) plus/,
  /ne (me|nous) (contactez|recontactez|relancez|sollicitez|derangez) plus/,
  /desinscri|desabonn|unsubscribe|remove me|opt[ -]?out|take me off/,
  /retirez[- ](moi|nous|mon adresse)|retirer (moi|mon adresse|mon e-?mail|mon mail|nos coordonnees|mes coordonnees)|me retirer de/,
  /(supprimez|supprimer|effacez|effacer) (mon adresse|mes coordonnees|mon e-?mail|nos coordonnees|de votre (liste|fichier|base))/,
  // « Pas intéressé » vaut STOP définitif (décision d'Emmanuel, 2026-12-17) — pas « si vous n'êtes pas intéressé, … »
  /(^|[^a-z])(je ne suis |nous ne sommes |ne suis |ne sommes )?(pas|plus) interesse(e|s|es)?($|[^a-z])(?!.*\?)/,
  /(ca|cela|ceci|votre offre|votre proposition) ne (m|nous)'interesse (pas|plus)/,
  /\bnot interested\b/,
];

/** L'objet seul suffit : « STOP », notre lien de désinscription « Ne plus me contacter ». */
const STOP_OBJET = /^(stop|ne plus me contacter|unsubscribe|desinscription|desabonnement|desinscrire)\b/;

const OBJET_ABSENCE =
  /^(reponse automatique|reponse auto|automatic reply|auto(matic)?[- ]?reply|autoreply|auto ?:|out of (the )?office|absent|absence|en conge|conges|accuse de reception|votre (message|demande|mail) a bien|nous avons bien recu|thank you for (your )?(email|message|contacting)|merci pour votre (message|mail|e-mail))/;

const TEXTE_AUTOMATIQUE = [
  /(ceci est|ce message est) (un message|une reponse) automatique/,
  /(message|reponse) (genere|envoye)e? automatiquement/,
  /accuse de reception/,
  /nous avons bien recu votre (message|mail|e-?mail|demande)/,
  /votre (message|mail|e-?mail|demande) a bien ete (recu|recue|transmis|transmise|enregistre)/,
  /this is an automatic|auto-?generated|automated (reply|response)/,
  /je (suis|serai) (actuellement )?(absent|absente|en conge|en conges|en vacances|en deplacement)/,
  /(i am|i'm) (currently )?(out of (the )?office|away|on (holiday|vacation|leave))/,
  /nous sommes (actuellement )?(fermes|en conge|en conges)/,
];

const EXPEDITEUR_REBOND = /^(mailer-daemon|mail-daemon|postmaster|mail-delivery|maildelivery|bounces?)([+._-].*)?@/;
const OBJET_REBOND =
  /(undeliver|undelivered|delivery status notification|mail delivery (failed|failure|subsystem)|delivery (has )?failed|failure notice|returned mail|returned to sender|non remis|non distribu|echec de (la )?(remise|distribution|livraison)|impossible de (remettre|distribuer)|adresse introuvable|address not found|delivery failure)/;
const OBJET_RETARD = /(delay|delayed|retard|warning|avertissement|en attente de distribution)/;

/* ------------------------------------------------------------ rebonds -- */

const ADRESSE = /[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;

/**
 * Les adresses en échec d'un rebond : en-tête X-Failed-Recipients, sinon
 * « Final-Recipient: rfc822; … » / « Original-Recipient », sinon les adresses
 * citées dans le texte (hors serveurs de messagerie et adresses d'Emmanuel).
 * Trois au plus.
 */
export function adressesEnEchec(texte: string, enTetes: Map<string, string[]>, ignorer: (adresse: string) => boolean = () => false): string[] {
  const propres = (l: string[]) =>
    [...new Set(l.map((a) => a.toLowerCase().replace(/^[<"'(]+|[>"'),.;:]+$/g, "")))].filter(
      (a) => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(a) && !EXPEDITEUR_REBOND.test(a) && !ignorer(a),
    );
  const entete = propres((enTetes.get("x-failed-recipients") ?? []).flatMap((v) => v.match(ADRESSE) ?? []));
  if (entete.length) return entete.slice(0, 3);
  const rapport = propres([...texte.matchAll(/(?:final|original)-recipient\s*:\s*rfc822\s*;\s*<?([^\s<>;]+@[^\s<>;]+)/gi)].map((m) => m[1]));
  if (rapport.length) return rapport.slice(0, 3);
  return propres(texte.match(ADRESSE) ?? []).slice(0, 3);
}

/* ---------------------------------------------------------- le verdict -- */

/**
 * Le type d'un message reçu d'un prospect (ou d'un serveur de messagerie) :
 *   1. rebond : expéditeur mailer-daemon / postmaster, rapport de remise
 *      (multipart/report), X-Failed-Recipients ou objet « Undeliverable »,
 *      « Non remis »… — un simple retard de remise n'est qu'un message automatique ;
 *   2. absence : réponse automatique (Auto-Submitted, X-Autoreply, Precedence),
 *      objet « Réponse automatique », « Absent », accusé de réception… ;
 *   3. stop : demande d'arrêt dans l'objet ou dans le TEXTE NOUVEAU ;
 *   4. reponse : tout le reste.
 */
export function classerReponse(m: {
  objet: string | null | undefined;
  texte: string | null | undefined;
  expediteur: string | null | undefined;
  enTetes?: Map<string, string[]>;
  rapportDeRemise?: boolean;
  ignorer?: (adresse: string) => boolean;
}): Classement {
  const enTetes = m.enTetes ?? new Map<string, string[]>();
  const objetBrut = normaliser((m.objet ?? "").replace(/\s+/g, " ").trim());
  const objet = objetBrut.replace(/^\s*((re|tr|fwd?|fw|aw|wg)\s*:\s*)+/i, "").trim();
  const texte = m.texte ?? "";
  const de = (m.expediteur ?? "").trim().toLowerCase();

  const rebond =
    EXPEDITEUR_REBOND.test(de) || Boolean(m.rapportDeRemise) || enTetes.has("x-failed-recipients") || OBJET_REBOND.test(objetBrut);
  if (rebond) {
    if (OBJET_RETARD.test(objetBrut) && !enTetes.has("x-failed-recipients")) return { type: "absence", raison: "retard de remise (pas un échec)", rebond: [] };
    const adresses = adressesEnEchec(texte, enTetes, m.ignorer);
    return adresses.length
      ? { type: "rebond", raison: "message non remis", rebond: adresses }
      : { type: "absence", raison: "rebond sans adresse reconnue", rebond: [] };
  }

  const auto = (enTetes.get("auto-submitted") ?? []).some((v) => v && v.toLowerCase() !== "no");
  const precedence = (enTetes.get("precedence") ?? []).some((v) => /\b(auto_reply|bulk|junk)\b/i.test(v));
  if (auto || precedence || enTetes.has("x-autoreply") || enTetes.has("x-autorespond")) return { type: "absence", raison: "réponse automatique (en-têtes)", rebond: [] };
  if (OBJET_ABSENCE.test(objet)) return { type: "absence", raison: "réponse automatique (objet)", rebond: [] };

  let nouveau = normaliser(texteNouveau(texte));
  for (const re of NOTRE_LIGNE_STOP) nouveau = nouveau.replace(re, " ");
  nouveau = nouveau.replace(/[ \t]+/g, " ");

  if (STOP_OBJET.test(objet)) return { type: "stop", raison: "objet", rebond: [] };
  const mot = STOP_TEXTE.find((re) => re.test(nouveau));
  if (mot) return { type: "stop", raison: "demande d'arrêt dans la réponse", rebond: [] };

  if (TEXTE_AUTOMATIQUE.some((re) => re.test(nouveau))) return { type: "absence", raison: "réponse automatique (texte)", rebond: [] };
  return { type: "reponse", raison: "réponse d'une personne", rebond: [] };
}

/** Un extrait court du texte nouveau (affiché à Emmanuel et inscrit dans l'historique). */
export function extraitReponse(texte: string, max = 200): string {
  const net = texteNouveau(texte).replace(/\s+/g, " ").trim();
  if (net.length <= max) return net;
  const coupe = net.slice(0, max - 1);
  const espace = coupe.lastIndexOf(" ");
  return `${(espace > max * 0.6 ? coupe.slice(0, espace) : coupe).trimEnd()}…`;
}
