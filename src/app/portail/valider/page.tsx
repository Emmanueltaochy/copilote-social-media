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


  const nbValider = waiting.length + enAttente.length;
  const resume = [
    { ancre: "#a-valider", label: "À valider", n: nbValider, ton: nbValider > 0 ? "bg-alert text-white" : "bg-mute text-ink-2" },
    { ancre: "#en-modification", label: "En modification chez nous", n: enReprise.length, ton: "bg-warn-bg text-warn" },
    { ancre: "#valides", label: "Validés, pas encore publiés", n: valides.length, ton: "bg-ok-bg text-ok" },
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex flex-col gap-[2px]">
          <span className="eyebrow text-ink-3">{client.shortName}</span>
          <h1 className="text-[30px] leading-[1.1] font-bold tracking-[-0.03em] sm:text-[36px]">
            À valider / Modifications
          </h1>
          <span className="text-base text-ink-2">
            À gauche, ce qui attend votre réponse. À droite, ce que vous nous avez renvoyé et ce qui part bientôt.
          </span>
        </div>
        {/* Le résumé : on voit d'un coup d'œil où en est chaque contenu. */}
        <div className="flex flex-wrap gap-2">
          {resume.map((r) => (
            <a
              key={r.ancre}
              href={r.ancre}
              className="flex items-center gap-2 rounded-full border border-line bg-paper px-3 py-[6px] text-base font-medium text-ink no-underline hover:border-line-strong hover:no-underline"
            >
              <span className={`flex h-[22px] min-w-[22px] items-center justify-center rounded-full px-[6px] text-small font-bold tabular-nums ${r.ton}`}>
                {r.n}
              </span>
              {r.label}
            </a>
          ))}
        </div>
      </div>

      {/* Sur ordinateur, deux colonnes : la réponse attendue à gauche, en
          grand ; le suivi à droite. Sur téléphone, les blocs s'empilent dans
          le même ordre. */}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <div id="a-valider" className="flex scroll-mt-6 flex-col gap-6">
          {waiting.length > 0 ? (
            <Card>
              <div className="flex items-center justify-between gap-4 border-b border-line px-6 py-5">
                <span className="flex items-center gap-2 text-title font-semibold">
                  <span className="h-[10px] w-[10px] rounded-full bg-alert" aria-hidden />
                  À valider · {waiting.length} contenu{waiting.length > 1 ? "s" : ""}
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
                Valider programme la publication. Demander une modification nous renvoie le contenu
                avec votre remarque : il passe dans « En modification chez nous », avec nos échanges.
              </p>
            </Card>
          ) : null}

          {enAttente.length > 0 ? (
            <Card>
              <div className="border-b border-line px-6 py-5">
                <span className="flex items-center gap-2 text-title font-semibold">
                  <span className="h-[10px] w-[10px] rounded-full bg-alert" aria-hidden />
                  À valider · {enAttente.length} maquette{enAttente.length > 1 ? "s" : ""}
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

          {nbValider === 0 ? (
            <Card className="flex flex-col gap-1 p-6">
              <span className="flex items-center gap-2 text-title font-semibold">
                <span className="h-[10px] w-[10px] rounded-full bg-ok" aria-hidden />
                Rien à valider
              </span>
              <p className="text-base text-ink-2">
                Rien n&apos;attend votre réponse pour le moment. Vous recevrez un courriel dès
                qu&apos;un contenu ou une maquette sera prêt.
              </p>
            </Card>
          ) : null}
        </div>

        <div className="flex flex-col gap-6">
          <Card id="en-modification" className="scroll-mt-6">
            <div className="flex flex-col gap-1 border-b border-line px-5 py-4">
              <span className="flex items-center gap-2 text-title font-semibold">
                <span className="h-[10px] w-[10px] rounded-full bg-warn" aria-hidden />
                En modification chez nous
              </span>
              <span className="text-small text-ink-3">
                Vous avez demandé une modification : nous corrigeons et vous les renvoyons à valider.
              </span>
            </div>
            {enReprise.length === 0 ? (
              <p className="px-5 py-4 text-base text-ink-3">Aucun contenu en cours de modification.</p>
            ) : (
              enReprise.map(({ content }) => (
                <Link
                  key={content.id}
                  href={`/portail/contenu/${content.id}`}
                  className="flex gap-3 border-b border-line px-5 py-3 no-underline last:border-b-0 hover:bg-canvas hover:no-underline"
                >
                  <Cover asset={covers.get(content.id)} ratio="4/5" sizes="56px" className="w-[56px] flex-none" label="Visuel" />
                  <span className="flex min-w-0 flex-1 flex-col gap-[2px]">
                    <span className="eyebrow text-ink-3">{CONTENT_KIND[content.kind] ?? content.kind}</span>
                    <span className="clip text-base font-semibold text-ink">{content.title}</span>
                    <span className="text-small text-ink-3">Voir le post et nos échanges →</span>
                  </span>
                </Link>
              ))
            )}
          </Card>

          <Card id="valides" className="scroll-mt-6">
            <div className="flex flex-col gap-1 border-b border-line px-5 py-4">
              <span className="flex items-center gap-2 text-title font-semibold">
                <span className="h-[10px] w-[10px] rounded-full bg-ok" aria-hidden />
                Validés, pas encore publiés
              </span>
              <span className="text-small text-ink-3">Un oubli de dernière minute ? Signalez-le avant la publication.</span>
            </div>
            {valides.length === 0 ? (
              <p className="px-5 py-4 text-base text-ink-3">Aucun contenu validé en attente de publication.</p>
            ) : (
              valides.map(({ content }) => (
                <div key={content.id} className="flex gap-3 border-b border-line px-5 py-3 last:border-b-0">
                  <Link
                    href={`/portail/contenu/${content.id}`}
                    aria-label={`Voir « ${content.title} »`}
                    className="w-[56px] flex-none no-underline hover:no-underline"
                  >
                    <Cover asset={covers.get(content.id)} ratio="4/5" sizes="56px" className="w-full" label="Visuel" />
                  </Link>
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <span className="flex min-w-0 flex-col">
                      <Link
                        href={`/portail/contenu/${content.id}`}
                        className="clip text-base font-semibold text-ink no-underline hover:underline"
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
              ))
            )}
          </Card>

          {/* Ce qui est déjà répondu reste consultable : une validation d'hier
              doit pouvoir se relire, et une demande de retouche se vérifier. */}
          {traités.length > 0 ? (
            <Card>
              <div className="border-b border-line px-5 py-4">
                <span className="text-title font-semibold">Maquettes déjà répondues</span>
              </div>
              <div className="flex flex-col gap-3 p-4">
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
      </div>
    </div>
  );
}
