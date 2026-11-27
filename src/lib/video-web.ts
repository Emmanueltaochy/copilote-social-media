import "server-only";

import { spawn } from "node:child_process";
import { rename, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { absolutePath } from "@/lib/storage";

/**
 * Une version légère de chaque vidéo, pour la regarder dans l'app et le
 * portail.
 *
 * Une vidéo sortie d'un iPhone pèse souvent plusieurs centaines de mégaoctets
 * (4K, HEVC, débit élevé) : envoyée telle quelle, elle met longtemps à
 * démarrer sur un téléphone, et certains ordinateurs ne savent pas la lire.
 * On en fabrique donc une copie au format que tous les navigateurs lisent
 * (H.264 + AAC), en 1080 pixels au plus, avec ses informations de lecture en
 * tête du fichier (« faststart ») : la lecture commence dès les premiers
 * octets reçus. Plus une image de couverture.
 *
 * L'original n'est jamais touché : c'est lui qui part à la publication
 * (lien signé de Metricool) et au téléchargement.
 *
 * Une seule conversion à la fois, à priorité basse : le serveur héberge aussi
 * la base de données et d'autres sites.
 */

export function lecturePathFor(storagePath: string): string {
  const ext = path.extname(storagePath);
  return `${storagePath.slice(0, -ext.length)}.lecture.mp4`;
}

export function posterPathFor(storagePath: string): string {
  const ext = path.extname(storagePath);
  return `${storagePath.slice(0, -ext.length)}.poster.jpg`;
}

const enAttente: string[] = [];
const prevus = new Set<string>();
let enCours = false;
/** ffmpeg absent (poste de développement sans lui) : on ne réessaie pas à chaque requête. */
let indisponible = false;

/** Demande la version légère d'une vidéo, si elle n'existe pas déjà. Ne bloque jamais. */
export function prevoirVersionLegere(storagePath: string): void {
  if (indisponible || prevus.has(storagePath)) return;
  prevus.add(storagePath);
  enAttente.push(storagePath);
  void suivante();
}

async function existe(p: string): Promise<boolean> {
  try {
    return (await stat(p)).size > 0;
  } catch {
    return false;
  }
}

async function suivante(): Promise<void> {
  if (enCours) return;
  const storagePath = enAttente.shift();
  if (!storagePath) return;
  enCours = true;
  try {
    await fabriquer(storagePath);
  } catch (e) {
    console.error(`[video] version légère impossible pour ${storagePath} :`, (e as Error).message);
  } finally {
    enCours = false;
    void suivante();
  }
}

async function fabriquer(storagePath: string): Promise<void> {
  const source = absolutePath(storagePath);
  const lecture = absolutePath(lecturePathFor(storagePath));
  const poster = absolutePath(posterPathFor(storagePath));

  if (!(await existe(poster))) {
    const tmp = `${poster}.tmp.jpg`;
    // Une image prise une demi-seconde après le début : la toute première est
    // souvent noire ou floue.
    await ffmpeg(["-y", "-ss", "0.5", "-i", source, "-frames:v", "1", "-vf", "scale=720:-2", "-q:v", "4", tmp]).catch(
      () => ffmpeg(["-y", "-i", source, "-frames:v", "1", "-vf", "scale=720:-2", "-q:v", "4", tmp]),
    );
    await rename(tmp, poster);
  }

  if (!(await existe(lecture))) {
    const tmp = `${lecture}.tmp.mp4`;
    try {
      await ffmpeg([
        "-y",
        "-i", source,
        // 1080 px sur le petit côté au plus, sans jamais agrandir : un Reel
        // vertical reste en 1080×1920, une vidéo paysage en 1920×1080.
        "-vf", "scale='if(gt(iw,ih),-2,min(1080,iw))':'if(gt(iw,ih),min(1080,ih),-2)'",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "24",
        "-maxrate", "5M", "-bufsize", "10M",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "128k",
        "-movflags", "+faststart",
        tmp,
      ]);
      await rename(tmp, lecture);
    } catch (e) {
      await unlink(tmp).catch(() => {});
      throw e;
    }
  }
}

function ffmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    // nice : la conversion passe après tout le reste sur la machine.
    const child = spawn("nice", ["-n", "15", "ffmpeg", "-hide_banner", "-loglevel", "error", "-threads", "2", ...args], {
      stdio: ["ignore", "ignore", "pipe"],
    });
    let erreur = "";
    child.stderr.on("data", (d: Buffer) => {
      erreur = (erreur + d.toString()).slice(-2000);
    });
    child.on("error", (e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") indisponible = true;
      reject(e);
    });
    child.on("close", (code) => {
      if (code === 0) resolve();
      else {
        if (code === 127) indisponible = true;
        reject(new Error(erreur.trim() || `ffmpeg a échoué (code ${code})`));
      }
    });
  });
}
