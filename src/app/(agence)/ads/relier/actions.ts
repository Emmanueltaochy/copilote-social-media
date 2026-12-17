"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { campaigns, db, metaAds, socialPosts } from "@/db";
import { requireStaff } from "@/lib/auth";

/*
 * Relier une pub Meta à sa publication, en un clic. Une pub confirmée (ou
 * déclarée sans publication) n'est plus jamais modifiée par un relevé.
 */

function refresh(back?: string | null) {
  revalidatePath("/ads/relier");
  revalidatePath("/statistiques");
  revalidatePath("/portail/statistiques");
  if (back && back.startsWith("/") && !back.startsWith("//")) revalidatePath(back);
}

async function adOf(id: string) {
  const [ad] = await db.select().from(metaAds).where(eq(metaAds.id, id)).limit(1);
  return ad ?? null;
}

/** Confirme la publication proposée, ou en choisit une autre (champ « postId »). */
export async function confirmAdLink(formData: FormData) {
  const user = await requireStaff();
  const id = String(formData.get("adId") ?? "");
  const postId = String(formData.get("postId") ?? "");
  const ad = await adOf(id);
  if (!ad || !postId) return;
  // La publication doit appartenir au même client que la pub.
  const [post] = await db
    .select({ id: socialPosts.id })
    .from(socialPosts)
    .where(and(eq(socialPosts.id, postId), eq(socialPosts.clientId, ad.clientId)))
    .limit(1);
  if (!post) return;
  await db
    .update(metaAds)
    .set({ socialPostId: post.id, linkState: "confirme", linkedById: user.id, linkedAt: new Date() })
    .where(eq(metaAds.id, ad.id));
  refresh(String(formData.get("back") ?? ""));
}

/** Pub sans publication d'origine (dark post) : comptée au niveau du client. */
export async function markAdWithoutPost(formData: FormData) {
  const user = await requireStaff();
  const ad = await adOf(String(formData.get("adId") ?? ""));
  if (!ad) return;
  await db
    .update(metaAds)
    .set({ socialPostId: null, linkState: "aucune", linkedById: user.id, linkedAt: new Date() })
    .where(eq(metaAds.id, ad.id));
  refresh(String(formData.get("back") ?? ""));
}

/** Refuse la proposition ou défait un lien : la pub revient « à relier ». */
export async function unlinkAd(formData: FormData) {
  await requireStaff();
  const ad = await adOf(String(formData.get("adId") ?? ""));
  if (!ad) return;
  const refus = formData.get("refuse") === "1";
  await db
    .update(metaAds)
    .set({
      socialPostId: null,
      // « refuse » : la même proposition ne revient pas au relevé suivant.
      linkState: refus ? "refuse" : ad.suggestedPostId ? "propose" : null,
      linkedById: null,
      linkedAt: null,
    })
    .where(eq(metaAds.id, ad.id));
  refresh(String(formData.get("back") ?? ""));
}

/** Rapproche une campagne saisie à la main d'une campagne Metricool (rien n'est écrasé). */
export async function matchCampaign(formData: FormData) {
  await requireStaff();
  const id = String(formData.get("campaignId") ?? "");
  const mc = String(formData.get("metricoolCampaignId") ?? "") || null;
  if (!id) return;
  await db.update(campaigns).set({ metricoolCampaignId: mc }).where(eq(campaigns.id, id));
  revalidatePath(`/ads/${id}`);
}
