import "server-only";

import { getSecret } from "@/lib/secrets";

/*
 * Abby en écriture : client, devis, facture, pour l'admin de taochyagency.com
 * (onglet Prospection → « Réponses et devis »).
 *
 * Ce que ce module fait, et seulement sur demande de l'admin, après un clic
 * de confirmation d'Emmanuel :
 *   - lire le catalogue de produits ;
 *   - retrouver le client (organisation) par son nom ou son e-mail, ou le créer ;
 *   - créer un devis ou une facture EN BROUILLON avec les lignes données, puis
 *     relire le brouillon (totaux calculés par Abby, conditions de finalisation) ;
 *   - finaliser ce brouillon (numérotation légale par Abby) après y avoir
 *     ajouté une note de pied de page (le lien de paiement).
 *
 * Ce qu'il ne fait jamais : numéroter lui-même, envoyer un document par
 * e-mail, marquer payé, annuler, supprimer. La numérotation est celle d'Abby.
 * API publique documentée sur docs.abby.fr (guides « Facturer un client » et
 * « Du devis à la facture »). Les montants sont en centimes.
 */

const BASE = process.env.ABBY_API_URL?.replace(/\/+$/, "") || "https://api.app-abby.com";

export const TVA = ["FR_850", "FR_2000", "FR_1000", "FR_550", "FR_210", "FR_00HT", "FR_00UE", "FR_0HUE"] as const;
export type CodeTva = (typeof TVA)[number];
export const UNITES = ["unit", "fixed_rate", "hour", "day", "month", "year", "page", "license"] as const;
export type Unite = (typeof UNITES)[number];
const TYPES_LIGNE = ["service_delivery", "commercial_or_craft_services", "sale_of_goods", "sale_of_manufactured_goods"];

export class ErreurAbby extends Error {
  readonly statut: number;
  constructor(message: string, statut: number) {
    super(message);
    this.statut = statut;
  }
}

type Raw = Record<string, unknown>;
const s = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null);

