"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, clientIdeas } from "@/db";
import { requireStaff } from "@/lib/auth";

const STATUTS = ["nouvelle", "retenue", "realisee"];

/** L'équipe trie les idées des portails : retenue, réalisée, ou retirée. */
export async function statutIdeeAgence(formData: FormData): Promise<void> {
  await requireStaff();
  const id = String(formData.get("id") ?? "");
  const statut = String(formData.get("statut") ?? "");
  if (statut === "supprimer") {
    await db.delete(clientIdeas).where(eq(clientIdeas.id, id));
  } else if (STATUTS.includes(statut)) {
    await db.update(clientIdeas).set({ status: statut }).where(eq(clientIdeas.id, id));
  }
  revalidatePath("/idees");
  revalidatePath("/portail/idees");
}
