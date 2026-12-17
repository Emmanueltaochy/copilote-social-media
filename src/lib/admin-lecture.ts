import "server-only";

import { and, asc, eq, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { comments, contents, db, users } from "@/db";
import { listAwaitingApproval, listClientsWithPace } from "@/db/queries";
import { abbyRaccorde, devisFinalises, facturesRecentes } from "@/lib/abby";
import { devisEnAttente, factureDuMois, ORDRE_STATUT, REGLE_COMMUNITY, statutCommunity } from "@/lib/admin-lecture-regles";
import { monthRange } from "@/lib/pacing";
import { vueRevenu } from "@/lib/revenu";
import { adMonthByClient, type AdMonth } from "@/db/pubs-queries";
import { pubDuMois, REGLE_PUB_DU_MOIS } from "@/lib/pubs-regles";

/*
 * Ce que l'admin taochyagency.com (Jarvis) lit dans Pilot, en lecture seule.
 * Les calculs sont ceux de Pilot : le revenu mensuel est celui de la page
 * /revenu (vueRevenu), le rythme celui du cockpit (listClientsWithPace → pace()).
 * Une source illisible est signalée telle quelle (etat + message), jamais
 * remplacée par un zéro.
 */

/* --------------------------------------------- les chiffres commerciaux -- */

type Source<T> = { etat: "ok"; valeur: T } | { etat: "non_relie" | "erreur" | "pas_encore"; message: string };

export async function chiffresAgence(maintenant = new Date()) {
  // 1. Revenu mensuel récurrent : exactement la page /revenu.
  let revenu: Source<{ preleveCents: number; horsTaxesCents: number; abonnements: number; ignores: number; base: "ht" | "ttc"; objectifCents: number; sansPrelevement: { nombre: number; totalCents: number }; releveLe: string | null }>;
  try {
    const v = await vueRevenu(maintenant);
    if (v.etat === "non_relie") revenu = { etat: "non_relie", message: "GoCardless n'est pas relié à Pilot." };
    else if (v.etat === "illisible") revenu = { etat: "erreur", message: "La clé GoCardless enregistrée dans Pilot est illisible." };
    else if (v.etat === "pas_encore") revenu = { etat: "pas_encore", message: v.erreur ?? "GoCardless n'a pas encore été relevé." };
    else
      revenu = {
        etat: "ok",
        valeur: {
          preleveCents: v.actuel.preleveCents,
          horsTaxesCents: v.actuel.horsTaxesCents,
          abonnements: v.actuel.abonnements,
          ignores: v.actuel.ignores.length,
          base: v.reglages.base === "ht" ? "ht" : "ttc",
          objectifCents: v.reglages.objectifCents,
          sansPrelevement: { nombre: v.sansPrelevement.lignes.length, totalCents: v.sansPrelevement.totalCents },
          releveLe: v.dernierReleve ? v.dernierReleve.toISOString() : null,
        },
      };
  } catch (e) {
    console.error("[pilot] admin chiffres : revenu", e);
    revenu = { etat: "erreur", message: "Le calcul du revenu mensuel a échoué." };
  }

  // 2 et 3. Abby : facturé ce mois-ci, devis en attente.
  let facture: Source<ReturnType<typeof factureDuMois>>;
  let devis: Source<ReturnType<typeof devisEnAttente>>;
  if (!(await abbyRaccorde())) {
    facture = devis = { etat: "non_relie", message: "Abby n'est pas raccordé à Pilot." };
  } else {
    const [f, d] = await Promise.allSettled([facturesRecentes(), devisFinalises()]);
    facture = f.status === "fulfilled" ? { etat: "ok", valeur: factureDuMois(f.value, maintenant) } : { etat: "erreur", message: (f.reason as Error)?.message || "Abby ne répond pas." };
    devis = d.status === "fulfilled" ? { etat: "ok", valeur: devisEnAttente(d.value) } : { etat: "erreur", message: (d.reason as Error)?.message || "Abby ne répond pas." };
  }

  return {
    le: maintenant.toISOString(),
    revenu,
    facture,
    devis,
    regles: {
      revenu: "Page /revenu de Pilot : somme des abonnements GoCardless actifs ramenés au mois (montants prélevés, TTC) ; hors taxes estimé avec le taux de TVA réglé.",
      facture: "Factures Abby finalisées ou payées émises ce mois-ci (heure de La Réunion), brouillons, avoirs et acomptes exclus ; TTC, et HT quand Abby le donne.",
      devis: "Devis Abby finalisés (envoyés), ni signés ni refusés.",
    },
  };
}

/* --------------------------------------------------- le point community -- */

const quand = (d: Date | null) => (d ? d.toISOString() : null);

export async function pointCommunity(maintenant = new Date()) {
  const { end } = monthRange(maintenant);
  const paced = await listClientsWithPace(maintenant, "social");
  const ids = paced.map((c) => c.id);
  if (ids.length === 0) {
    return { le: maintenant.toISOString(), regle: REGLE_COMMUNITY, clients: [], synthese: { clients: 0, retard: 0, a_jour: 0, avance: 0, sans_objectif: 0 } };
  }

  // Publicité Meta du mois (Metricool) : une lecture en panne ne bloque pas le point.
  const pubs = await adMonthByClient(undefined, maintenant).catch(() => null as Map<string, AdMonth> | null);

  const [programmes, attente, retours, echecs, prochaines, enPreparation] = await Promise.all([
    // Programmés d'ici la fin du mois, pas encore publiés.
    db
      .select({ clientId: contents.clientId, n: sql<number>`count(*)::int` })
      .from(contents)
      .where(and(inArray(contents.clientId, ids), isNull(contents.publishedAt), gte(contents.scheduledAt, maintenant), lt(contents.scheduledAt, end), sql`${contents.status} <> 'manque'`))
      .groupBy(contents.clientId),
    listAwaitingApproval(),
    // Retours du client (portail) pas encore traités.
    db
      .select({ clientId: contents.clientId, n: sql<number>`count(*)::int` })
      .from(comments)
      .innerJoin(contents, eq(contents.id, comments.contentId))
      .innerJoin(users, eq(users.id, comments.authorId))
      .where(and(inArray(contents.clientId, ids), eq(users.role, "client"), eq(comments.status, "ouvert")))
      .groupBy(contents.clientId),
    // Publications en échec (Metricool) ou manquées (heure passée, rien de publié), sur 30 jours.
    db
      .select({ clientId: contents.clientId, titre: contents.title, date: contents.scheduledAt, etat: contents.metricoolState, statut: contents.status, blocage: contents.publishBlocker })
      .from(contents)
      .where(
        and(
          inArray(contents.clientId, ids),
          isNull(contents.publishedAt),
          gte(contents.scheduledAt, new Date(maintenant.getTime() - 30 * 86_400_000)),
          or(inArray(contents.metricoolState, ["erreur", "partiel"]), and(lt(contents.scheduledAt, maintenant), inArray(contents.status, ["pret", "manque"]))),
        ),
      )
      .orderBy(asc(contents.scheduledAt)),
    // Prochaines publications programmées.
    db
      .select({ clientId: contents.clientId, titre: contents.title, date: contents.scheduledAt, reseau: contents.network, statut: contents.status })
      .from(contents)
      .where(and(inArray(contents.clientId, ids), isNull(contents.publishedAt), gte(contents.scheduledAt, maintenant), sql`${contents.status} <> 'manque'`))
      .orderBy(asc(contents.scheduledAt))
      .limit(60),
    // En préparation sans date : la réserve pour combler un manque.
    db
      .select({ clientId: contents.clientId, n: sql<number>`count(*)::int` })
      .from(contents)
      .where(and(inArray(contents.clientId, ids), isNull(contents.publishedAt), isNull(contents.scheduledAt), sql`${contents.status} in ('brief','tournage','derush','creation','revision','validation','pret')`))
      .groupBy(contents.clientId),
  ]);

  const compte = (rows: { clientId: string; n: number }[]) => new Map(rows.map((r) => [r.clientId, r.n]));
  const nProg = compte(programmes);
  const nRetours = compte(retours);
  const nPrep = compte(enPreparation);

  const lignes = paced.map((c) => {
    const prog = nProg.get(c.id) ?? 0;
    const s = statutCommunity(c.contentTarget, c.done, prog, c.pace.key, c.pace.expected);
    const att = attente.filter((a) => a.content.clientId === c.id);
    const ech = echecs.filter((e) => e.clientId === c.id);
    return {
      id: c.id,
      nom: c.shortName,
      objectif: c.contentTarget > 0 ? c.contentTarget : null,
      publies: c.done,
      programmes: prog,
      couverture: s.couverture,
      manque: s.manque,
      attenduADate: c.contentTarget > 0 ? Math.round(c.pace.expected * 10) / 10 : null,
      retardADate: s.retardADate,
      statut: s.statut,
      rythmePilot: c.pace.key,
      modePublication: c.publishMode,
      rythme: { creneauxParSemaine: c.postingPlan.length, creneaux: c.postingPlan.map((p) => ({ jour: p.day, heure: p.time, type: p.kind, reseaux: p.networks })) },
      enAttenteValidation: { nombre: att.length, plusAncienJours: att.reduce((m, a) => Math.max(m, a.waitingDays ?? 0), 0) },
      retoursNonTraites: nRetours.get(c.id) ?? 0,
      enPreparationSansDate: nPrep.get(c.id) ?? 0,
      echecs: ech.map((e) => ({ titre: e.titre, date: quand(e.date), raison: e.etat === "erreur" || e.etat === "partiel" ? `Metricool : ${e.etat}` : e.blocage || "heure passée, rien de publié" })),
      prochaines: prochaines.filter((p) => p.clientId === c.id).slice(0, 3).map((p) => ({ titre: p.titre, date: quand(p.date), reseau: p.reseau, statut: p.statut })),
      publiciteMeta: pubs ? pubDuMois(pubs.get(c.id) ?? null) : { etat: "erreur" as const, message: "lecture des pubs impossible" },
    };
  });
  lignes.sort((a, b) => ORDRE_STATUT[a.statut] - ORDRE_STATUT[b.statut] || (b.manque ?? 0) - (a.manque ?? 0) || a.nom.localeCompare(b.nom, "fr"));

  const n = (st: string) => lignes.filter((l) => l.statut === st).length;
  return {
    le: maintenant.toISOString(),
    regle: REGLE_COMMUNITY,
    reglePublicite: REGLE_PUB_DU_MOIS,
    finDuMois: end.toISOString(),
    synthese: { clients: lignes.length, retard: n("retard"), a_jour: n("a_jour"), avance: n("avance"), sans_objectif: n("sans_objectif") },
    clients: lignes,
    prochaines: prochaines.slice(0, 6).map((p) => ({ client: paced.find((c) => c.id === p.clientId)?.shortName ?? "", titre: p.titre, date: quand(p.date), reseau: p.reseau })),
  };
}

