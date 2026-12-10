import Link from "next/link";
import { and, asc, desc, eq, inArray, isNotNull, isNull, notInArray } from "drizzle-orm";
import { db, contents, contentVersions } from "@/db";
import { Card } from "@/components/ui/Card";
import { CONTENT_KIND } from "@/data/content";
import { coversFor, linksFor, slidesFor } from "@/db/queries";
import { livrablesDuClient } from "@/db/web-queries";
import { contextePortail } from "@/lib/portail";
import { ValidationCard } from "../ValidationCard";
import { LivrableClient } from "../EspaceWeb";
import { OubliDerniereMinute } from "../OubliDerniereMinute";
import { Cover } from "@/components/ui/Cover";

export const dynamic = "force-dynamic";

/**
 * Tout ce qui attend une réponse du client, au même endroit.
 *
 * Les contenus à valider et les maquettes à approuver étaient à deux hauteurs
 * différentes de la même page : on répondait aux premiers sans voir les
 * secondes. Le geste est le même — regarder, puis dire oui ou demander une
 * retouche — donc l'écran est le même.
 */
export default async function ValiderPage() {
  const { client, config } = await contextePortail();

  const [waiting, livrables, valides, enReprise] = await Promise.all([
    db
      .select({ content: contents })
      .from(contents)
      .where(and(eq(contents.clientId, client.id), eq(contents.status, "validation")))
      .orderBy(desc(contents.submittedAt)),
    livrablesDuClient(client.id),
    // Validés, pas encore en ligne : c'est là qu'un oubli se rattrape encore.
    db
      .select({ content: contents })
      .from(contents)
      .where(and(eq(contents.clientId, client.id), eq(contents.status, "pret"), isNull(contents.publishedAt)))
      .orderBy(asc(contents.scheduledAt))
      .limit(30),
    // Renvoyés en fabrication après une demande de modification : le client
    // doit continuer à les voir, avec la conversation, jusqu'au retour.
    db
      .select({ content: contents })
      .from(contents)
      .where(
        and(
          eq(contents.clientId, client.id),
          isNull(contents.publishedAt),
          notInArray(contents.status, ["validation", "pret", "publie", "manque"]),
          inArray(
            contents.id,
            db
              .select({ id: contentVersions.contentId })
              .from(contentVersions)
              .where(isNotNull(contentVersions.rejectedAt)),
          ),
        ),
      )
      .orderBy(desc(contents.updatedAt))
      .limit(30),
  ]);

  const enAttente = livrables.filter((l) => l.livrable.status === "en_attente");
  const traités = livrables.filter((l) => l.livrable.status !== "en_attente");

  // Le visuel de ce qui attend une réponse : on ne valide pas un titre.
  const ids = [...waiting, ...valides, ...enReprise].map((w) => w.content.id);
  const [covers, slides, links] = await Promise.all([
    coversFor(ids),
    slidesFor(ids),
    linksFor(ids),
  ]);

  const rien = waiting.length === 0 && enAttente.length === 0 && enReprise.length === 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-[2px]">
        <span className="eyebrow text-ink-3">{client.shortName}</span>
        <h1 className="text-[30px] leading-[1.1] font-bold tracking-[-0.03em] sm:text-[36px]">À valider</h1>
      </div>

      {rien ? (
        <Card className="p-6">
          <p className="text-lead text-ink-2">
            Rien n&apos;attend votre réponse pour le moment. Vous recevrez un courriel dès
            qu&apos;un contenu ou une maquette sera prêt.
          </p>
        </Card>
      ) : null}

      {waiting.length > 0 ? (
        <Card>
          <div className="flex items-center justify-between gap-4 border-b border-line px-6 py-5">
            <span className="text-title font-semibold">
              {waiting.length} contenu{waiting.length > 1 ? "s" : ""}
            </span>
          </div>
          {waiting.map(({ content }) => (
            <ValidationCard
              key={content.id}
              id={content.id}
              title={content.title}
              kind={CONTENT_KIND[content.kind] ?? content.kind}
              cover={covers.get(content.id)}
              slides={content.kind === "carrousel" ? (slides.get(content.id) ?? []) : []}
              links={links.get(content.id) ?? []}
              scheduled={
                content.scheduledAt
                  ? content.scheduledAt.toLocaleDateString("fr-FR", {
                      day: "numeric",
                      month: "long",
                    })
                  : null
              }
              waitingSince={
                content.submittedAt ? content.submittedAt.toLocaleDateString("fr-FR") : null
              }
            />
          ))}
          <p className="px-6 py-4 text-base text-ink-3">
            Une validation programme la publication. Une demande de modification renvoie le
            contenu en fabrication avec votre remarque : il reste visible plus bas, dans « En cours
            de modification », avec nos échanges.
          </p>
        </Card>
      ) : null}

      {enAttente.length > 0 ? (
        <Card>
          <div className="border-b border-line px-6 py-5">
            <span className="text-title font-semibold">
              {enAttente.length} maquette{enAttente.length > 1 ? "s" : ""}
            </span>
          </div>
          <div className="flex flex-col gap-3 p-4 sm:p-6">
            {enAttente.map(({ livrable, projet }) => (
              <LivrableClient
                key={livrable.id}
                id={livrable.id}
                label={`${livrable.label} — ${projet}`}
                note={livrable.note}
                href={livrable.url ?? `/api/client-files/${livrable.fileId}`}
                statut={livrable.status}
                remarque={livrable.clientNote}
                accent={config.primaryColor}
              />
            ))}
          </div>
        </Card>
      ) : null}

      {enReprise.length > 0 ? (
        <Card>
          <div className="flex flex-col gap-1 border-b border-line px-6 py-5">
            <span className="text-title font-semibold">En cours de modification</span>
            <span className="text-base text-ink-3">
              Vous avez demandé une modification : nous corrigeons et vous les renvoyons à valider.
              Ouvrez un contenu pour revoir le post et nos échanges.
            </span>
          </div>
          {enReprise.map(({ content }) => (
            <Link
              key={content.id}
              href={`/portail/contenu/${content.id}`}
              className="flex gap-4 border-b border-line px-4 py-4 no-underline last:border-b-0 hover:bg-canvas hover:no-underline sm:px-6"
            >
              <Cover asset={covers.get(content.id)} ratio="4/5" sizes="72px" className="w-[72px] flex-none" label="Visuel" />
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="eyebrow text-ink-3">{CONTENT_KIND[content.kind] ?? content.kind}</span>
                <span className="clip text-lead font-semibold text-ink">{content.title}</span>
                <span className="text-small text-ink-3">
                  Modification en cours · voir le post et nos échanges →
                </span>
              </span>
            </Link>
          ))}
        </Card>
      ) : null}

      {valides.length > 0 ? (
        <Card>
          <div className="flex flex-col gap-1 border-b border-line px-6 py-5">
            <span className="text-title font-semibold">Validés, pas encore publiés</span>
            <span className="text-base text-ink-3">
              Un oubli de dernière minute ? Signalez-le ici avant la publication.
            </span>
          </div>
          {valides.map(({ content }) => (
            <div key={content.id} className="flex gap-4 border-b border-line px-4 py-4 last:border-b-0 sm:px-6">
              <Link
                href={`/portail/contenu/${content.id}`}
                aria-label={`Voir « ${content.title} »`}
                className="w-[72px] flex-none no-underline hover:no-underline"
              >
                <Cover asset={covers.get(content.id)} ratio="4/5" sizes="72px" className="w-full" label="Visuel" />
              </Link>
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <span className="flex min-w-0 flex-col">
                  <span className="eyebrow text-ink-3">{CONTENT_KIND[content.kind] ?? content.kind}</span>
                  <Link
                    href={`/portail/contenu/${content.id}`}
                    className="clip text-lead font-semibold text-ink no-underline hover:underline"
                  >
                    {content.title}
                  </Link>
                  <span className="text-small text-ink-3">
                    {content.scheduledAt
                      ? `Prévu le ${content.scheduledAt.toLocaleDateString("fr-FR", { day: "numeric", month: "long", timeZone: "UTC" })}`
                      : "Date à définir"}
                  </span>
                </span>
                <OubliDerniereMinute id={content.id} compact />
              </div>
            </div>
          ))}
        </Card>
      ) : null}

      {/* Ce qui est déjà répondu reste consultable : une validation d'hier
          doit pouvoir se relire, et une demande de retouche se vérifier. */}
      {traités.length > 0 ? (
        <Card>
          <div className="border-b border-line px-6 py-5">
            <span className="text-title font-semibold">Déjà répondu</span>
          </div>
          <div className="flex flex-col gap-3 p-4 sm:p-6">
            {traités.map(({ livrable, projet }) => (
              <LivrableClient
                key={livrable.id}
                id={livrable.id}
                label={`${livrable.label} — ${projet}`}
                note={livrable.note}
                href={livrable.url ?? `/api/client-files/${livrable.fileId}`}
                statut={livrable.status}
                remarque={livrable.clientNote}
                accent={config.primaryColor}
              />
            ))}
          </div>
        </Card>
      ) : null}
    </div>
  );
}
