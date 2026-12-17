import Link from "next/link";
import { scopedClient } from "@/lib/scope";
import { PageHeader } from "@/components/shell/Screen";
import { EmptyState } from "@/components/ui/EmptyState";
import { requireDepartment } from "@/lib/auth";
import { adsToLink } from "@/db/pubs-queries";
import { euros } from "@/lib/pubs-regles";
import { PubCarte } from "./PubCarte";

export const dynamic = "force-dynamic";

/**
 * Publicités à relier : chaque pub Meta relevée par Metricool, avec la
 * publication que Pilot croit être la sienne. Un clic pour confirmer, un
 * choix pour corriger, ou « pas de publication » pour une pub créée à part.
 */
export default async function RelierPage() {
  await requireDepartment("social");
  const scope = await scopedClient();
  const { ads, done, posts, candidates } = await adsToLink(scope?.id);
  const byId = new Map(posts.map((p) => [p.id, p]));
  const back = "/ads/relier";
  const aConfirmer = ads.filter((a) => a.ad.linkState === "propose").length;

  return (
    <>
      <PageHeader
        scope={scope?.shortName}
        title="Publicités à relier"
        sub={
          ads.length
            ? `${ads.length} pub${ads.length > 1 ? "s" : ""} sans publication · ${aConfirmer} proposition${aConfirmer > 1 ? "s" : ""} à confirmer · ${euros(ads.reduce((t, a) => t + a.ad.spendCents, 0), 0)} de dépense`
            : "Tout est relié"
        }
      />
      <div className="min-h-0 flex-1 overflow-auto px-4 pb-10 lg:px-7">
        <p className="mb-4 max-w-[70ch] text-base text-ink-2">
          Metricool donne les pubs Meta mais pas la publication dont elles viennent. Pilot propose la plus probable (même
          client, date de lancement, visuel, nom de la pub) ; une pub « boostée » est reliée d&apos;office. Une pub
          confirmée reste reliée, et ses chiffres s&apos;ajoutent à la fiche de la publication.{" "}
          <Link href="/ads">← Campagnes</Link>
        </p>

        {ads.length === 0 && done.length === 0 ? (
          <EmptyState title="Aucune pub relevée">
            Les pubs Meta arrivent avec le relevé Metricool (toutes les 6 h), pour les clients dont le compte publicitaire
            est connecté dans Metricool.
          </EmptyState>
        ) : null}

        {ads.length ? (
          <section className="grid gap-3 xl:grid-cols-2">
            {ads.map(({ ad, clientName }) => (
              <PubCarte
                key={ad.id}
                ad={ad}
                clientName={clientName}
                suggested={ad.suggestedPostId ? (byId.get(ad.suggestedPostId) ?? null) : null}
                choices={candidates(ad.clientId, ad.firstDay)}
                back={back}
              />
            ))}
          </section>
        ) : null}

        {done.length ? (
          <details className="mt-6">
            <summary className="cursor-pointer text-base font-semibold">Déjà reliées ({done.length})</summary>
            <section className="mt-3 grid gap-3 xl:grid-cols-2">
              {done.map(({ ad, clientName }) => (
                <PubCarte
                  key={ad.id}
                  ad={ad}
                  clientName={clientName}
                  suggested={ad.socialPostId ? (byId.get(ad.socialPostId) ?? null) : null}
                  choices={[]}
                  back={back}
                />
              ))}
            </section>
          </details>
        ) : null}
      </div>
    </>
  );
}