async function appel<T>(methode: "GET" | "POST" | "PATCH", chemin: string, corps?: unknown, params: Record<string, string> = {}): Promise<T> {
  const cle = await getSecret("abby");
  if (!cle) throw new ErreurAbby("Abby n'est pas raccordé à Pilot (Réglages → Abby).", 503);
  const url = new URL(BASE + chemin);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, {
    method: methode,
    headers: {
      Authorization: `Bearer ${cle.token}`,
      Accept: "application/json",
      ...(corps !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: corps !== undefined ? JSON.stringify(corps) : undefined,
    signal: AbortSignal.timeout(30_000),
    cache: "no-store",
  });
  const texte = await res.text();
  let json: unknown = null;
  try {
    json = texte ? JSON.parse(texte) : null;
  } catch {
    json = null;
  }
  if (res.status === 401) throw new ErreurAbby("Abby refuse la clé d'API (401). Vérifiez la clé dans Pilot → Réglages → Abby.", 502);
  if (!res.ok) {
    // Le message d'Abby est en français et ne contient pas la clé : utile à Emmanuel.
    const m = json && typeof json === "object" ? (json as Raw).message : null;
    const detail = Array.isArray(m) ? m.map(s).join(" ; ") : s(m);
    throw new ErreurAbby(`Abby ${res.status} sur ${methode} ${chemin.replace(/[0-9a-f-]{20,}/gi, "…")}${detail ? ` : ${detail.slice(0, 300)}` : ""}`, 502);
  }
  return json as T;
}

/* ------------------------------------------------------------ catalogue -- */

export type ProduitAbby = { id: string; designation: string; description: string; prixHtCents: number; tva: string; unite: string; type: string };

const texteSeul = (html: string) =>
  html
    .replace(/<\/(p|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*/g, "\n")
    .trim();

let catalogue: { at: number; produits: (ProduitAbby & { descriptionHtml: string })[] } | null = null;

async function lireCatalogue() {
  if (catalogue && Date.now() - catalogue.at < 10 * 60_000) return catalogue.produits;
  const r = await appel<{ docs?: Raw[]; data?: Raw[]; products?: Raw[] }>("GET", "/v2/catalog", undefined, { page: "1", limit: "100" });
  const produits = (r.docs ?? r.data ?? r.products ?? []).map((p) => ({
    id: s(p.id),
    designation: s(p.designation),
    descriptionHtml: s(p.description),
    description: texteSeul(s(p.description)).slice(0, 400),
    prixHtCents: num(p.unitPrice) ?? num(p.priceWithoutTaxes) ?? 0,
    tva: s(p.vatCode) || "FR_850",
    unite: s(p.unit) || "unit",
    type: s(p.type) || "service_delivery",
  }));
  catalogue = { at: Date.now(), produits };
  return produits;
}

/** Le catalogue de produits d'Abby (100 au plus), sans les descriptions HTML. */
export async function produitsAbby(): Promise<ProduitAbby[]> {
  return (await lireCatalogue()).map((p) => ({ id: p.id, designation: p.designation, description: p.description, prixHtCents: p.prixHtCents, tva: p.tva, unite: p.unite, type: p.type }));
}

/* --------------------------------------------------------------- client -- */

export type ClientDemande = {
  abbyId?: string | null;
  nom: string;
  email?: string | null;
  adresse?: string | null;
  codePostal?: string | null;
  ville?: string | null;
  /** Code pays ISO (FR, RE…). La Réunion : RE. */
  pays?: string | null;
};

const cleNom = (v: string) =>
  v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Retrouve l'organisation Abby (même nom, ou même e-mail), sinon la crée. */
export async function trouverOuCreerClient(c: ClientDemande): Promise<{ id: string; nom: string; cree: boolean }> {
  if (c.abbyId) return { id: c.abbyId, nom: c.nom, cree: false };
  const r = await appel<{ docs?: Raw[] }>("GET", "/organizations", undefined, { page: "1", limit: "20", search: c.nom.slice(0, 80) });
  const email = (c.email ?? "").toLowerCase();
  const voulu = cleNom(c.nom);
  const trouve = (r.docs ?? []).find((o) => {
    const emails = ((o.emails as unknown[]) ?? []).map((e) => s(e).toLowerCase());
    return cleNom(s(o.name)) === voulu || cleNom(s(o.commercialName)) === voulu || (email !== "" && emails.includes(email));
  });
  if (trouve) return { id: s(trouve.id), nom: s(trouve.name), cree: false };

  const corps: Raw = { name: c.nom.slice(0, 160) };
  if (c.email) corps.emails = [c.email];
  // Abby exige les quatre champs de l'adresse : sans l'un d'eux, pas d'adresse (Emmanuel la complète dans Abby).
  if (c.adresse && c.codePostal && c.ville && c.pays && /^[A-Z]{2}$/.test(c.pays)) {
    corps.billingAddress = { address: c.adresse, zipCode: c.codePostal, city: c.ville, country: c.pays };
  }
  const cree = await appel<Raw>("POST", "/organization", corps);
  if (!s(cree?.id)) throw new ErreurAbby("Abby n'a pas renvoyé l'identifiant du client créé.", 502);
  return { id: s(cree.id), nom: s(cree.name) || c.nom, cree: true };
}

/* -------------------------------------------------------- les documents -- */

export type LigneDemande = {
  productId?: string | null;
  designation: string;
  quantite: number;
  prixHtCents: number;
  tva?: CodeTva | null;
  unite?: Unite | null;
};

export type TypeDocument = "devis" | "facture";

export type Brouillon = {
  id: string;
  type: TypeDocument;
  etat: string;
  numero: string;
  totalHtCents: number;
  totalTtcCents: number;
  finalisable: boolean;
  manques: string[];
};

function lireDocument(d: Raw, type: TypeDocument): Brouillon {
  const total = (d.total ?? {}) as Raw;
  const reqs = Array.isArray(d.finalizeRequirements) ? (d.finalizeRequirements as Raw[]) : [];
  return {
    id: s(d.id),
    type,
    etat: s(d.state),
    numero: s(d.number),
    totalHtCents: num(total.amountWithoutTaxAfterDiscount) ?? num(d.totalAmountWithoutTax) ?? 0,
    totalTtcCents: num(total.amountWithTaxAfterDiscount) ?? num(d.totalAmountWithTax) ?? 0,
    finalisable: d.finalizable === true,
    manques: reqs.map((r) => s(r.message) || s(r.name)).filter(Boolean),
  };
}

/** Les lignes au format d'Abby. Un produit du catalogue apporte sa description et son type. */
export function lignesAbby(lignes: LigneDemande[], produits: (ProduitAbby & { descriptionHtml?: string })[]) {
  return lignes.map((l) => {
    const p = l.productId ? produits.find((x) => x.id === l.productId) : undefined;
    const ligne: Raw = {
      designation: l.designation.slice(0, 200),
      quantity: l.quantite,
      quantityUnit: l.unite ?? (p?.unite as Unite | undefined) ?? "unit",
      unitPrice: Math.round(l.prixHtCents),
      type: p && TYPES_LIGNE.includes(p.type) ? p.type : "service_delivery",
      vatCode: l.tva ?? p?.tva ?? "FR_850",
    };
    if (p) {
      ligne.productId = p.id;
      if (p.descriptionHtml) ligne.description = p.descriptionHtml;
    }
    return ligne;
  });
}

/** Crée le devis ou la facture en brouillon, pose les lignes et relit le résultat. Rien n'est finalisé. */
export async function creerBrouillon(type: TypeDocument, clientId: string, lignes: LigneDemande[]): Promise<Brouillon> {
  const produits = lignes.some((l) => l.productId) ? await lireCatalogue() : [];
  const inconnu = lignes.find((l) => l.productId && !produits.some((p) => p.id === l.productId));
  if (inconnu) throw new ErreurAbby(`Produit Abby inconnu : ${inconnu.designation}`, 422);
  const cid = encodeURIComponent(clientId);
  const doc =
    type === "devis"
      ? await appel<Raw>("POST", `/v2/billing/estimate/${cid}`, { estimateType: "estimate" })
      : await appel<Raw>("POST", `/v2/billing/invoice/${cid}`);
  const id = s(doc?.id);
  if (!id) throw new ErreurAbby("Abby n'a pas renvoyé l'identifiant du brouillon.", 502);
  await appel("PATCH", `/v2/billing/${encodeURIComponent(id)}/lines`, { lines: lignesAbby(lignes, produits) });
  return lireDocument(await appel<Raw>("GET", `/v2/billing/${encodeURIComponent(id)}`), type);
}

/** Relit un document (état, totaux, numéro). */
export async function lireBrouillon(id: string, type: TypeDocument): Promise<Brouillon> {
  return lireDocument(await appel<Raw>("GET", `/v2/billing/${encodeURIComponent(id)}`), type);
}

/**
 * Ajoute la note (le lien de paiement) au pied du brouillon, puis le finalise :
 * Abby lui donne son numéro légal et il n'est plus modifiable. Un document déjà
 * finalisé est renvoyé tel quel (un second clic ne fait rien de plus).
 */
export async function finaliser(id: string, type: TypeDocument, note: string): Promise<Brouillon> {
  const eid = encodeURIComponent(id);
  const avant = await appel<Raw>("GET", `/v2/billing/${eid}`);
  if (s(avant.state) !== "draft") return lireDocument(avant, type);
  if (note.trim()) {
    const ancien = s(avant.footerNote).trim();
    const footerNote = ancien.includes(note.trim()) ? ancien : [ancien, note.trim()].filter(Boolean).join("\n\n");
    const chemin = type === "devis" ? `/v2/billing/estimate/${eid}/general-informations` : `/v2/billing/invoice/${eid}/general-informations`;
    await appel("PATCH", chemin, { footerNote });
  }
  const relu = lireDocument(await appel<Raw>("GET", `/v2/billing/${eid}`), type);
  if (!relu.finalisable) {
    throw new ErreurAbby(`Abby ne peut pas encore finaliser ce document : ${relu.manques.join(" ; ") || "condition inconnue"}. Le brouillon est dans Abby.`, 409);
  }
  await appel("PATCH", `/v2/billing/${eid}/finalize`);
  return lireDocument(await appel<Raw>("GET", `/v2/billing/${eid}`), type);
}

/** Le PDF d'un document finalisé (GET /v2/billing/{id}/download : le fichier lui-même, pas une URL). */
export async function pdfDocument(id: string): Promise<ArrayBuffer> {
  const cle = await getSecret("abby");
  if (!cle) throw new ErreurAbby("Abby n'est pas raccordé à Pilot (Réglages → Abby).", 503);
  const res = await fetch(`${BASE}/v2/billing/${encodeURIComponent(id)}/download`, {
    headers: { Authorization: `Bearer ${cle.token}`, Accept: "application/pdf" },
    signal: AbortSignal.timeout(30_000),
    cache: "no-store",
  });
  if (!res.ok) throw new ErreurAbby(`Abby ${res.status} sur le téléchargement du PDF`, 502);
  const buf = await res.arrayBuffer();
  if (buf.byteLength > 6 * 1024 * 1024) throw new ErreurAbby("PDF trop gros (6 Mo au plus).", 502);
  return buf;
}
