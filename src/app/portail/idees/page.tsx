import { desc, eq } from "drizzle-orm";
import { db, clientIdeas } from "@/db";
import { Card } from "@/components/ui/Card";
import { StatusPill } from "@/components/ui/primitives";
import { contextePortail } from "@/lib/portail";
import { requireUser } from "@/lib/auth";
import { supprimerIdee } from "../actions-idees";
import { FormulaireIdee } from "./Formulaire";

export const dynamic = "force-dynamic";

const STATUT: Record<string, { label: string; tone: "info" | "neutral" | "ok" }> = {
  nouvelle: { label: "Nouvelle", tone: "info" },
  retenue: { label: "Retenue par l'équipe", tone: "neutral" },
  realisee: { label: "Réalisée", tone: "ok" },
};

/**
 * La boîte à idées : un mur partagé entre le client et l'agence.
 *
 * Tout le monde y écrit — le gérant, ses collaborateurs qui ont un accès, et
 * l'équipe de l'agence — et tout le monde voit tout. Une idée « retenue »
 * montre au client qu'elle a été lue ; « réalisée », qu'elle est devenue un
 * contenu.
 */
export default async function IdeesPage() {
  const { client, config } = await contextePortail();
  const moi = await requireUser();
  const idees = await db
    .select()
    .from(clientIdeas)
    .where(eq(clientIdeas.clientId, client.id))
    .orderBy(desc(clientIdeas.createdAt))
    .limit(200);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-[2px]">
        <span className="eyebrow text-ink-3">{client.shortName}</span>
        <h1 className="text-[30px] leading-[1.1] font-bold tracking-[-0.03em] sm:text-[36px]">Idées</h1>
        <p className="text-lead text-ink-2">
          Une idée de post, de vidéo, une actualité à partager ? Notez-la ici dès qu&apos;elle vous
          vient : toute l&apos;équipe la voit et s&apos;en sert pour préparer vos contenus.
        </p>
      </div>

      <Card className="p-4 sm:p-6">
        <FormulaireIdee accent={config.primaryColor} />
      </Card>

      {idees.length === 0 ? (
        <Card className="p-6">
          <p className="text-lead text-ink-2">Aucune idée pour l&apos;instant. La première, c&apos;est la vôtre ?</p>
        </Card>
      ) : (
        <Card>
          {idees.map((i) => {
            const s = STATUT[i.status] ?? STATUT.nouvelle;
            // L'auteur retire la sienne ; l'équipe peut retirer n'importe laquelle.
            const peutRetirer = moi.role !== "client" || i.authorId === moi.id;
            return (
              <div key={i.id} className="flex flex-col gap-2 border-b border-line px-4 py-4 last:border-b-0 sm:px-6">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-base font-semibold">
                    {i.fromAgency ? `${i.authorName} (équipe)` : i.authorName}
                  </span>
                  <span className="text-small text-ink-3">
                    {i.createdAt.toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}
                  </span>
                  <span className="flex-1" />
                  <StatusPill tone={s.tone}>{s.label}</StatusPill>
                </div>
                <p className="whitespace-pre-wrap text-lead text-ink">{i.body}</p>
                {peutRetirer ? (
                  <form action={supprimerIdee}>
                    <input type="hidden" name="id" value={i.id} />
                    <button type="submit" className="cursor-pointer border-none bg-transparent p-0 text-small text-ink-3 underline hover:text-alert">
                      Retirer
                    </button>
                  </form>
                ) : null}
              </div>
            );
          })}
        </Card>
      )}
    </div>
  );
}
