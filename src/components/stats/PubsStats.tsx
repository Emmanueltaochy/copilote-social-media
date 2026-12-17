import Link from "next/link";
import { cn } from "@/lib/cn";
import { NetworkDot, Panel } from "@/components/home/bits";
import { fmt } from "@/components/stats/Charts";
import { adMonthByClient, clientLevelAds, postsWithAds, sumMonths } from "@/db/pubs-queries";
import { euros, ratios } from "@/lib/pubs-regles";

/*
 * Statistiques : organique et publicité Meta, côté agence et portail.
 * Le portail passe toujours SON client : jamais un paramètre d'adresse.
 */

export type Vue = "tout" | "organique" | "pub";
export const vueOf = (v?: string): Vue => (v === "organique" || v === "pub" ? v : "tout");

const LIBELLE: Record<Vue, string> = { tout: "Tout", organique: "Organique", pub: "Publicité" };

export function VueFiltre({ vue, hrefs }: { vue: Vue; hrefs: Record<Vue, string> }) {
  return (
    <span className="flex w-fit rounded-full bg-mute p-[3px]" role="group" aria-label="Type de statistiques">
      {(["tout", "organique", "pub"] as Vue[]).map((v) => (
        <Link
          key={v}
          href={hrefs[v]}
          aria-current={vue === v ? "page" : undefined}
          className={cn(
            "flex min-h-9 items-center rounded-full px-3 text-small font-semibold no-underline hover:no-underline",
            vue === v ? "bg-paper text-ink shadow-soft" : "text-ink-3 hover:text-ink",
          )}
        >
          {LIBELLE[v]}
        </Link>
      ))}
    </span>
  );
}

const mois = () => new Date(Date.now() + 4 * 3_600_000).toLocaleDateString("fr-FR", { month: "long", timeZone: "UTC" });

