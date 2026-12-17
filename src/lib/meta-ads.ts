import "server-only";

import { and, eq, gte, inArray, isNull, lte, sql as raw } from "drizzle-orm";
import { db, metaAdDays, metaAds, socialPosts } from "@/db";
import { metricoolGet, type MetricoolBrand, type MetricoolConfig } from "@/lib/metricool";
import { aggregateAds, normalizeAdRows, suggestPost, type CandidatePost } from "@/lib/pubs-regles";

/*
 * Relevé des publicités Meta d'une marque Metricool (réseau metaAds) :
 *   GET /datastudio/fbads/ads?blogId=…&start=AAAAMMJJ&end=AAAAMMJJ
 * (même authentification que les autres relevés : X-Mc-Auth + userId).
 *
 * Un appel par marque et par relevé complet (toutes les 6 h). Les jours sont
 * gardés dans meta_ad_days ; les totaux d'une pub sont recalculés depuis tous
 * ses jours connus, pour qu'une fenêtre glissante ne fasse pas « baisser » une
 * pub ancienne. Puis Pilot propose la publication d'origine des pubs pas encore
 * reliées. Une pub confirmée (ou déclarée sans publication) n'est jamais
 * réécrite par un relevé.
 */

const DAY = 86_400_000;
/** Vignettes analysées au plus par relevé et par client : l'API Meta n'est pas une bibliothèque d'images. */
const MAX_IMAGES = 30;

const compact = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, "");

async function fetchAds(cfg: MetricoolConfig, brand: MetricoolBrand, from: Date, to: Date) {
  const params = { blogId: brand.id, start: compact(from), end: compact(to) };
  try {
    return await metricoolGet<unknown>(cfg, "/datastudio/fbads/ads", params);
  } catch (e) {
    // Certaines versions de l'API veulent des dates « AAAA-MM-JJ ».
    if (!/ 400 /.test((e as Error).message)) throw e;
    return metricoolGet<unknown>(cfg, "/datastudio/fbads/ads", {
      blogId: brand.id,
      start: from.toISOString().slice(0, 10),
      end: to.toISOString().slice(0, 10),
    });
  }
}

export async function syncMetaAds(cfg: MetricoolConfig, clientId: string, brand: MetricoolBrand, days: number) {
  const to = new Date();
  const from = new Date(to.getTime() - days * DAY);
  const rows = normalizeAdRows(await fetchAds(cfg, brand, from, to));
  if (!rows.length) return 0;

  const totals = aggregateAds(rows);
  for (const t of totals) {
    const meta = {
      clientId,
      accountId: brand.metaAdsAccount,
      campaignId: t.campaignId,
      campaignName: t.campaignName,
      adGroupId: t.adGroupId,
      adGroupName: t.adGroupName,
      adName: t.adName,
      imageUrl: t.imageUrl,
      boostId: t.boostId,
      currency: t.currency,
      actions: t.actions,
      postEngagement: t.postEngagement,
      resultsLabel: t.resultsLabel,
      syncedAt: new Date(),
    };
    await db
      .insert(metaAds)
      .values({ id: t.adId, ...meta })
      .onConflictDoUpdate({ target: metaAds.id, set: meta });

    const jours = rows.filter((r) => r.adId === t.adId && r.day);
    for (const j of jours) {
      const v = {
        spendCents: j.spendCents,
        impressions: j.impressions,
        reach: j.reach,
        clicks: j.clicks,
        results: j.results,
        interactions: Object.keys(j.actions).length ? (aggregateAds([j])[0].interactions ?? null) : null,
      };
      await db
        .insert(metaAdDays)
        .values({ adId: t.adId, day: j.day!, ...v })
        .onConflictDoUpdate({ target: [metaAdDays.adId, metaAdDays.day], set: v });
    }

    if (jours.length) {
      // Totaux depuis tous les jours connus de la pub.
      await db.execute(raw`
        update meta_ads a set
          spend_cents = d.spend, impressions = d.impr, clicks = d.clicks,
          reach = case when d.n = 1 then d.rmax else null end,
          reach_days_sum = d.rsum, reach_days_max = d.rmax,
          results = d.results, interactions = coalesce(d.inter, ${t.interactions}),
          first_day = d.first, last_day = d.last
        from (
          select sum(spend_cents)::int spend, sum(impressions)::int impr, sum(clicks)::int clicks,
                 sum(reach)::int rsum, max(reach)::int rmax, count(*)::int n,
                 sum(results)::int results, sum(interactions)::int inter,
                 min(day) first, max(day) last
          from meta_ad_days where ad_id = ${t.adId}
        ) d
        where a.id = ${t.adId}`);
    } else {
      await db
        .update(metaAds)
        .set({
          spendCents: t.spendCents,
          impressions: t.impressions,
          clicks: t.clicks,
          reach: t.reach,
          reachDaysSum: t.reachDaysSum,
          reachDaysMax: t.reachDaysMax,
          results: t.results,
          interactions: t.interactions,
        })
        .where(eq(metaAds.id, t.adId));
    }
  }

  await proposeLinks(clientId);
  return totals.length;
}

