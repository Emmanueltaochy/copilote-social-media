"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, activity, comments, contents } from "@/db";
import { requireUser } from "@/lib/auth";
import { enApercu } from "@/lib/portail";
import { notify } from "@/lib/notify";
import type { PortalFormState } from "./actions";

/**
 * Un message du client dans le fil d'échanges d'un contenu.
 *
 * Le fil reste ouvert quel que soit l'état du contenu : une demande de
 * modification renvoie le post en fabrication, mais la discussion continue au
 * même endroit au lieu de passer par WhatsApp. Le contenu est cherché avec la
 * marque du compte connecté dans la condition : un client ne peut pas écrire
 * sur le contenu d'un autre en changeant l'identifiant du formulaire.
 */
export async function clientComment(
  _prev: PortalFormState,
  formData: FormData,
): Promise<PortalFormState> {
  if (await enApercu()) {
    return { error: "Aperçu : vous regardez le portail de votre client en lecture seule. Seul le client peut répondre." };
  }
  const user = await requireUser();
  if (user.role !== "client" || !user.clientId) return { error: "Action réservée au client." };

  const id = String(formData.get("id") ?? "");
  const body = String(formData.get("body") ?? "").trim();
  if (!body) return { error: "Écrivez votre message." };
  if (body.length > 4000) return { error: "Message trop long." };

  const [content] = await db
    .select()
    .from(contents)
    .where(and(eq(contents.id, id), eq(contents.clientId, user.clientId)))
    .limit(1);
  if (!content) return { error: "Contenu introuvable." };

  const vue = Number(formData.get("slide") ?? "");
  const slide = Number.isInteger(vue) && vue >= 1 && vue <= 50 ? vue : null;
  await db.insert(comments).values({ contentId: content.id, authorId: user.id, body, slide });

  await db.insert(activity).values({
    clientId: content.clientId,
    contentId: content.id,
    actorId: user.id,
    text: `Message du client sur « ${content.title} » · ${body.slice(0, 140)}`,
  });

  await notify({
    kind: "message",
    title: `Message du client : ${content.title}`,
    body: `${user.name} a écrit :\n\n« ${body} »`,
    href: `/contenu/${content.id}`,
    clientId: content.clientId,
    contentId: content.id,
    audience: "owner",
    ownerId: content.ownerId,
  });

  revalidatePath(`/portail/contenu/${content.id}`);
  revalidatePath("/portail/valider");
  revalidatePath(`/contenu/${content.id}`);
  return { ok: "Message envoyé." };
}