export async function PubsStats({
  vue,
  f,
  portail = false,
}: {
  vue: Vue;
  f: { days: number; clientId?: string; network?: string };
  portail?: boolean;
}) {
  const [parClient, rows, sansPub] = await Promise.all([
    adMonthByClient(f.clientId),
    postsWithAds(f, vue),
    vue === "organique" ? Promise.resolve([]) : clientLevelAds(f),
  ]);
  const m = sumMonths([...parClient.values()]);
  const r = m ? ratios({ spendCents: m.spendCents, impressions: m.impressions, clicks: m.clicks, results: m.results, resultsSpendCents: m.resultsSpendCents }) : null;
  const montrePub = vue !== "organique";
  const montreOrga = vue !== "pub";

  return (
    <div className="flex flex-col gap-5" data-stats="pubs">
      {montrePub ? (
        <Panel title={`Publicité Meta · ${mois()}`}>
          {m ? (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                <Chiffre valeur={euros(m.spendCents)} libelle="dépensés ce mois" />
                <Chiffre valeur={m.reachMax ? `jusqu'à ${fmt(m.reachMax)}` : "—"} libelle="portée payée" />
                <Chiffre valeur={fmt(m.impressions)} libelle="impressions" />
                <Chiffre valeur={fmt(m.clicks)} libelle={`clics · CTR ${r?.ctr != null ? r.ctr.toLocaleString("fr-FR", { maximumFractionDigits: 2 }) + " %" : "—"}`} />
                <Chiffre valeur={m.results != null ? fmt(m.results) : "—"} libelle={`résultats · ${euros(r?.costPerResultCents)} l'un`} />
              </div>
              <p className="mt-3 text-micro text-ink-3">
                Portée payée : somme des portées jour par jour, donc un plafond (une personne revue un autre jour compte deux fois).
              </p>
            </>
          ) : (
            <p className="text-base text-ink-2">
              {portail ? "Pas de publicité Meta relevée ce mois-ci." : "Aucune pub Meta relevée ce mois-ci (comptes publicitaires connectés dans Metricool seulement)."}
            </p>
          )}
        </Panel>
      ) : null}

      <Panel title={vue === "pub" ? "Publications avec publicité" : "Publications"}>
        {rows.length ? (
          <>
          <ul className="flex flex-col sm:hidden" data-liste="mobile">
            {rows.map((p) => {
              const pr = p.paid ? ratios(p.paid) : null;
              const bouts = [
                montreOrga ? `${fmt(Math.max(p.reach, p.views))} portée` : null,
                montreOrga ? `${fmt(p.interactions)} interactions` : null,
                montrePub && p.paid ? `${euros(p.paid.spendCents)} de pub` : null,
                montrePub && pr?.costPerResultCents != null ? `${euros(pr.costPerResultCents)} / résultat` : null,
              ].filter(Boolean);
              return (
                <li key={p.id} className="flex items-center gap-3 border-t border-line py-2 first:border-none">
                  <span className="relative block h-11 w-11 flex-none overflow-hidden rounded-[10px] bg-mute">
                    {p.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={p.imageUrl} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" loading="lazy" />
                    ) : null}
                    <span className="absolute right-0.5 bottom-0.5">
                      <NetworkDot network={p.network} size={16} />
                    </span>
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="line-clamp-1 text-small font-medium">{(p.text ?? "").trim() || "(sans texte)"}</span>
                    <span className="text-micro text-ink-3">
                      {p.publishedAt.toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}
                      {f.clientId ? "" : ` · ${p.clientName}`}
                    </span>
                    <span className="text-micro text-ink-2 tabular-nums">{bouts.length ? bouts.join(" · ") : "—"}</span>
                  </span>
                </li>
              );
            })}
          </ul>
          <div className="-mx-2 hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[640px] border-collapse text-left text-small">
              <thead>
                <tr className="text-micro tracking-wide text-ink-3 uppercase">
                  <th className="px-2 pb-2 font-semibold">Publication</th>
                  {montreOrga ? <th className="px-2 pb-2 text-right font-semibold">Portée</th> : null}
                  {montreOrga ? <th className="px-2 pb-2 text-right font-semibold">Interactions</th> : null}
                  {montrePub ? <th className="px-2 pb-2 text-right font-semibold">Dépense</th> : null}
                  {montrePub ? <th className="px-2 pb-2 text-right font-semibold">Impr. payées</th> : null}
                  {montrePub ? <th className="px-2 pb-2 text-right font-semibold">Coût / résultat</th> : null}
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => {
                  const pr = p.paid ? ratios(p.paid) : null;
                  return (
                    <tr key={p.id} className="border-t border-line align-middle">
                      <td className="px-2 py-2">
                        <a href={p.url ?? undefined} target="_blank" rel="noreferrer" className="flex items-center gap-3 text-ink no-underline hover:no-underline">
                          <span className="relative block h-11 w-11 flex-none overflow-hidden rounded-[10px] bg-mute">
                            {p.imageUrl ? (
                              // Vignette hébergée par le réseau social.
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={p.imageUrl} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" loading="lazy" />
                            ) : null}
                            <span className="absolute right-0.5 bottom-0.5">
                              <NetworkDot network={p.network} size={16} />
                            </span>
                          </span>
                          <span className="flex min-w-0 flex-col">
                            <span className="line-clamp-1 max-w-[340px] font-medium">{(p.text ?? "").trim() || "(sans texte)"}</span>
                            <span className="text-micro text-ink-3">
                              {p.publishedAt.toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}
                              {f.clientId ? "" : ` · ${p.clientName}`}
                              {p.paid ? " · " : ""}
                              {p.paid ? <span className="font-semibold text-ink-2">pub</span> : null}
                            </span>
                          </span>
                        </a>
                      </td>
                      {montreOrga ? <td className="px-2 py-2 text-right tabular-nums">{fmt(Math.max(p.reach, p.views))}</td> : null}
                      {montreOrga ? <td className="px-2 py-2 text-right tabular-nums">{fmt(p.interactions)}</td> : null}
                      {montrePub ? <td className="px-2 py-2 text-right tabular-nums">{p.paid ? euros(p.paid.spendCents) : "—"}</td> : null}
                      {montrePub ? <td className="px-2 py-2 text-right tabular-nums">{p.paid ? fmt(p.paid.impressions) : "—"}</td> : null}
                      {montrePub ? <td className="px-2 py-2 text-right tabular-nums">{euros(pr?.costPerResultCents)}</td> : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        ) : (
          <p className="text-base text-ink-2">
            {vue === "pub" ? "Aucune publication de la période n'a de pub reliée." : "Aucune publication relevée sur la période."}
          </p>
        )}
        {montrePub ? <p className="mt-3 text-micro text-ink-3">Dépense : cumul des pubs reliées à la publication, depuis leur lancement.</p> : null}
      </Panel>

      {montrePub && sansPub.length ? (
        <Panel
          title={portail ? "Publicités du compte" : "Pubs sans publication reliée"}
          action={portail ? undefined : { href: "/ads/relier", label: "Relier" }}
        >
          <div className="flex flex-col">
            {sansPub.map(({ ad, clientName }) => (
              <div key={ad.id} className="flex items-center gap-3 border-b border-line py-2 last:border-none">
                <span className="block h-10 w-10 flex-none overflow-hidden rounded-[10px] bg-mute">
                  {ad.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={ad.imageUrl} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" loading="lazy" />
                  ) : null}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-medium">{ad.adName ?? "Pub sans nom"}</span>
                  <span className="text-micro text-ink-3">
                    {f.clientId ? "" : `${clientName} · `}
                    {ad.campaignName ?? "—"}
                    {!portail && ad.linkState !== "aucune" ? " · à relier" : ""}
                  </span>
                </span>
                <span className="flex flex-col items-end text-right tabular-nums">
                  <span className="text-small font-semibold">{euros(ad.spendCents)}</span>
                  <span className="text-micro text-ink-3">{fmt(ad.impressions)} impr.</span>
                </span>
              </div>
            ))}
          </div>
        </Panel>
      ) : null}
    </div>
  );
}

function Chiffre({ valeur, libelle }: { valeur: string; libelle: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-[16px] border border-line p-3">
      <span className="text-[17px] leading-tight font-bold tracking-[-0.02em] tabular-nums sm:text-[20px]">{valeur}</span>
      <span className="text-small text-ink-3">{libelle}</span>
    </div>
  );
}
