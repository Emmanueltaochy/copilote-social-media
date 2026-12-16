import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db, directoryEntries } from "@/db";
import { withApiKey } from "@/lib/api-auth";
import { creerBrouillon, ErreurAbby, TVA, trouverOuCreerClient, UNITES } from "@/lib/abby-ecriture";

/**
 * Crée un devis ou une facture EN BROUILLON dans Abby (client retrouvé ou créé),
 * à la demande de l'admin taochyagency.com, après le clic de confirmation
 * d'Emmanuel. Rien n'est finalisé ici : voir /api/facturation/finaliser.
 *
 *   POST /api/facturation/brouillon
 *   Authorization: Bearer tpk_…   (droit « admin:prospection »)
 *   { type: "devis"|"facture", client: { nom, email, adresse, codePostal, ville, pays, prospectId },
 *     lignes: [{ productId?, designation, quantite, prixHtCents, tva?, unite? }] }
 *
 * Réponse : { client: { id, nom, cree }, brouillon: { id, etat, totalHtCents, totalTtcCents, finalisable, manques } }
 */
export const dynamic = "force-dynamic";

const Corps = z.object({
  type: z.enum(["devis", "facture"]),
  client: z.object({
    nom: z.string().trim().min(1).max(160),
    email: z.string().trim().email().max(200).nullish(),
    adresse: z.string().trim().max(200).nullish(),
    codePostal: z.string().trim().max(12).nullish(),
    ville: z.string().trim().max(100).nullish(),
    pays: z.string().trim().regex(/^[A-Z]{2}$/).nullish(),
    prospectId: z.string().trim().regex(/^[a-z0-9-]{1,80}$/).nullish(),
  }),
  lignes: z
    .array(
      z.object({
        productId: z.string().trim().max(64).nullish(),
        designation: z.string().trim().min(1).max(200),
        quantite: z.number().positive().max(10_000),
        prixHtCents: z.number().int().min(0).max(10_000_000),
        tva: z.enum(TVA).nullish(),
        unite: z.enum(UNITES).nullish(),
      }),
    )
    .min(1)
    .max(20),
});

export const POST = withApiKey("admin:prospection", async (request) => {
  let brut: unknown;
  try {
    brut = await request.json();
  } catch {
    return Response.json({ error: "Le corps n'est pas du JSON valide." }, { status: 400 });
  }
  const lu = Corps.safeParse(brut);
  if (!lu.success) {
    return Response.json({ error: "Demande invalide.", details: lu.error.issues.map((i) => `${i.path.join(".")} : ${i.message}`) }, { status: 422 });
  }
  const { type, client, lignes } = lu.data;

  // La fiche Pilot du prospect (import de prospects.json) garde le client Abby : le suivant le réutilise.
  const [fiche] = client.prospectId
    ? await db
        .select({ id: directoryEntries.id, abbyCustomerId: directoryEntries.abbyCustomerId })
        .from(directoryEntries)
        .where(and(eq(directoryEntries.externalSource, "prospects"), eq(directoryEntries.externalId, client.prospectId)))
        .limit(1)
    : [];

  try {
    const c = await trouverOuCreerClient({ ...client, abbyId: fiche?.abbyCustomerId ?? null });
    if (fiche && !fiche.abbyCustomerId) {
      await db
        .update(directoryEntries)
        .set({ abbyCustomerId: c.id, updatedAt: new Date() })
        .where(and(eq(directoryEntries.id, fiche.id), isNull(directoryEntries.abbyCustomerId)));
    }
    const brouillon = await creerBrouillon(type, c.id, lignes);
    return Response.json({ client: c, brouillon }, { status: 201 });
  } catch (e) {
    if (e instanceof ErreurAbby) return Response.json({ error: e.message }, { status: e.statut });
    throw e;
  }
});
