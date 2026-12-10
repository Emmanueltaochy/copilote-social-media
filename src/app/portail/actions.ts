"use server";

const LECTURE_SEULE =
  "Aperçu : vous regardez le portail de votre client en lecture seule. Seul le client peut répondre.";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { db, activity, comments, contents, contentVersions } from "@/db";
import { requireUser } from "@/lib/auth";
import { enApercu } from "@/lib/portail";
import { notify } from "@/lib/notify";
import { autoScheduleAfterApproval, cancelSchedule } from "@/lib/metricool-schedule";

export type PortalFormState = { error?: string; ok?: string };

/**
 * Validation par le client, depuis son portail.
 *
 * Ces actions doublent celles de l'agence au lieu de les réutiliser, et c'est
 * délibéré : celles-ci vérifient à chaque appel que le contenu appartient bien
 * à la marque du compte connecté, et qu'il attend effectivement une réponse.
 * Un compte client ne doit pas pouvoir agir sur le contenu d'un autre en
 * changeant un identifiant dans le formulaire.
 */
async function ownContentAwaiting(id: string) {
  const user = await requireUser();
  if (user.role !== "client" || !user.clientId) return null;

  const [row] = await db
    .select()
    .from(contents)
    .where(and(eq(contents.id, id), eq(contents.clientId, user.clientId)))
    .limit(1);

  // Hors de l'état « en validation », il n'y a rien à répondre : le contenu est
  // soit encore en fabrication, soit déjà tranché.
  if (!row || row.status !== "validation") return null;
  return { user, content: row };
}

export async function clientApprove(
  _prev: PortalFormState,
  formData: FormData,
): Promise<PortalFormState> {
  if (await enApercu()) return { error: LECTURE_SEULE };
  const found = await ownContentAwaiting(String(formData.get("id") ?? ""));
  if (!found) return { error: "Ce contenu n'attend plus votre réponse." };
  const { user, content } = found;

  await db
    .update(contents)
    .set({ status: "pret", submittedAt: null, updatedAt: new Date() })
    .where(eq(contents.id, content.id));

  const [version] = await db
    .select()
    .from(contentVersions)
    .where(eq(contentVersions.contentId, content.id))
    .orderBy(desc(contentVersions.number))
    .limit(1);
  if (version) {
    await db
      .update(contentVersions)
      .set({ approvedAt: new Date() })
      .where(eq(contentVersions.id, version.id));
  }

  await db.insert(activity).values({
    clientId: content.clientId,
    contentId: content.id,
    actorId: user.id,
    text: `« ${content.title} » validé par le client`,
  });

  await notify({
    kind: "valide",
    title: `Validé par le client : ${content.title}`,
    body: `${user.name} a validé le contenu. Il passe en « prêt à publier ».`,
    href: `/contenu/${content.id}`,
    clientId: content.clientId,
    contentId: content.id,
    audience: "owner",
    ownerId: content.ownerId,
  });

  // Tout est prêt (marque Metricool, date, légende, média) : la publication
  // part chez Metricool sans attendre que quelqu'un y pense.
  const r = await autoScheduleAfterApproval(content.id).catch(() => null);

  refresh(content.id);
  if (r?.ok && content.scheduledAt) {
    const quand = content.scheduledAt.toLocaleString("fr-FR", {
      timeZone: "UTC",
      weekday: "long",
      day: "numeric",
      month: "long",
      hour: "2-digit",
      minute: "2-digit",
    });
    return { ok: `« ${content.title} » est validé. Publication programmée le ${quand}, elle partira toute seule.` };
  }
  // Rien d'automatique (client publié à la main, ou un détail à régler) :
  // l'équipe est prévenue et s'en occupe ; le client n'a rien à faire.
  return { ok: `« ${content.title} » est validé. L'équipe s'occupe de la publication.` };
}

export async function clientRequestChange(
  _prev: PortalFormState,
  formData: FormData,
): Promise<PortalFormState> {
  if (await enApercu()) return { error: LECTURE_SEULE };
  const note = String(formData.get("note") ?? "").trim();
  // Un refus sans motif fait repartir la fabrication à l'aveugle : le
  // commentaire est ce qui évite un deuxième aller-retour pour la même raison.
  if (!note) return { error: "Dites en un mot ce qui doit changer." };

  const found = await ownContentAwaiting(String(formData.get("id") ?? ""));
  if (!found) return { error: "Ce contenu n'attend plus votre réponse." };
  const { user, content } = found;

  await db
    .update(contents)
    .set({ status: "creation", submittedAt: null, updatedAt: new Date() })
    .where(eq(contents.id, content.id));

  const [version] = await db
    .select()
    .from(contentVersions)
    .where(eq(contentVersions.contentId, content.id))
    .orderBy(desc(contentVersions.number))
    .limit(1);

  await db.insert(contentVersions).values({
    contentId: content.id,
    number: (version?.number ?? 0) + 1,
    note,
    createdById: user.id,
  });
  if (version) {
    await db
      .update(contentVersions)
      .set({ rejectedAt: new Date(), rejectionReason: note })
      .where(eq(contentVersions.id, version.id));
  }

  await db.insert(comments).values({ contentId: content.id, authorId: user.id, body: note });

  await db.insert(activity).values({
    clientId: content.clientId,
    contentId: content.id,
    actorId: user.id,
    text: `Modification demandée par le client sur « ${content.title} » · ${note}`,
  });

  // Un refus client engage un aller-retour : le responsable est prévenu, et
  // la direction aussi, parce que c'est elle qui suit le rythme du mois.
  await notify({
    kind: "modification_demandee",
    title: `Modification demandée : ${content.title}`,
    body: `${user.name} demande une modification.\n\n« ${note} »`,
    href: `/contenu/${content.id}`,
    clientId: content.clientId,
    contentId: content.id,
    audience: "owner",
    ownerId: content.ownerId,
  });
  await notify({
    kind: "modification_demandee",
    title: `Modification demandée : ${content.title}`,
    body: `${user.name} demande une modification.\n\n« ${note} »`,
    href: `/contenu/${content.id}`,
    clientId: content.clientId,
    contentId: content.id,
    audience: "direction",
  });

  refresh(content.id);
  return { ok: "C'est noté, nous reprenons ce contenu. Il reste visible dans « En cours de modification », avec nos échanges." };
}

