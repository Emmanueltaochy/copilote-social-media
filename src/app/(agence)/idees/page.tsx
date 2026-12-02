import { desc, eq } from "drizzle-orm";
import { db, clientIdeas, clients } from "@/db";
import { requireStaff } from "@/lib/auth";
import { scopedClient } from "@/lib/scope";
import { PageHeader } from "@/components/shell/Screen";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusPill } from "@/components/ui/primitives";
import { statutIdeeAgence } from "./actions";

export const dynamic = "force-dynamic";

const LIBELLE: Record<string, { label: string; tone: "neutral" | "info" | "ok" }> = {
  nouvelle: { label: "Nouvelle", tone: "info" },
  retenue: { label: "Retenue", tone: "neutral" },
  realisee: { label: "Réalisée", tone: "ok" },
};

/**
 * Les idées notées dans les portails clients, au même endroit.
 *
 * Le client les écrit quand elles lui viennent ; l'équipe les trie ici en
 * préparant le mois. Une idée « retenue » apparaît comme telle dans le
 * portail : le client voit qu'elle a été lue.
 */
export default async function IdeesPage() {
  await requireStaff();
  const scope = await scopedClient();
  const base = db
    .select({ idee: clientIdeas, client: clients.shortName })
    .from(clientIdeas)
    .innerJoin(clients, eq(clients.id, clientIdeas.clientId));
  const rows = await (scope?.id ? base.where(eq(clientIdeas.clientId, scope.id)) : base)
    .orderBy(desc(clientIdeas.createdAt))
    .limit(300);

  return (
    <>
      <PageHeader scope={scope?.shortName} title="Idées clients" sub="La boîte à idées des portails" />
      {rows.length === 0 ? (
        <EmptyState title="Aucune idée pour l'instant">
          Les clients notent leurs idées dans l&apos;onglet « Idées » de leur portail. Elles
          arrivent ici, avec une notification.
        </EmptyState>
      ) : (
        <Card>
          {rows.map(({ idee, client }) => {
            const s = LIBELLE[idee.status] ?? LIBELLE.nouvelle;
            return (
              <div key={idee.id} className="flex flex-col gap-2 border-b border-line px-6 py-4 last:border-b-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-base font-semibold">{client}</span>
                  <span className="text-small text-ink-3">
                    {idee.fromAgency ? `Équipe · ${idee.authorName}` : idee.authorName} ·{" "}
                    {idee.createdAt.toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}
                  </span>
                  <span className="flex-1" />
                  <StatusPill tone={s.tone}>{s.label}</StatusPill>
                </div>
                <p className="whitespace-pre-wrap text-lead text-ink">{idee.body}</p>
                <form action={statutIdeeAgence} className="flex flex-wrap gap-2">
                  <input type="hidden" name="id" value={idee.id} />
                  {idee.status !== "retenue" ? (
                    <button name="statut" value="retenue" className="cursor-pointer rounded-full border border-line bg-paper px-3 py-[6px] text-small font-semibold hover:border-line-strong">
                      Retenir
                    </button>
                  ) : null}
                  {idee.status !== "realisee" ? (
                    <button name="statut" value="realisee" className="cursor-pointer rounded-full border border-line bg-paper px-3 py-[6px] text-small font-semibold hover:border-line-strong">
                      Marquer réalisée
                    </button>
                  ) : null}
                  {idee.status !== "nouvelle" ? (
                    <button name="statut" value="nouvelle" className="cursor-pointer rounded-full border border-line bg-paper px-3 py-[6px] text-small font-semibold hover:border-line-strong">
                      Remettre en nouvelle
                    </button>
                  ) : null}
                  <button name="statut" value="supprimer" className="cursor-pointer rounded-full border border-line bg-paper px-3 py-[6px] text-small font-semibold text-alert hover:border-line-strong">
                    Retirer
                  </button>
                </form>
              </div>
            );
          })}
        </Card>
      )}
    </>
  );
}
