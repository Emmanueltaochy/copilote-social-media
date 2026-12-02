"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { and, eq } from "drizzle-orm";
import { db, clientIdeas } from "@/db";
import { requireUser } from "@/lib/auth";
import { APERCU_COOKIE } from "@/lib/portail";
import { notify } from "@/lib/notify";

export type IdeeState = { error?: string; ok?: string };

/**
 * La boîte à idées est le seul endroit du portail où l'agence écrit aussi
 * depuis l'aperçu : noter une idée n'engage pas le client (rien ne se valide,
 * rien ne se publie), et c'est précisément un mur partagé. Chaque idée garde
 * le nom de son auteur réel ; celles de l'équipe sont signées « Équipe ».
 */
async function auteur() {
  const user = await requireUser();
  if (user.role === "client") {
    if (!user.clientId) return null;
    return { user, clientId: user.clientId, agence: false };
  }
  if (user.role === "videaste") return null;
  const jar = await cookies();
  const clientId = jar.get(APERCU_COOKIE)?.value ?? null;
  if (!clientId) return null;
  return { user, clientId, agence: true };
}

export async function ajouterIdee(_prev: IdeeState, formData: FormData): Promise<IdeeState> {
  const a = await auteur();
  if (!a) return { error: "Connectez-vous pour ajouter une idée." };
  const body = String(formData.get("body") ?? "").trim();
  if (!body) return { error: "Écrivez votre idée en quelques mots." };
  if (body.length > 2000) return { error: "Idée trop longue : 2 000 caractères au plus." };

  await db.insert(clientIdeas).values({
    clientId: a.clientId,
    authorId: a.user.id,
    authorName: a.user.name,
    fromAgency: a.agence,
    body,
  });

  // L'idée d'un client est un signal pour l'équipe : elle est prévenue, sans
  // courriel (une idée n'est pas une urgence). Celle de l'agence apparaît
  // simplement sur le mur du client.
  if (!a.agence) {
    await notify({
      kind: "message",
      title: `Nouvelle idée de ${a.user.name}`,
      body,
      href: "/idees",
      clientId: a.clientId,
      audience: "equipe",
      exceptUserId: a.user.id,
      email: false,
    });
  }

  revalidatePath("/portail/idees");
  return { ok: "Merci, votre idée est notée." };
}

export async function supprimerIdee(formData: FormData): Promise<void> {
  const a = await auteur();
  if (!a) return;
  const id = String(formData.get("id") ?? "");
  const [idee] = await db
    .select()
    .from(clientIdeas)
    .where(and(eq(clientIdeas.id, id), eq(clientIdeas.clientId, a.clientId)))
    .limit(1);
  // L'auteur retire la sienne ; l'équipe peut retirer n'importe laquelle.
  if (!idee || (!a.agence && idee.authorId !== a.user.id)) return;
  await db.delete(clientIdeas).where(eq(clientIdeas.id, id));
  revalidatePath("/portail/idees");
}
