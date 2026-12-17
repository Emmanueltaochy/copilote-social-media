import "server-only";

import { and, asc, desc, eq, gte, inArray, isNull, lt, or, sql as raw } from "drizzle-orm";
import { db } from "./index";
import { clients, contentLinks, contents, metaAdDays, metaAds, socialPosts } from "./schema";
import { urlKey } from "@/lib/publications-externes-core";
import { combine, sumPaid, type Organic, type Paid } from "@/lib/pubs-regles";
import { moisReunion } from "@/lib/admin-lecture-regles";

/*
 * Organique (social_posts) et publicité (meta_ads) : ce que lisent la fiche
 * d'une publication, les pages statistiques et le point community.
 * Seules les pubs CONFIRMÉES comptent pour une publication ; toutes les pubs
 * du client comptent dans ses totaux de dépense.
 */

const DAY = 86_400_000;
type Post = typeof socialPosts.$inferSelect;
export type Ad = typeof metaAds.$inferSelect;

/* ------------------------------------------- publications d'un contenu -- */

/**
 * Les publications relevées par Metricool qui correspondent à un contenu de
 * Pilot : même adresse (lien publié, liens par réseau, liens ajoutés), sinon
 * même heure de publication (± 45 min) sur un de ses réseaux.
 */
export async function postsOfContent(contentId: string): Promise<Post[]> {
  const [c] = await db.select().from(contents).where(eq(contents.id, contentId)).limit(1);
  if (!c) return [];
  const liens = await db.select({ url: contentLinks.url }).from(contentLinks).where(eq(contentLinks.contentId, contentId));
  const urls = [c.publishedUrl, ...c.metricoolNetworks.map((n) => n.url), ...liens.map((l) => l.url)]
    .map((u) => urlKey(u))
    .filter((u): u is string => Boolean(u));
  const quand = c.publishedAt ?? c.scheduledAt;
  if (!urls.length && !quand) return [];
  const autour = quand ? [new Date(quand.getTime() - 3 * DAY), new Date(quand.getTime() + 3 * DAY)] : null;
  const candidats = await db
    .select()
    .from(socialPosts)
    .where(and(eq(socialPosts.clientId, c.clientId), autour ? and(gte(socialPosts.publishedAt, autour[0]), lt(socialPosts.publishedAt, autour[1])) : undefined));
  const parUrl = candidats.filter((p) => {
    const k = urlKey(p.url);
    return k != null && urls.includes(k);
  });
  if (parUrl.length) return parUrl;
  if (!quand || !c.publishedAt) return [];
  const reseaux = c.networks.length ? c.networks : [c.network];
  return candidats.filter(
    (p) => reseaux.includes(p.network) && [0, 4 * 3_600_000, -4 * 3_600_000].some((o) => Math.abs(p.publishedAt.getTime() + o - c.publishedAt!.getTime()) <= 45 * 60_000),
  );
}

/* ------------------------------------------------------ chiffres -- */

export function organicOf(posts: Pick<Post, "reach" | "views" | "interactions" | "saves" | "engagement">[]): Organic | null {
  if (!posts.length) return null;
  const reach = posts.reduce((t, p) => t + p.reach, 0);
  const interactions = posts.reduce((t, p) => t + p.interactions, 0);
  const eng = posts.length === 1 && posts[0].engagement != null ? Number(posts[0].engagement) : reach > 0 ? (interactions / reach) * 100 : null;
  return {
    reach,
    views: posts.reduce((t, p) => t + p.views, 0),
    interactions,
    saves: posts.reduce((t, p) => t + p.saves, 0),
    engagement: eng != null && Number.isFinite(eng) ? eng : null,
  };
}

export type PostAds = {
  posts: Post[];
  linked: Ad[];
  proposed: Ad[];
  organic: Organic | null;
  paid: Paid | null;
  total: ReturnType<typeof combine>;
};

/** Fiche d'une publication : organique, pubs confirmées, propositions en attente, total. */
export async function statsOfContent(contentId: string): Promise<PostAds> {
  const posts = await postsOfContent(contentId);
  const ids = posts.map((p) => p.id);
  const ads = ids.length
    ? await db
        .select()
        .from(metaAds)
        .where(or(inArray(metaAds.socialPostId, ids), and(inArray(metaAds.suggestedPostId, ids), eq(metaAds.linkState, "propose"))))
        .orderBy(desc(metaAds.spendCents))
    : [];
  const linked = ads.filter((a) => a.linkState === "confirme" && a.socialPostId && ids.includes(a.socialPostId));
  const proposed = ads.filter((a) => a.linkState === "propose" && !a.socialPostId);
  const organic = organicOf(posts);
  const paid = sumPaid(linked);
  return { posts, linked, proposed, organic, paid, total: combine(organic, paid) };
}

/* ------------------------------------------------------ totaux du mois -- */