/* ------------------------------------------------- empreinte visuelle -- */

/** dHash 64 bits (hexadécimal) d'une image en ligne ; null si elle ne se lit pas. */
export async function imageHash(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000), cache: "no-store" });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 8_000_000) return null;
    const sharp = (await import("sharp")).default;
    const px = await sharp(buf).grayscale().resize(9, 8, { fit: "fill" }).raw().toBuffer();
    let bits = "";
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += px[y * 9 + x] > px[y * 9 + x + 1] ? "1" : "0";
    let hex = "";
    for (let i = 0; i < 64; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
    return hex;
  } catch {
    return null;
  }
}

/* ------------------------------------------------ propositions de lien -- */

/** Propose une publication pour chaque pub du client pas encore tranchée. */
export async function proposeLinks(clientId: string) {
  const ouvertes = await db
    .select()
    .from(metaAds)
    .where(and(eq(metaAds.clientId, clientId), isNull(metaAds.socialPostId), raw`coalesce(${metaAds.linkState}, '') not in ('confirme', 'aucune')`));
  if (!ouvertes.length) return;

  let budget = MAX_IMAGES;
  for (const ad of ouvertes) {
    if (!ad.imageHash && ad.imageUrl && budget > 0) {
      budget--;
      const h = await imageHash(ad.imageUrl);
      if (h) {
        ad.imageHash = h;
        await db.update(metaAds).set({ imageHash: h }).where(eq(metaAds.id, ad.id));
      }
    }
    const debut = ad.firstDay ? new Date(ad.firstDay + "T12:00:00Z") : new Date();
    const posts = await db
      .select({ id: socialPosts.id, network: socialPosts.network, publishedAt: socialPosts.publishedAt, text: socialPosts.text, imageUrl: socialPosts.imageUrl, imageHash: socialPosts.imageHash })
      .from(socialPosts)
      .where(
        and(
          eq(socialPosts.clientId, clientId),
          inArray(socialPosts.network, ["instagram", "facebook"]),
          gte(socialPosts.publishedAt, new Date(debut.getTime() - 60 * DAY)),
          lte(socialPosts.publishedAt, new Date(debut.getTime() + 2 * DAY)),
        ),
      );
    // Une pub boostée retrouve sa publication même plus ancienne.
    if (ad.boostId && !posts.some((p) => p.id.endsWith(ad.boostId!))) {
      const b = await db
        .select({ id: socialPosts.id, network: socialPosts.network, publishedAt: socialPosts.publishedAt, text: socialPosts.text, imageUrl: socialPosts.imageUrl, imageHash: socialPosts.imageHash })
        .from(socialPosts)
        .where(and(eq(socialPosts.clientId, clientId), raw`${socialPosts.id} like ${"%" + ad.boostId}`))
        .limit(1);
      posts.push(...b);
    }
    if (ad.imageHash) {
      for (const p of posts) {
        if (p.imageHash || !p.imageUrl || budget <= 0) continue;
        budget--;
        const h = await imageHash(p.imageUrl);
        if (h) {
          p.imageHash = h;
          await db.update(socialPosts).set({ imageHash: h }).where(eq(socialPosts.id, p.id));
        }
      }
    }
    let s = suggestPost(ad, posts as CandidatePost[]);
    // Une proposition refusée ne revient pas : on cherche la suivante.
    if (s && ad.linkState === "refuse" && s.postId === ad.suggestedPostId) {
      s = suggestPost(ad, (posts as CandidatePost[]).filter((p) => p.id !== ad.suggestedPostId));
      if (!s) continue;
    }
    if (s?.certain) {
      await db
        .update(metaAds)
        .set({ socialPostId: s.postId, linkState: "confirme", suggestedPostId: s.postId, suggestionScore: s.score, suggestionReason: s.reason, linkedAt: new Date(), linkedById: null })
        .where(eq(metaAds.id, ad.id));
    } else {
      await db
        .update(metaAds)
        .set({ linkState: s ? "propose" : ad.linkState === "refuse" ? "refuse" : null, suggestedPostId: s?.postId ?? null, suggestionScore: s?.score ?? null, suggestionReason: s?.reason ?? null })
        .where(eq(metaAds.id, ad.id));
    }
  }
}
