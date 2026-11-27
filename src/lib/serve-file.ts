import { createReadStream } from "node:fs";
import { Readable } from "node:stream";

/**
 * Répond avec un fichier du disque, en acceptant les demandes par morceaux
 * (en-tête `Range`).
 *
 * Sans elles, une vidéo ne se lit pas : Safari, sur iPhone et iPad, refuse de
 * lancer une vidéo dont le serveur ne sait pas envoyer un morceau précis, et
 * les autres navigateurs ne peuvent ni avancer dans la vidéo ni commencer la
 * lecture avant d'avoir tout téléchargé.
 */
export function fileResponse(
  request: Request,
  file: string,
  size: number,
  headers: Record<string, string>,
): Response {
  const base = { ...headers, "Accept-Ranges": "bytes" };
  const range = parseRange(request.headers.get("range"), size);

  if (range === "invalide") {
    return new Response(null, { status: 416, headers: { ...base, "Content-Range": `bytes */${size}` } });
  }
  if (!range) {
    const stream = Readable.toWeb(createReadStream(file)) as ReadableStream;
    return new Response(stream, { headers: { ...base, "Content-Length": String(size) } });
  }

  const { start, end } = range;
  const stream = Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream;
  return new Response(stream, {
    status: 206,
    headers: {
      ...base,
      "Content-Length": String(end - start + 1),
      "Content-Range": `bytes ${start}-${end}/${size}`,
    },
  });
}

/**
 * Lit un en-tête `Range: bytes=début-fin` (un seul morceau : c'est ce que
 * demandent les lecteurs vidéo). `null` : pas de demande, on envoie tout.
 */
export function parseRange(header: string | null, size: number): { start: number; end: number } | "invalide" | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null; // plusieurs morceaux ou autre unité : on envoie tout
  const [, a, b] = m;
  if (a === "" && b === "") return null;
  let start: number;
  let end: number;
  if (a === "") {
    // « bytes=-500 » : les 500 derniers octets.
    const n = Number(b);
    if (n === 0) return "invalide";
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(a);
    end = b === "" ? size - 1 : Math.min(Number(b), size - 1);
  }
  if (start >= size || start > end) return "invalide";
  return { start, end };
}
