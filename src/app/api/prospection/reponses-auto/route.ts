import { asc, gt } from "drizzle-orm";
import { db, prospectReplies } from "@/db";
import { withApiKey } from "@/lib/api-auth";

/**
 * Les réponses des prospects reconnues au relevé Gmail (STOP, réponse d'une
 * personne, absence, rebond : src/lib/reponses-prospects-regles.ts), pour la
 * file d'envoi de l'admin taochyagency.com, qui bloque aussitôt l'adresse.
 *
 *   GET /api/prospection/reponses-auto?apres=<seq>[&limite=200]
 *   Authorization: Bearer tpk_…   (droit « admin:prospection », la clé déjà collée dans l'admin)
 *
 * Lecture seule, par ordre d'arrivée (`seq`) : l'admin garde le dernier `seq`
 * traité et ne relit que la suite. Un extrait court, jamais le corps complet.
 */
export const dynamic = "force-dynamic";

export const GET = withApiKey("admin:prospection", async (request) => {
  const params = new URL(request.url).searchParams;
  const apres = Math.max(0, Math.floor(Number(params.get("apres")) || 0));
  const limite = Math.min(500, Math.max(1, Math.floor(Number(params.get("limite")) || 200)));
  const lignes = await db.select().from(prospectReplies).where(gt(prospectReplies.seq, apres)).orderBy(asc(prospectReplies.seq)).limit(limite);
  return Response.json({
    reponses: lignes.map((r) => ({
      seq: r.seq,
      messageId: r.messageId,
      recu: r.receivedAt.toISOString(),
      de: r.fromEmail,
      objet: r.subject,
      extrait: r.excerpt ?? "",
      type: r.kind,
      raison: r.reason,
      rebond: r.bounced,
      reponseA: r.replyTo,
      prospectId: r.prospectId,
    })),
    dernier: lignes.length ? lignes[lignes.length - 1].seq : apres,
    encore: lignes.length === limite,
  });
});
