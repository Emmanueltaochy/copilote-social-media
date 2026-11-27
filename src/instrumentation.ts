/**
 * Applique les migrations au démarrage du serveur.
 *
 * Le déploiement se résume ainsi à « tirer l'image et redémarrer » : aucune
 * commande manuelle à lancer sur le VPS, donc aucune étape qu'on puisse
 * oublier entre le code et le schéma qu'il attend.
 */
export async function register() {
  // Next exécute aussi ce fichier pendant la construction, où aucune base
  // n'existe : on ne migre qu'au démarrage réel du serveur.
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (!process.env.DATABASE_URL) {
    console.warn("[pilot] DATABASE_URL absent : migrations ignorées.");
    return;
  }

  const { migrate } = await import("drizzle-orm/postgres-js/migrator");
  const { db } = await import("@/db");

  try {
    await migrate(db, { migrationsFolder: "./drizzle" });
    console.log("[pilot] schéma à jour");
  } catch (error) {
    // Un échec de migration doit arrêter le démarrage : servir l'application
    // sur un schéma qui ne correspond pas au code produirait des erreurs
    // incompréhensibles, page par page, au lieu d'un seul message clair.
    console.error("[pilot] échec des migrations", error);
    throw error;
  }

  // Les secrets encore en clair dans `integrations` (clés d'avant le
  // chiffrement) sont chiffrés sur place, une ligne à la fois, vérifiés avant
  // d'écrire. Idempotent ; sans clé de chiffrement lisible, rien n'est
  // touché (voir convertirSecretsEnClair dans src/lib/secrets.ts). Un échec
  // n'empêche jamais le démarrage : les secrets clairs restent lisibles.
  const { convertirSecretsEnClair } = await import("@/lib/secrets");
  await convertirSecretsEnClair().catch((e) => console.warn("[pilot] secrets : conversion interrompue,", (e as Error).message));

  // Les e-mails gardés avant les règles de rapprochement actuelles
  // (notifications Swap'Îles rangées sur une fiche client…) sont retirés,
  // avec leurs « Traité » et les fiches vides créées pour eux. Idempotent.
  const { nettoyerEmailsHorsRegles } = await import("@/lib/gmail");
  await nettoyerEmailsHorsRegles().catch((e) => console.warn("[pilot] Gmail : nettoyage interrompu,", (e as Error).message));

  // La vidéo de bienvenue livrée avec cette version (une seule fois).
  const { installBundledPortalVideo } = await import("@/lib/portail-video-bundle");
  await installBundledPortalVideo().catch((e) => console.warn("[pilot] vidéo du portail", e));

  // Versions légères des vidéos importées avant leur mise en place (60 derniers
  // jours) : une à la fois, en arrière-plan. Celles déjà faites sont sautées.
  setTimeout(async () => {
    try {
      const { db, assets } = await import("@/db");
      const { and, gte, like } = await import("drizzle-orm");
      const { prevoirVersionLegere } = await import("@/lib/video-web");
      const depuis = new Date(Date.now() - 60 * 86_400_000);
      const videos = await db
        .select({ storagePath: assets.storagePath, createdAt: assets.createdAt })
        .from(assets)
        .where(and(like(assets.mimeType, "video/%"), gte(assets.createdAt, depuis)));
      videos
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .forEach((v) => prevoirVersionLegere(v.storagePath));
    } catch (e) {
      console.warn("[pilot] versions légères des vidéos", (e as Error).message);
    }
  }, 20_000);

  // Relevé Metricool : toutes les heures on regarde si le dernier date de
  // plus de 6 h. Sans clé enregistrée, rien ne part.
  const { syncIfStale, syncRecentPosts } = await import("@/lib/metricool");
  const tick = async () => {
    await syncIfStale(6).catch((e) => console.warn("[pilot] relevé Metricool", e));
    // Les publications des 3 derniers jours, y compris celles postées hors de
    // Pilot : elles entrent dans l'engagement du mois dans l'heure.
    await syncRecentPosts().catch((e) => console.warn("[pilot] relevé récent", e));
  };
  setTimeout(tick, 60_000);
  setInterval(tick, 3_600_000).unref?.();

  // Veille : toutes les heures, les 30 derniers jours des comptes suivis
  // (relus au plus toutes les 6 h) entrent dans la mémoire de Pilot, et
  // l'historique se récupère par tranches s'il n'est pas fait (ou s'il date
  // de plus d'une semaine). Bail en base par client, durée bornée.
  const { releveVeilleRegulier } = await import("@/lib/veille");
  const veilleTick = () => releveVeilleRegulier().catch((e) => console.warn("[pilot] veille", (e as Error).message));
  setTimeout(veilleTick, 180_000);
  setInterval(veilleTick, 3_600_000).unref?.();

  // Publications programmées : toutes les 10 minutes, on demande à Metricool
  // ce qui est parti (le contenu passe « publié » avec son lien) ou ce qui a
  // échoué (le responsable est prévenu).
  const { syncPublications } = await import("@/lib/metricool-schedule");
  const pubTick = () => syncPublications().catch((e) => console.warn("[pilot] suivi des publications", e));
  setTimeout(pubTick, 90_000);
  setInterval(pubTick, 10 * 60_000).unref?.();

  // Gmail (lecture seule) : toutes les 12 minutes, les nouveaux messages de la
  // boîte de réception et des envoyés. Sans mot de passe enregistré, rien ne
  // part. Un bail en base empêche deux relevés simultanés (redémarrage,
  // bouton « Synchroniser maintenant ») ; chaque relevé est borné à 4 minutes.
  const { releveRegulier } = await import("@/lib/gmail");
  const gmailTick = () => releveRegulier().catch((e) => console.warn("[pilot] relevé Gmail", (e as Error).message));
  setTimeout(gmailTick, 120_000);
  setInterval(gmailTick, 12 * 60_000).unref?.();

  // Trello, GoCardless et Google Agenda (étape 3, lecture seule) : toutes les
  // 15 minutes, l'un après l'autre. Un service non relié ne fait rien ; un
  // bail en base empêche deux relevés du même service en même temps, et
  // chacun est borné à 2 minutes.
  const { releveEtape3 } = await import("@/lib/etape3");
  const etape3Tick = () => releveEtape3().catch((e) => console.warn("[pilot] relevé étape 3", (e as Error).message));
  setTimeout(etape3Tick, 150_000);
  setInterval(etape3Tick, 15 * 60_000).unref?.();
}
