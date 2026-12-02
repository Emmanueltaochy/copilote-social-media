"use client";

import { useActionState, useState } from "react";
import { clientLastMinuteChange, type PortalFormState } from "./actions";

/**
 * « Un oubli de dernière minute ? » : demander une modification sur un
 * contenu déjà validé, tant qu'il n'est pas publié.
 *
 * Le bouton reste discret tant qu'on ne l'ouvre pas : il ne doit pas faire
 * douter d'une validation, seulement rattraper une erreur repérée après coup.
 */
export function OubliDerniereMinute({ id, compact = false }: { id: string; compact?: boolean }) {
  const [ouvert, setOuvert] = useState(false);
  const [state, action, pending] = useActionState<PortalFormState, FormData>(clientLastMinuteChange, {});

  if (state.ok) {
    return (
      <p className="rounded-control border border-ok bg-ok-bg px-3 py-2 text-base text-ok">{state.ok}</p>
    );
  }

  if (!ouvert) {
    return (
      <button
        type="button"
        onClick={() => setOuvert(true)}
        className={`self-start cursor-pointer rounded-full border border-line bg-paper font-semibold text-ink hover:border-line-strong ${compact ? "px-3 py-[6px] text-small" : "px-4 py-2 text-base"}`}
      >
        Un oubli de dernière minute ?
      </button>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="id" value={id} />
      <label className="flex flex-col gap-[6px]">
        <span className="eyebrow text-ink-3">Ce qui doit changer</span>
        <textarea
          name="note"
          rows={3}
          autoFocus
          placeholder="Le prix a changé : c'est 49 € et non 59 €."
          className="w-full rounded-control border border-line bg-paper px-4 py-2 text-base outline-none focus:border-gold"
        />
      </label>
      <p className="text-small text-ink-3">
        La publication prévue est mise en pause : le contenu revient chez nous pour correction, puis
        vous le revalidez.
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={pending}
          className="cursor-pointer rounded-full border border-night bg-night px-4 py-2 text-base font-semibold text-white hover:opacity-85 disabled:opacity-60"
        >
          {pending ? "Un instant…" : "Envoyer la modification"}
        </button>
        <button
          type="button"
          onClick={() => setOuvert(false)}
          className="cursor-pointer rounded-full border border-line bg-paper px-4 py-2 text-base font-semibold text-ink hover:border-line-strong"
        >
          Annuler
        </button>
      </div>
      {state.error ? (
        <p className="rounded-control border border-alert-line bg-alert-bg px-3 py-2 text-base text-alert">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
