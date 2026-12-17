import type { ReactNode } from "react";
import { fmt } from "@/components/stats/Charts";
import { cn } from "@/lib/cn";
import { REGLE_TOTAL, euros, ratios, reachLabel, type Combined, type Organic, type Paid } from "@/lib/pubs-regles";

/*
 * Les deux statistiques d'une publication, côte à côte : Organique (Metricool,
 * publication) et Publicité (Meta Ads, pubs confirmées), puis le total.
 * Aucun chiffre inventé : une donnée absente s'affiche « — ».
 */

const nb = (n: number | null | undefined) => (n == null ? "—" : Math.round(n).toLocaleString("fr-FR"));
const pc = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? "—" : `${n.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} %`);

function Ligne({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-line py-2 last:border-none">
      <dt className="text-small text-ink-3">
        {label}
        {hint ? <span className="block text-micro text-ink-3/80">{hint}</span> : null}
      </dt>
      <dd className="text-base font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function Bloc({ titre, pastille, ton, children, vide }: { titre: string; pastille?: string; ton: "ok" | "accent"; children: ReactNode; vide?: string | null }) {
  return (
    <div className="flex min-w-0 flex-col rounded-[20px] border border-line bg-paper p-4" data-bloc={titre}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-base font-semibold">
          <span className={cn("h-2.5 w-2.5 rounded-full", ton === "ok" ? "bg-ok" : "bg-accent")} aria-hidden />
          {titre}
        </span>
        {pastille ? <span className="rounded-full bg-mute px-2 py-[2px] text-micro font-medium text-ink-2">{pastille}</span> : null}
      </div>
      {vide ? <p className="mb-2 text-small text-ink-3">{vide}</p> : null}
      <dl className="flex flex-col">{children}</dl>
    </div>
  );
}

export function OrganiquePaye({
  organic,
  paid,
  total,
  posts,
  resultsLabel,
}: {
  organic: Organic | null;
  paid: Paid | null;
  total: Combined;
  /** Nombre de publications relevées (un contenu sur Instagram + Facebook = 2). */
  posts: number;
  resultsLabel?: string | null;
}) {
  const r = paid ? ratios(paid) : null;
  return (
    <div className="flex flex-col gap-3" data-stats="organique-paye">
      <div className="grid gap-3 md:grid-cols-2">
        <Bloc
          titre="Organique"
          ton="ok"
          pastille={posts > 1 ? `${posts} réseaux` : undefined}
          vide={organic ? null : "Pas encore relevée par Metricool (le relevé passe toutes les 6 h)."}
        >
          <Ligne label="Portée" value={nb(organic?.reach)} />
          <Ligne label="Vues" value={nb(organic?.views)} />
          <Ligne label="Interactions" value={nb(organic?.interactions)} />
          <Ligne label="Enregistrements" value={nb(organic?.saves)} />
          <Ligne label="Engagement" value={pc(organic?.engagement)} />
        </Bloc>
        <Bloc
          titre="Publicité"
          ton="accent"
          pastille={paid ? `${paid.ads} pub${paid.ads > 1 ? "s" : ""} Meta` : undefined}
          vide={paid ? null : "Aucune pub Meta reliée à cette publication."}
        >
          <Ligne label="Dépense" value={euros(paid?.spendCents)} />
          <Ligne label="Impressions" value={nb(paid?.impressions)} />
          <Ligne
            label="Portée payée"
            value={paid ? reachLabel(paid.reachMin, paid.reachMax, (x) => nb(x)) : "—"}
            hint={paid && paid.reach == null && paid.reachMin !== paid.reachMax ? "somme des portées jour par jour" : undefined}
          />
          <Ligne label="Clics" value={nb(paid?.clicks)} />
          <Ligne label="CTR" value={pc(r?.ctr)} />
          <Ligne label="CPM" value={euros(r?.cpmCents)} />
          <Ligne label="CPC" value={euros(r?.cpcCents)} />
          <Ligne label={resultsLabel ? `Résultats (${resultsLabel})` : "Résultats"} value={nb(paid?.results)} />
          <Ligne label="Coût par résultat" value={euros(r?.costPerResultCents)} />
          <Ligne label="Interactions payées" value={nb(paid?.interactions)} />
        </Bloc>
      </div>
      <div className="flex flex-col gap-2 rounded-[20px] bg-mute p-4" data-bloc="Total">
        <span className="text-base font-semibold">Total organique + payé</span>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Chiffre valeur={fmt(total.views)} libelle="vues + impressions payées" />
          <Chiffre
            valeur={total.interactions == null ? "—" : total.interactionsMin === total.interactions ? fmt(total.interactions) : `jusqu'à ${fmt(total.interactions)}`}
            libelle={total.interactionsMin != null && total.interactionsMin !== total.interactions ? `interactions · au moins ${fmt(total.interactionsMin)}` : "interactions"}
          />
          <Chiffre
            valeur={total.reachMax == null ? "—" : total.reachMin === total.reachMax ? fmt(total.reachMax) : `jusqu'à ${fmt(total.reachMax)}`}
            libelle={total.reachMin != null && total.reachMin !== total.reachMax ? `personnes touchées · au moins ${fmt(total.reachMin)}` : "personnes touchées"}
          />
        </div>
        <p className="text-micro text-ink-3">{REGLE_TOTAL}</p>
      </div>
    </div>
  );
}

function Chiffre({ valeur, libelle }: { valeur: string; libelle: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[22px] leading-none font-bold tracking-[-0.02em] tabular-nums">{valeur}</span>
      <span className="text-small text-ink-3">{libelle}</span>
    </div>
  );
}
