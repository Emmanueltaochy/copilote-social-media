import { euros } from "@/lib/pubs-regles";
import { confirmAdLink, markAdWithoutPost, unlinkAd } from "./actions";
import type { Ad } from "@/db/pubs-queries";

/*
 * Une pub Meta et sa publication proposée : confirmer, choisir une autre
 * publication, ou dire qu'elle n'en a pas, chacun en un clic.
 */

export type PostChoice = { id: string; network: string; kind: string; text: string | null; imageUrl: string | null; publishedAt: Date };

const jour = (d: string | null) => (d ? new Date(d + "T12:00:00Z").toLocaleDateString("fr-FR", { day: "numeric", month: "short" }) : "—");
const court = (t: string | null, n = 70) => {
  const s = (t ?? "").replace(/\s+/g, " ").trim();
  return s ? (s.length > n ? s.slice(0, n - 1) + "…" : s) : "(sans texte)";
};
const RESEAU: Record<string, string> = { instagram: "Instagram", facebook: "Facebook" };

function Vignette({ src, label }: { src: string | null; label: string }) {
  return (
    <span className="block h-16 w-16 flex-none overflow-hidden rounded-[12px] bg-mute" aria-label={label}>
      {src ? (
        // Vignette hébergée par Metricool ou le réseau.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" loading="lazy" />
      ) : null}
    </span>
  );
}

const BTN = "cursor-pointer rounded-control border px-3 py-2 text-small font-medium min-h-10";

export function PubCarte({ ad, clientName, suggested, choices, back }: { ad: Ad; clientName?: string; suggested: PostChoice | null; choices: PostChoice[]; back: string }) {
  const etat = ad.linkState;
  return (
    <div className="flex flex-col gap-3 rounded-[20px] border border-line bg-paper p-4" data-pub={ad.id}>
      <div className="flex items-start gap-3">
        <Vignette src={ad.imageUrl} label="Vignette de la pub" />
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold">{ad.adName || "Pub sans nom"}</p>
          <p className="text-small text-ink-3">
            {clientName ? `${clientName} · ` : ""}
            {ad.campaignName ?? "Campagne ?"} · du {jour(ad.firstDay)} au {jour(ad.lastDay)}
          </p>
          <p className="text-small text-ink-2 tabular-nums">
            {euros(ad.spendCents)} · {ad.impressions.toLocaleString("fr-FR")} impressions · {ad.clicks.toLocaleString("fr-FR")} clics
          </p>
        </div>
      </div>

      {etat === "confirme" || etat === "aucune" ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] bg-mute px-3 py-2">
          <span className="text-small text-ink-2">
            {etat === "aucune" ? "Pub sans publication (comptée au niveau du client)" : `Reliée${suggested ? ` à « ${court(suggested.text, 50)} »` : ""}`}
            {etat === "confirme" && !ad.linkedById && ad.suggestionReason ? ` · ${ad.suggestionReason}` : ""}
          </span>
          <form action={unlinkAd}>
            <input type="hidden" name="adId" value={ad.id} />
            <input type="hidden" name="back" value={back} />
            <button type="submit" className={`${BTN} border-line bg-paper text-ink-2 hover:border-line-strong`}>
              Défaire
            </button>
          </form>
        </div>
      ) : (
        <>
          {suggested && etat === "propose" ? (
            <div className="flex flex-wrap items-center gap-3 rounded-[14px] border border-accent/40 bg-mute/60 p-3">
              <Vignette src={suggested.imageUrl} label="Vignette de la publication" />
              <div className="min-w-[180px] flex-1">
                <p className="text-micro font-semibold tracking-wide text-ink-3 uppercase">Proposition · {ad.suggestionScore ?? "—"} / 100</p>
                <p className="text-small text-ink">{court(suggested.text)}</p>
                <p className="text-micro text-ink-3">
                  {RESEAU[suggested.network] ?? suggested.network} · publiée le {suggested.publishedAt.toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}
                  {ad.suggestionReason ? ` · ${ad.suggestionReason}` : ""}
                </p>
              </div>
              <div className="flex gap-2">
                <form action={confirmAdLink}>
                  <input type="hidden" name="adId" value={ad.id} />
                  <input type="hidden" name="postId" value={suggested.id} />
                  <input type="hidden" name="back" value={back} />
                  <button type="submit" className={`${BTN} border-ink bg-ink text-paper hover:opacity-85`}>
                    Confirmer
                  </button>
                </form>
                <form action={unlinkAd}>
                  <input type="hidden" name="adId" value={ad.id} />
                  <input type="hidden" name="refuse" value="1" />
                  <input type="hidden" name="back" value={back} />
                  <button type="submit" className={`${BTN} border-line bg-paper text-ink-2 hover:border-line-strong`}>
                    Ce n&apos;est pas elle
                  </button>
                </form>
              </div>
            </div>
          ) : (
            <p className="text-small text-ink-3">Aucune publication proche ne ressemble assez à cette pub : choisissez-la, ou indiquez qu&apos;elle n&apos;en a pas.</p>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <form action={confirmAdLink} className="flex min-w-0 flex-1 flex-wrap items-end gap-2">
              <input type="hidden" name="adId" value={ad.id} />
              <input type="hidden" name="back" value={back} />
              <label className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="eyebrow text-ink-3">Autre publication</span>
                <select name="postId" required defaultValue="" className="w-full min-w-0 rounded-control border border-line bg-paper px-2 py-2 text-small outline-none focus:border-gold">
                  <option value="" disabled>
                    {choices.length ? "Choisir…" : "Aucune publication relevée avant cette pub"}
                  </option>
                  {choices.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.publishedAt.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" })} · {RESEAU[p.network] ?? p.network} · {court(p.text, 48)}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" className={`${BTN} border-line bg-paper text-ink hover:border-line-strong`}>
                Relier
              </button>
            </form>
            <form action={markAdWithoutPost}>
              <input type="hidden" name="adId" value={ad.id} />
              <input type="hidden" name="back" value={back} />
              <button type="submit" className={`${BTN} border-line bg-paper text-ink-2 hover:border-line-strong`}>
                Pas de publication
              </button>
            </form>
          </div>
        </>
      )}
    </div>
  );
}