/**
 * « Un oubli de dernière minute » : une modification demandée sur un contenu
 * déjà validé, tant qu'il n'est pas publié.
 *
 * Le client se rend compte d'une erreur après avoir dit oui (un prix, une
 * date, un mot). Sans ce bouton, il écrivait sur WhatsApp et le post partait
 * quand même. Ici, la programmation Metricool est retirée d'abord — c'est ce
 * qui empêche la publication de l'erreur — puis le contenu repart en
 * fabrication avec la remarque, comme une demande de modification ordinaire.
 */
export async function clientLastMinuteChange(
  _prev: PortalFormState,
  formData: FormData,
): Promise<PortalFormState> {
  if (await enApercu()) return { error: LECTURE_SEULE };
  const note = String(formData.get("note") ?? "").trim();
  if (!note) return { error: "Dites en un mot ce qui doit changer." };

  const user = await requireUser();
  if (user.role !== "client" || !user.clientId) return { error: "Action réservée au client." };
  const id = String(formData.get("id") ?? "");
  const [content] = await db
    .select()
    .from(contents)
    .where(and(eq(contents.id, id), eq(contents.clientId, user.clientId)))
    .limit(1);
  if (!content) return { error: "Contenu introuvable." };
  if (content.publishedAt || content.status === "publie") {
    return { error: "Ce contenu est déjà publié : écrivez-nous, nous le corrigerons directement sur le réseau." };
  }
  if (content.status !== "pret") {
    return { error: "Ce contenu n'est pas encore validé : utilisez « Demander une modification »." };
  }

  // Retirer la publication programmée avant tout : si le retrait échoue,
  // l'équipe doit le savoir tout de suite, car le post partirait tel quel.
  let retrait: "rien" | "ok" | "echec" = "rien";
  let detail = "";
  if (content.metricoolPostId) {
    const r = await cancelSchedule(content.id, { userId: user.id, label: user.name }).catch(
      (e: Error) => ({ ok: false as const, error: e.message }),
    );
    retrait = r.ok ? "ok" : "echec";
    if (!r.ok) detail = r.error;
  }

  await db
    .update(contents)
    .set({ status: "creation", submittedAt: null, updatedAt: new Date() })
    .where(eq(contents.id, content.id));

  const [version] = await db
    .select()
    .from(contentVersions)
    .where(eq(contentVersions.contentId, content.id))
    .orderBy(desc(contentVersions.number))
    .limit(1);
  await db.insert(contentVersions).values({
    contentId: content.id,
    number: (version?.number ?? 0) + 1,
    note: `Oubli de dernière minute : ${note}`,
    createdById: user.id,
  });

  await db.insert(comments).values({
    contentId: content.id,
    authorId: user.id,
    body: `Oubli de dernière minute : ${note}`,
  });
  await db.insert(activity).values({
    clientId: content.clientId,
    contentId: content.id,
    actorId: user.id,
    text: `Oubli de dernière minute signalé par le client sur « ${content.title} » (déjà validé) · ${note}`,
  });

  const alerte =
    retrait === "echec"
      ? `\n\nATTENTION : la publication programmée n'a pas pu être retirée de Metricool (${detail}). À retirer à la main tout de suite, sinon elle partira telle quelle.`
      : retrait === "ok"
        ? "\n\nLa publication programmée a été retirée de Metricool automatiquement."
        : "";
  const quand = content.scheduledAt
    ? `\nPublication prévue le ${content.scheduledAt.toLocaleString("fr-FR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}.`
    : "";
  for (const audience of ["owner", "direction"] as const) {
    await notify({
      kind: "modification_demandee",
      title: `Oubli de dernière minute : ${content.title}`,
      body: `${user.name} demande une modification sur un contenu déjà validé.\n\n« ${note} »${quand}${alerte}`,
      href: `/contenu/${content.id}`,
      clientId: content.clientId,
      contentId: content.id,
      audience,
      ownerId: content.ownerId,
    });
  }

  refresh(content.id);
  // Le contenu quitte « validé » : le bloc qui portait le bouton disparaît de
  // la page. La confirmation s'affiche donc sur la page du contenu, qui reste.
  redirect(`/portail/contenu/${content.id}?oubli=${retrait === "echec" ? "urgent" : retrait === "ok" ? "pause" : "ok"}`);
}

function refresh(contentId: string) {
  revalidatePath("/portail");
  for (const p of ["/", "/approbations", "/production", "/a-publier", "/avancement"]) {
    revalidatePath(p);
  }
  revalidatePath(`/contenu/${contentId}`);
}
