import { withApiKey } from "@/lib/api-auth";
import { ErreurAbby, lireBrouillon } from "@/lib/abby-ecriture";

/**
 * L'état d'un document créé depuis l'admin (brouillon, finalisé, signé, payé…).
 *
 *   GET /api/facturation/document?id=…&type=devis|facture
 */
export const dynamic = "force-dynamic";

export const GET = withApiKey("admin:prospection", async (request) => {
  const q = new URL(request.url).searchParams;
  const id = q.get("id") ?? "";
  const type = q.get("type") === "facture" ? "facture" : "devis";
  if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) return Response.json({ error: "id invalide." }, { status: 422 });
  try {
    return Response.json({ document: await lireBrouillon(id, type) });
  } catch (e) {
    if (e instanceof ErreurAbby) return Response.json({ error: e.message }, { status: e.statut });
    throw e;
  }
});
