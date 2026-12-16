import { withApiKey } from "@/lib/api-auth";
import { ErreurAbby, pdfDocument } from "@/lib/abby-ecriture";

/**
 * Le PDF d'un devis ou d'une facture créé depuis l'admin, pour le joindre au
 * message préparé (envois.php, à valider par Emmanuel).
 *
 *   GET /api/facturation/pdf?id=…
 */
export const dynamic = "force-dynamic";

export const GET = withApiKey("admin:prospection", async (request) => {
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) return Response.json({ error: "id invalide." }, { status: 422 });
  try {
    const pdf = await pdfDocument(id);
    return new Response(pdf, { headers: { "Content-Type": "application/pdf", "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof ErreurAbby) return Response.json({ error: e.message }, { status: e.statut });
    throw e;
  }
});
