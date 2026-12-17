import { withApiKey } from "@/lib/api-auth";
import { chiffresAgence } from "@/lib/admin-lecture";

/**
 * Les chiffres du point commercial de Jarvis (admin taochyagency.com), lus
 * côté serveur par l'admin, jamais par un navigateur.
 *
 *   GET /api/admin/chiffres
 *   Authorization: Bearer tpk_…   (droit « admin:lecture », ou « admin:prospection »)
 *
 * Réponse : { le, revenu, facture, devis, regles } ; chaque source vaut
 * { etat: "ok", valeur } ou { etat: "non_relie" | "erreur" | "pas_encore", message }.
 * Montants en centimes. Lecture seule : rien n'est écrit, ni chez Abby ni dans Pilot.
 */
export const dynamic = "force-dynamic";

export const GET = withApiKey(["admin:lecture", "admin:prospection"], async () => {
  return Response.json(await chiffresAgence(), { headers: { "Cache-Control": "no-store" } });
});
