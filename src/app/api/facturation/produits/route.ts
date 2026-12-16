import { withApiKey } from "@/lib/api-auth";
import { ErreurAbby, produitsAbby } from "@/lib/abby-ecriture";

/**
 * Le catalogue de produits d'Abby, pour le formulaire de devis de l'admin
 * taochyagency.com (onglet « Réponses et devis »).
 *
 *   GET /api/facturation/produits
 *   Authorization: Bearer tpk_…   (clé portant le droit « admin:prospection »)
 */
export const dynamic = "force-dynamic";

export const GET = withApiKey("admin:prospection", async () => {
  try {
    return Response.json({ produits: await produitsAbby() });
  } catch (e) {
    if (e instanceof ErreurAbby) return Response.json({ error: e.message }, { status: e.statut });
    throw e;
  }
});
