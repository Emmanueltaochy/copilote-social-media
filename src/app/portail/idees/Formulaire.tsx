"use client";

import { useActionState, useEffect, useRef } from "react";
import { ajouterIdee, type IdeeState } from "../actions-idees";

/** Noter une idée en quelques secondes : un champ, un bouton. */
export function FormulaireIdee({ accent }: { accent: string }) {
  const [state, action, pending] = useActionState<IdeeState, FormData>(ajouterIdee, {});
  const form = useRef<HTMLFormElement>(null);
  // Une fois l'idée notée, le champ se vide pour la suivante.
  useEffect(() => {
    if (state.ok) form.current?.reset();
  }, [state]);

  return (
    <form ref={form} action={action} className="flex flex-col gap-3">
      <label className="flex flex-col gap-[6px]">
        <span className="eyebrow text-ink-3">Votre idée</span>
        <textarea
          name="body"
          rows={3}
          maxLength={2000}
          placeholder="Une vidéo de l'équipe qui prépare la vitrine de Noël ; un post sur la nouvelle carte…"
          className="w-full rounded-control border border-line bg-paper px-4 py-3 text-lead outline-none focus:border-gold"
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className="cursor-pointer rounded-full border-none px-5 py-[10px] text-base font-semibold text-white hover:opacity-85 disabled:opacity-60"
          style={{ background: accent }}
        >
          {pending ? "Un instant…" : "Ajouter l'idée"}
        </button>
        {state.ok ? <span className="text-base text-ok">{state.ok}</span> : null}
        {state.error ? <span className="text-base text-alert">{state.error}</span> : null}
      </div>
    </form>
  );
}
