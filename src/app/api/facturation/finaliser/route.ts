import { z } from "zod";
import { withApiKey } from "@/lib/api-auth";
import { ErreurAbby, finaliser } from "@/lib/abby-ecriture";

/**
 * Finalise un brouillon créé par /api/facturation/brouillon : la note (le lien
 * de paiement Stripe) est ajoutée au pied du document, puis Abby lui donne son
 * numéro légal. Un document déjà finalisé est renvoyé tel quel.
 *
 *   POST /api/facturation/finaliser
 *   Authorization: Bearer tpk_…   (droit « admin:prospection »)
 *   { id, type: "devis"|"facture", note }
 */
export const dynamic = "force-dynamic";

const Corps = z.object({
  id: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9-]+$/),
  type: z.enum(["devis", "facture"]),
  note: z.string().max(1000).default(""),
});

export const POST = withApiKey("admin:prospection", async (request) => {
  let brut: unknown;
  try {
    brut = await request.json();
  } catch {
    return Response.json({ error: "Le corps n'est pas du JSON valide." }, { status: 400 });
  }
  const lu = Corps.safeParse(brut);
  if (!lu.success) return Response.json({ error: "Demande invalide." }, { status: 422 });
  try {
    return Response.json({ document: await finaliser(lu.data.id, lu.data.type, lu.data.note) });
  } catch (e) {
    if (e instanceof ErreurAbby) return Response.json({ error: e.message }, { status: e.statut });
    throw e;
  }
});
