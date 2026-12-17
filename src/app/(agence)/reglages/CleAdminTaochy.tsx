"use client";

import { useActionState, useState } from "react";
import { creerCleAdmin, revoquerCleAdmin, type CleImportState } from "./import-actions";

const primaire = "cursor-pointer rounded-full border-none bg-night px-4 py-2 text-base font-medium text-white hover:opacity-85 disabled:opacity-60";
const secondaire = "cursor-pointer rounded-full border border-line bg-paper px-3 py-1 text-small font-medium text-ink-2 hover:border-alert hover:text-alert";

type Cle = { id: string; name: string; prefix: string; createdAt: string; lastUsedAt: string | null };

const jour = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" }) : "jamais";

/**
 * La clé que l'admin taochyagency.com utilise pour lire les réponses des
 * prospects et créer devis et factures dans Abby (sur clic d'Emmanuel).
 */
export function CleAdminTaochy({ cles, abby }: { cles: Cle[]; abby: boolean }) {
  const [state, action, pending] = useActionState<CleImportState, FormData>(creerCleAdmin, {});
  const [copie, setCopie] = useState(false);
  return (
    <div className="flex flex-col gap-3 p-[14px] px-5">
      <p className="text-base text-ink-2">
        L&apos;onglet Prospection → « Réponses et devis » de taochyagency.com/admin lit ici les réponses des prospects (relevé Gmail) et crée
        les devis et factures dans Abby, toujours après votre clic de confirmation. La clé se colle dans l&apos;admin : Réglages → « Liaison Pilot
        (réponses et devis) ». Jarvis s&apos;en sert aussi, en lecture seule, pour annoncer le revenu mensuel, le facturé du mois et les
        devis en attente, et pour le point « community » (avancement des publications par client).
      </p>
      {!abby ? <p className="text-small text-alert">Abby n&apos;est pas raccordé : les devis ne pourront pas être créés.</p> : null}
      {cles.length ? (
        <div className="flex flex-col divide-y divide-line rounded-control border border-line">
          {cles.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="clip text-base text-ink">{c.name}</span>
                <span className="text-small text-ink-3">
                  {c.prefix}… · créée le {jour(c.createdAt)} · dernier usage : {jour(c.lastUsedAt)}
                </span>
              </span>
              <form action={revoquerCleAdmin}>
                <input type="hidden" name="id" value={c.id} />
                <button type="submit" className={secondaire}>
                  Révoquer
                </button>
              </form>
            </div>
          ))}
        </div>
      ) : null}
      <form action={action} className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={pending} className={primaire}>
          {pending ? "Création…" : cles.length ? "Créer une nouvelle clé" : "Créer la clé de l'admin"}
        </button>
        {state.error ? <span className="text-small text-alert">{state.error}</span> : null}
      </form>
      {state.jeton ? (
        <div className="flex flex-col gap-2 rounded-control border border-warn bg-warn-bg p-3">
          <span className="text-small font-semibold text-ink">Copiez la clé maintenant : elle ne s&apos;affichera plus jamais.</span>
          <code className="block overflow-x-auto rounded-control bg-paper px-3 py-2 text-small break-all">{state.jeton}</code>
          <button
            type="button"
            className="w-fit cursor-pointer rounded-full border border-line bg-paper px-3 py-1 text-small font-medium text-ink"
            onClick={() => void navigator.clipboard.writeText(state.jeton!).then(() => setCopie(true))}
          >
            {copie ? "Copiée" : "Copier la clé"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
