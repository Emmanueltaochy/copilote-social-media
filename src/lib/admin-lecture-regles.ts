import type { PaceKey } from "./pacing";

/*
 * Les règles des deux lectures de l'admin taochyagency.com (Jarvis) :
 *   - les chiffres du point commercial : facturé ce mois-ci, devis en attente ;
 *   - le point « community » : où en est chaque client sur son objectif du mois.
 *
 * Fonctions pures, sans base ni réseau, pour être vérifiées par
 * scripts/test-admin-lecture.mjs sur de fausses données. Aucun chiffre n'est
 * inventé : une donnée absente reste nulle et l'admin le dit à voix haute.
 */

/* ------------------------------------------------------------ le mois -- */

/** La Réunion : UTC+4 toute l'année (pas d'heure d'été). */
const DECALAGE_REUNION_MS = 4 * 3_600_000;

/** Début et fin (exclue) du mois en cours à La Réunion, en instants UTC. */
export function moisReunion(maintenant: Date): { debut: Date; fin: Date; cle: string } {
  const local = new Date(maintenant.getTime() + DECALAGE_REUNION_MS);
  const an = local.getUTCFullYear();
  const mois = local.getUTCMonth();
  return {
    debut: new Date(Date.UTC(an, mois, 1) - DECALAGE_REUNION_MS),
    fin: new Date(Date.UTC(an, mois + 1, 1) - DECALAGE_REUNION_MS),
    cle: `${an}-${String(mois + 1).padStart(2, "0")}`,
  };
}

/* ------------------------------------------------- facturé et devis -- */

/** Un document Abby réduit à ce qui sert ici (voir AbbyDoc dans abby.ts). */
export type DocAbby = {
  type: string;
  state: string;
  number: string;
  customerName: string;
  /** TTC, centimes. */
  amountCents: number;
  /** HT, centimes, quand Abby le donne. */
  amountHtCents: number | null;
  emittedAt: Date | null;
};

export type Total = {
  nombre: number;
  ttcCents: number;
  /** Null dès qu'un document n'a pas de montant hors taxes : on ne le devine pas. */
  htCents: number | null;
};

function totaliser(docs: DocAbby[]): Total {
  let ht: number | null = 0;
  let ttc = 0;
  for (const d of docs) {
    ttc += d.amountCents;
    ht = ht === null || d.amountHtCents === null ? null : ht + d.amountHtCents;
  }
  return { nombre: docs.length, ttcCents: ttc, htCents: ht };
}

/**
 * Facturé ce mois-ci : les factures finalisées ou payées (pas les brouillons,
 * pas les avoirs ni les acomptes) dont la date d'émission tombe dans le mois
 * en cours, heure de La Réunion.
 */
export function factureDuMois(docs: DocAbby[], maintenant: Date): Total & { mois: string } {
  const { debut, fin, cle } = moisReunion(maintenant);
  const du = docs.filter(
    (d) =>
      d.type === "invoice" &&
      (d.state === "finalized" || d.state === "paid") &&
      d.emittedAt !== null &&
      d.emittedAt >= debut &&
      d.emittedAt < fin,
  );
  return { ...totaliser(du), mois: cle };
}

export type DevisEnAttente = Total & {
  liste: { numero: string; client: string; ttcCents: number; htCents: number | null; emisLe: string | null }[];
};

/**
 * Devis en attente : finalisés (envoyés au client), ni signés ni refusés.
 * Les plus récents d'abord.
 */
export function devisEnAttente(docs: DocAbby[]): DevisEnAttente {
  const en = docs
    .filter((d) => d.type === "estimate" && d.state === "finalized")
    .sort((a, b) => (b.emittedAt?.getTime() ?? 0) - (a.emittedAt?.getTime() ?? 0));
  return {
    ...totaliser(en),
    liste: en.map((d) => ({
      numero: d.number,
      client: d.customerName,
      ttcCents: d.amountCents,
      htCents: d.amountHtCents,
      emisLe: d.emittedAt ? new Date(d.emittedAt.getTime() + DECALAGE_REUNION_MS).toISOString().slice(0, 10) : null,
    })),
  };
}

/* ------------------------------------------------ le point community -- */

export type StatutCommunity = "retard" | "a_jour" | "avance" | "sans_objectif";

export const REGLE_COMMUNITY =
  "Couverture du mois = publiés ce mois + programmés d'ici la fin du mois. " +
  "En retard : les publiés sont sous le rythme attendu à ce jour (objectif × part du mois écoulée, à plus de 10 % près, règle pace() de Pilot) " +
  "ET la couverture n'atteint pas l'objectif. En avance : la couverture atteint l'objectif et les publiés sont au-dessus du rythme (plus de 10 %). " +
  "À jour : tout le reste. Sans objectif : pas de nombre de contenus par mois noté dans Pilot.";

/**
 * Le statut d'un client pour le point community.
 *
 * @param objectif  contenus dus par mois (clients.contentTarget) ; 0 = pas d'objectif
 * @param publies   contenus publiés ce mois-ci
 * @param programmes contenus programmés, pas encore publiés, d'ici la fin du mois
 * @param rythme    la clé rendue par pace(publies, objectif) de Pilot
 * @param attendu   publiés attendus à ce jour, selon pace() (objectif × part du mois écoulée)
 */
export function statutCommunity(objectif: number, publies: number, programmes: number, rythme: PaceKey, attendu: number) {
  if (objectif <= 0) {
    return { statut: "sans_objectif" as StatutCommunity, couverture: publies + programmes, manque: null, retardADate: null };
  }
  const couverture = publies + programmes;
  const manque = Math.max(0, objectif - couverture);
  const sousLeRythme = rythme === "risk" || rythme === "late";
  const statut: StatutCommunity = sousLeRythme && manque > 0 ? "retard" : couverture >= objectif && rythme === "ahead" ? "avance" : "a_jour";
  return { statut, couverture, manque, retardADate: Math.max(0, Math.round(attendu - publies)) };
}

/** L'ordre du point : les retards d'abord (le plus gros manque en tête), puis à jour, avance, sans objectif. */
export const ORDRE_STATUT: Record<StatutCommunity, number> = { retard: 0, a_jour: 1, avance: 2, sans_objectif: 3 };