export type AdMonth = {
  ads: number;
  spendCents: number;
  impressions: number;
  /** Somme des portées quotidiennes : un plafond. */
  reachMax: number;
  clicks: number;
  results: number | null;
  /** Dépense des jours où Meta déclare des résultats. */
  resultsSpendCents: number;
  interactions: number | null;
};

/** Dépense, impressions, clics, résultats des pubs Meta sur le mois en cours (La Réunion), par client. */
export async function adMonthByClient(clientId?: string, maintenant = new Date()): Promise<Map<string, AdMonth>> {
  const { debut, fin } = moisReunion(maintenant);
  const jour = (d: Date) => new Date(d.getTime() + 4 * 3_600_000).toISOString().slice(0, 10);
  const rows = await db
    .select({
      clientId: metaAds.clientId,
      ads: raw<number>`count(distinct ${metaAds.id})::int`,
      spend: raw<number>`coalesce(sum(${metaAdDays.spendCents}),0)::int`,
      impressions: raw<number>`coalesce(sum(${metaAdDays.impressions}),0)::int`,
      reach: raw<number>`coalesce(sum(${metaAdDays.reach}),0)::int`,
      clicks: raw<number>`coalesce(sum(${metaAdDays.clicks}),0)::int`,
      results: raw<number | null>`sum(${metaAdDays.results})::int`,
      resultsSpend: raw<number>`coalesce(sum(${metaAdDays.spendCents}) filter (where ${metaAdDays.results} is not null),0)::int`,
      interactions: raw<number | null>`sum(${metaAdDays.interactions})::int`,
    })
    .from(metaAdDays)
    .innerJoin(metaAds, eq(metaAds.id, metaAdDays.adId))
    .where(and(gte(metaAdDays.day, jour(debut)), lt(metaAdDays.day, jour(fin)), clientId ? eq(metaAds.clientId, clientId) : undefined))
    .groupBy(metaAds.clientId);
  return new Map(
    rows.map((r) => [
      r.clientId,
      { ads: r.ads, spendCents: r.spend, impressions: r.impressions, reachMax: r.reach, clicks: r.clicks, results: r.results, resultsSpendCents: r.resultsSpend, interactions: r.interactions },
    ]),
  );
}

export function sumMonths(list: AdMonth[]): AdMonth | null {
  if (!list.length) return null;
  const nn = (k: "results" | "interactions") => {
    const v = list.map((m) => m[k]).filter((x): x is number => x != null);
    return v.length ? v.reduce((t, x) => t + x, 0) : null;
  };
  return {
    ads: list.reduce((t, m) => t + m.ads, 0),
    spendCents: list.reduce((t, m) => t + m.spendCents, 0),
    impressions: list.reduce((t, m) => t + m.impressions, 0),
    reachMax: list.reduce((t, m) => t + m.reachMax, 0),
    clicks: list.reduce((t, m) => t + m.clicks, 0),
    results: nn("results"),
    resultsSpendCents: list.reduce((t, m) => t + m.resultsSpendCents, 0),
    interactions: nn("interactions"),
  };
}

/* ----------------------------------------------- liste des publications -- */

export type PostRowAds = {
  id: string;
  clientName: string;
  network: string;
  kind: string;
  text: string | null;
  imageUrl: string | null;
  url: string | null;
  publishedAt: Date;
  reach: number;
  views: number;
  interactions: number;
  paid: Paid | null;
};

/**
 * Les publications de la période avec leurs pubs confirmées.
 * « pub » : seulement celles qui ont au moins une pub ; « organique » et « tout » : toutes.
 */
export async function postsWithAds(f: { days: number; clientId?: string; network?: string }, vue: "tout" | "organique" | "pub", limit = 40): Promise<PostRowAds[]> {
  const now = new Date();
  const from = new Date(now.getTime() - f.days * DAY);
  const avecPub = raw<boolean>`exists (select 1 from meta_ads a where a.social_post_id = ${socialPosts.id} and a.link_state = 'confirme')`;
  const posts = await db
    .select({
      id: socialPosts.id,
      clientName: clients.shortName,
      network: socialPosts.network,
      kind: socialPosts.kind,
      text: socialPosts.text,
      imageUrl: socialPosts.imageUrl,
      url: socialPosts.url,
      publishedAt: socialPosts.publishedAt,
      reach: socialPosts.reach,
      views: socialPosts.views,
      interactions: socialPosts.interactions,
    })
    .from(socialPosts)
    .innerJoin(clients, eq(clients.id, socialPosts.clientId))
    .where(
      and(
        gte(socialPosts.publishedAt, from),
        eq(clients.active, true),
        f.clientId ? eq(clients.id, f.clientId) : undefined,
        f.network ? eq(socialPosts.network, f.network) : undefined,
        vue === "pub" ? avecPub : undefined,
      ),
    )
    .orderBy(desc(socialPosts.publishedAt))
    .limit(limit);
  const ids = posts.map((p) => p.id);
  const ads = ids.length
    ? await db.select().from(metaAds).where(and(inArray(metaAds.socialPostId, ids), eq(metaAds.linkState, "confirme")))
    : [];
  return posts.map((p) => ({ ...p, paid: sumPaid(ads.filter((a) => a.socialPostId === p.id)) }));
}

