import { Eyebrow } from "./primitives";
import { cn } from "@/lib/cn";

export type CoverAsset = { id: string; mimeType: string } | undefined;

const VIDEO = /^video\//;

/**
 * Le visuel d'un contenu, partout où il apparaît.
 *
 * Un même composant pour la vignette d'une carte de production, la pastille du
 * calendrier et l'image en grand d'une approbation : c'est le même média, et
 * le voir sous la même forme d'un écran à l'autre évite de se demander si
 * c'est bien le bon.
 *
 * Deux fichiers pour une image : la miniature des grilles (480 px) et la
 * version d'affichage (1440 px). `sizes` dit la largeur réelle à l'écran, et
 * le navigateur prend la miniature pour une pastille, la version d'affichage
 * pour une couverture en pleine largeur sur un téléphone — où la miniature,
 * étirée, sortait floue.
 *
 * Une vidéo n'a pas de miniature fabriquée (il faudrait ffmpeg, absent du
 * serveur) : le navigateur affiche lui-même sa première image, avec un bouton
 * lecture par-dessus. `lecture` la rend lisible sur place, avec ses commandes,
 * là où le contenu est montré en grand (page d'un contenu, approbations).
 */
export function Cover({
  asset,
  ratio = "4/5",
  className,
  label,
  sizes = "240px",
  lecture = false,
}: {
  asset: CoverAsset;
  ratio?: "4/5" | "1/1" | "16/9";
  className?: string;
  label?: string;
  /** Largeur affichée, au format de l'attribut HTML `sizes`. */
  sizes?: string;
  /** Vidéo : lecteur avec ses commandes plutôt qu'un aperçu. */
  lecture?: boolean;
}) {
  const box = cn(
    "relative block overflow-hidden rounded-card bg-slot",
    ratio === "4/5" && "aspect-4/5",
    ratio === "1/1" && "aspect-square",
    ratio === "16/9" && "aspect-video",
    className,
  );

  if (!asset) {
    return (
      <span className={cn(box, "border border-dashed border-line")}>
        <span className="flex h-full items-center justify-center px-2 text-center">
          <Eyebrow tone="muted">{label ?? "Sans visuel"}</Eyebrow>
        </span>
      </span>
    );
  }

  if (VIDEO.test(asset.mimeType)) {
    // Pastille de calendrier ou de liste (quelques dizaines de pixels) : pas de
    // première image à charger, seulement le signe lecture, à sa taille.
    const petit = /^\d+px$/.test(sizes) && parseInt(sizes, 10) <= 64;
    return <VideoMedia id={asset.id} lecture={lecture} petit={petit} className={box} />;
  }

  return (
    <span className={box}>
      {/* eslint-disable-next-line @next/next/no-img-element -- média servi après
          contrôle d'accès, avec ses propres dérivées : next/image n'accepte pas de srcSet. */}
      <img
        src={`/api/media/${asset.id}?format=thumb`}
        srcSet={`/api/media/${asset.id}?format=thumb 480w, /api/media/${asset.id} 1440w`}
        sizes={sizes}
        alt=""
        loading="lazy"
        decoding="async"
        className="absolute inset-0 h-full w-full object-cover"
      />
    </span>
  );
}

/**
 * Une vidéo hébergée dans Pilot. En aperçu : la première image, muette, avec
 * un bouton lecture (le clic suit le lien qui l'entoure). En lecture : le
 * lecteur du navigateur, qui marche aussi sur iPhone grâce à l'envoi par
 * morceaux de /api/media.
 */
export function VideoMedia({
  id,
  lecture,
  petit,
  className,
}: {
  id: string;
  lecture?: boolean;
  petit?: boolean;
  className?: string;
}) {
  const src = `/api/media/${id}`;
  if (lecture) {
    return (
      <span className={cn(className, "bg-black")}>
        <video
          src={src}
          poster={`${src}?format=poster`}
          controls
          playsInline
          preload="metadata"
          className="absolute inset-0 h-full w-full bg-black object-contain"
        />
      </span>
    );
  }
  if (petit) {
    return (
      <span className={cn(className, "bg-night")}>
        <span className="absolute inset-0 flex items-center justify-center text-white">
          <svg width="40%" height="40%" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
            <path d="M8 5.5v13l11-6.5z" />
          </svg>
        </span>
        <span className="sr-only">Vidéo</span>
      </span>
    );
  }
  return (
    <span className={cn(className, "bg-black")}>
      {/* La couverture fabriquée par le serveur : rien de la vidéo n'est chargé
          tant qu'on ne la lance pas, une liste de dix vidéos reste légère. */}
      <video
        src={src}
        poster={`${src}?format=poster`}
        muted
        playsInline
        preload="none"
        tabIndex={-1}
        aria-hidden
        className="pointer-events-none absolute inset-0 h-full w-full object-cover"
      />
      <span className="absolute inset-0 flex items-center justify-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-night/70 text-white shadow-lg">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
            <path d="M8 5.5v13l11-6.5z" />
          </svg>
        </span>
      </span>
      <span className="sr-only">Vidéo</span>
    </span>
  );
}
