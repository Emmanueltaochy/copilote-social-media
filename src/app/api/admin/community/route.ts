import { withApiKey } from "@/lib/api-auth";
import { pointCommunity } from "@/lib/admin-lecture";

/**
 * Le point « community » de Jarvis (admin taochyagency.com) : pour chaque
 * client actif du pôle social, publiés ce mois, programmés d'ici la fin du
 * mois, objectif, statut (retard, à jour, avance, sans objectif), validations
 * et retours en attente, échecs, prochaines publications.
 *
 *   GET /api/admin/community
 *   Authorization: Bearer tpk_…   (droit « admin:lecture », ou « admin:prospection »)
 *
 * La règle du statut est renvoyée en clair (champ « regle »). Lecture seule.
 */
export const dynamic = "force-dynamic";

export const GET = withApiKey(["admin:lecture", "admin:prospection"], async () => {
  return Response.json(await pointCommunity(), { headers: { "Cache-Control": "no-store" } });
});
