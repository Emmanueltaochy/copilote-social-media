"use client";

import { useActionState, useEffect, useRef } from "react";
import { clientComment } from "./actions-echanges";
import type { PortalFormState } from "./actions";

export type Message = {
  id: string;
  body: string;
  auteur: string;
  /** Le message vient du client (affiché à droite), sinon de l'agence. */
  duClient: boolean;
  quand: string;
  /** Vue du carrousel visée, s'il y en a une. */
  slide?: number | null;
};

/**
 * Le fil d'échanges d'un contenu, entre le client et l'agence.
 *
 * Il reste visible quel que soit l'état du contenu : après une demande de
 * modification, le client garde sous les yeux le post, sa remarque et nos
 * réponses, au lieu de voir le contenu disparaître de son portail.
 */
export function Echanges({
  id,
  messages,
  agence,
  vues = 0,
}: {
  id: string;
  messages: Message[];
  agence: string;
  /** Nombre de vues du carrousel : au-delà d'une, le client peut viser la sienne. */
  vues?: number;
}) {
  const [state, action, pending] = useActionState<PortalFormState, FormData>(clientComment, {});
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.ok) form.current?.reset();
  }, [state]);

  return (
    <div className="flex flex-col gap-3">
      {messages.length === 0 ? (
        <p className="text-base text-ink-3">Aucun échange pour l&apos;instant. Une question sur ce contenu ? Écrivez-nous ici.</p>
      ) : (
        <div className="flex flex-col gap-2">
          {messages.map((m) => (
            <div key={m.id} className={`flex ${m.duClient ? "justify-end" : "justify-start"}`}>
              <div
                className={`flex max-w-[85%] flex-col gap-1 rounded-[16px] px-4 py-[10px] ${
                  m.duClient ? "bg-night text-white" : "border border-line bg-canvas text-ink"
                }`}
              >
                <span className={`text-micro ${m.duClient ? "text-white/70" : "text-ink-3"}`}>
                  {m.duClient ? "Vous" : m.auteur || agence} · {m.quand}
                  {m.slide ? ` · vue ${m.slide}` : ""}
                </span>
                <span className="whitespace-pre-wrap text-base leading-relaxed">{m.body}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      <form ref={form} action={action} className="flex flex-col gap-2">
        <input type="hidden" name="id" value={id} />
        <label className="flex flex-col gap-[6px]">
          <span className="eyebrow text-ink-3">Votre message</span>
          <textarea
            name="body"
            rows={2}
            required
            placeholder="Une précision, une question sur ce contenu…"
            className="w-full rounded-control border border-line bg-paper px-4 py-2 text-base outline-none focus:border-gold"
          />
        </label>
        {vues > 1 ? (
          <label className="flex items-center gap-2 text-base text-ink-2">
            Concerne
            <select
              name="slide"
              defaultValue=""
              className="rounded-control border border-line bg-paper px-3 py-[6px] text-base outline-none focus:border-gold"
            >
              <option value="">tout le carrousel</option>
              {Array.from({ length: vues }, (_, i) => (
                <option key={i + 1} value={i + 1}>
                  la vue {i + 1}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <button
          type="submit"
          disabled={pending}
          className="self-start cursor-pointer rounded-full border border-night bg-night px-4 py-2 text-base font-semibold text-white hover:opacity-85 disabled:opacity-60"
        >
          {pending ? "Un instant…" : "Envoyer"}
        </button>
        {state.error ? (
          <p className="rounded-control border border-alert-line bg-alert-bg px-3 py-2 text-base text-alert">{state.error}</p>
        ) : null}
      </form>
    </div>
  );
}
