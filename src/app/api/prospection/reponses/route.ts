import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { db, directoryEntries, directoryEvents } from "@/db";
import { withApiKey } from "@/lib/api-auth";

/**
 * Les réponses des prospects de l'agent ventes, lues dans la boîte Gmail par le
 * relevé de Pilot (lecture seule, voir src/lib/gmail.ts), pour l'onglet
 * « Réponses et devis » de l'admin taochyagency.com.
 *
 *   GET /api/prospection/reponses[?jours=120]
 *   Authorization: Bearer tpk_…   (droit « admin:prospection »)
 *
 * Seules les fiches importées de prospects.json qui ont REÇU au moins un
 * e-mail de leur part sur la période sont renvoyées, avec les messages du fil
 * (sens, date, objet, extrait de 280 caractères, lien « Ouvrir dans Gmail »).
 * Jamais le corps complet, jamais une pièce jointe : Pilot ne les garde pas.
 */
export const dynamic = "force-dynamic";

export const GET = withApiKey("admin:prospection", async (request) => {
  const jours = Math.min(365, Math.max(7, Number(new URL(request.url).searchParams.get("jours")) || 120));
  const depuis = new Date(Date.now() - jours * 86_400_000);
  const recus = await db
    .selectDistinct({ entryId: directoryEvents.entryId })
    .from(directoryEvents)
    .innerJoin(directoryEntries, eq(directoryEntries.id, directoryEvents.entryId))
    .where(
      and(
        eq(directoryEntries.externalSource, "prospects"),
        eq(directoryEvents.source, "gmail"),
        eq(directoryEvents.kind, "email_entrant"),
        gte(directoryEvents.occurredAt, depuis),
      ),
    )
    .limit(200);
  const ids = recus.map((r) => r.entryId);
  if (!ids.length) return Response.json({ jours, reponses: [] });

  const [fiches, messages] = await Promise.all([
    db
      .select({ id: directoryEntries.id, prospectId: directoryEntries.externalId, nom: directoryEntries.name, email: directoryEntries.email })
      .from(directoryEntries)
      .where(inArray(directoryEntries.id, ids)),
    db
      .select()
      .from(directoryEvents)
      .where(
        and(
          inArray(directoryEvents.entryId, ids),
          eq(directoryEvents.source, "gmail"),
          inArray(directoryEvents.kind, ["email_entrant", "email_sortant"]),
          gte(directoryEvents.occurredAt, depuis),
        ),
      )
      .orderBy(desc(directoryEvents.occurredAt))
      .limit(2000),
  ]);

  const reponses = fiches.map((f) => ({
    prospectId: f.prospectId,
    nom: f.nom,
    email: f.email,
    messages: messages
      .filter((m) => m.entryId === f.id)
      .slice(0, 20)
      .map((m) => {
        const meta = m.meta as Record<string, unknown>;
        const de = meta.de as { email?: string; nom?: string | null } | undefined;
        return {
          sens: m.kind === "email_entrant" ? "recu" : "envoye",
          at: m.occurredAt.toISOString(),
          objet: m.title,
          extrait: m.body ?? "",
          de: de?.email ?? null,
          lien: typeof meta.lien === "string" ? meta.lien : null,
        };
      }),
  }));
  return Response.json({ jours, reponses });
});