/** Pubs du client sans publication (déclarées « aucune ») ou pas encore reliées, actives sur la période. */
export async function clientLevelAds(f: { days: number; clientId?: string }) {
  const depuis = new Date(Date.now() - f.days * DAY).toISOString().slice(0, 10);
  return db
    .select({ ad: metaAds, clientName: clients.shortName })
    .from(metaAds)
    .innerJoin(clients, eq(clients.id, metaAds.clientId))
    .where(and(isNull(metaAds.socialPostId), gte(metaAds.lastDay, depuis), eq(clients.active, true), f.clientId ? eq(metaAds.clientId, f.clientId) : undefined))
    .orderBy(desc(metaAds.spendCents))
    .limit(30);
}

/* ------------------------------------------------------ à relier -- */

export async function countAdsToLink(clientId?: string) {
  const [r] = await db
    .select({ n: raw<number>`count(*)::int` })
    .from(metaAds)
    .where(and(isNull(metaAds.socialPostId), raw`coalesce(${metaAds.linkState}, '') <> 'aucune'`, clientId ? eq(metaAds.clientId, clientId) : undefined));
  return r?.n ?? 0;
}

export async function adsToLink(clientId?: string) {
  const ads = await db
    .select({ ad: metaAds, clientName: clients.shortName })
    .from(metaAds)
    .innerJoin(clients, eq(clients.id, metaAds.clientId))
    .where(and(isNull(metaAds.socialPostId), raw`coalesce(${metaAds.linkState}, '') <> 'aucune'`, clientId ? eq(metaAds.clientId, clientId) : undefined))
    .orderBy(desc(metaAds.lastDay), desc(metaAds.spendCents));
  const done = await db
    .select({ ad: metaAds, clientName: clients.shortName })
    .from(metaAds)
    .innerJoin(clients, eq(clients.id, metaAds.clientId))
    .where(and(or(eq(metaAds.linkState, "confirme"), eq(metaAds.linkState, "aucune")), clientId ? eq(metaAds.clientId, clientId) : undefined))
    .orderBy(desc(metaAds.linkedAt))
    .limit(30);
  // Les publications proches de chaque pub (60 jours avant son début) pour corriger en un clic.
  const clientIds = [...new Set([...ads, ...done].map((a) => a.ad.clientId))];
  const posts = clientIds.length
    ? await db
        .select({ id: socialPosts.id, clientId: socialPosts.clientId, network: socialPosts.network, kind: socialPosts.kind, text: socialPosts.text, imageUrl: socialPosts.imageUrl, url: socialPosts.url, publishedAt: socialPosts.publishedAt })
        .from(socialPosts)
        .where(and(inArray(socialPosts.clientId, clientIds), inArray(socialPosts.network, ["instagram", "facebook"]), gte(socialPosts.publishedAt, new Date(Date.now() - 200 * DAY))))
        .orderBy(desc(socialPosts.publishedAt))
    : [];
  const candidates = (clientId: string, firstDay: string | null) => {
    const ref = firstDay ? new Date(firstDay + "T12:00:00Z").getTime() : Date.now();
    return posts.filter((p) => p.clientId === clientId && p.publishedAt.getTime() <= ref + 2 * DAY && p.publishedAt.getTime() >= ref - 60 * DAY).slice(0, 25);
  };
  return { ads, done, posts, candidates };
}

/** Une publication relevée, pour l'afficher à côté d'une pub. */
export async function postsById(ids: string[]) {
  if (!ids.length) return new Map<string, Post>();
  const rows = await db.select().from(socialPosts).where(inArray(socialPosts.id, ids));
  return new Map(rows.map((r) => [r.id, r]));
}

/** Les campagnes Metricool (Meta) d'un client, cumulées : pour les rapprocher des campagnes saisies à la main. */
export async function metricoolCampaigns(clientId: string) {
  return db
    .select({
      campaignId: metaAds.campaignId,
      campaignName: raw<string | null>`max(${metaAds.campaignName})`,
      spendCents: raw<number>`sum(${metaAds.spendCents})::int`,
      impressions: raw<number>`sum(${metaAds.impressions})::int`,
      clicks: raw<number>`sum(${metaAds.clicks})::int`,
      results: raw<number | null>`sum(${metaAds.results})::int`,
      firstDay: raw<string | null>`min(${metaAds.firstDay})::text`,
      lastDay: raw<string | null>`max(${metaAds.lastDay})::text`,
      ads: raw<number>`count(*)::int`,
    })
    .from(metaAds)
    .where(and(eq(metaAds.clientId, clientId), raw`${metaAds.campaignId} is not null`))
    .groupBy(metaAds.campaignId)
    .orderBy(asc(raw`min(${metaAds.firstDay})`));
}
