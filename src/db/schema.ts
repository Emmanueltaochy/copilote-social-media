import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  bigint,
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Le modèle de données de Taochy Pilot.
 *
 * Un principe traverse le schéma : l'agence vend un *engagement mensuel* et
 * doit prouver qu'elle le tient. Tout ce qui se compte — contenus, tournages,
 * campagnes, heures — porte donc un client et une date, pour qu'on puisse
 * toujours répondre à « où en est-on, à cette date, sur ce compte ».
 *
 * L'argent est stocké en centimes (entiers) : les flottants ne comptent pas
 * juste. Les durées sont en minutes, pour la même raison.
 */

/* ------------------------------------------------------------------ accès -- */

export const userRole = pgEnum("user_role", [
  "direction", // voit tout, y compris coûts et marges
  "equipe", // production : ni marges ni coûts internes
  "client", // uniquement son portail
  // Vidéaste (souvent indépendant) : seulement les tournages où il est dans
  // l'équipe (shoot_crew), jamais l'argent, les contacts ni les autres clients.
  "videaste",
]);

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    email: text("email").notNull(),
    passwordHash: text("password_hash"),
    name: text("name").notNull(),
    /** Initiales affichées dans les pastilles et les cartes. */
    initials: text("initials").notNull(),
    /**
     * Photo de profil, redimensionnée à l'enregistrement. Vide = les initiales
     * font l'affaire. Le chemin est relatif à MEDIA_ROOT, comme les médias :
     * une photo n'est pas plus publique qu'un visuel client.
     */
    avatarPath: text("avatar_path"),
    role: userRole("role").notNull().default("equipe"),
    /** Renseigné pour les comptes clients : le portail auquel ils accèdent. */
    clientId: uuid("client_id"),
    /** Jeton d'invitation à usage unique, tant que le mot de passe n'est pas défini. */
    inviteToken: text("invite_token"),
    inviteExpiresAt: timestamp("invite_expires_at", { withTimezone: true }),
    /**
     * Fin d'accès, pour les renforts ponctuels : un freelance engagé pour une
     * journée ne doit pas garder la clé six mois. Vide = accès permanent.
     * C'est une date, pas une case à décocher : personne ne pense à retirer
     * un accès dont on n'a plus besoin.
     */
    accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }),
    /**
     * Les pôles auxquels la personne appartient : « social », « web », ou les
     * deux. Vide = social, pour que les comptes créés avant l'arrivée du pôle
     * web gardent exactement l'outil qu'ils avaient.
     */
    departments: jsonb("departments").$type<string[]>().notNull().default([]),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("users_email_key").on(t.email)],
);

/**
 * Sessions côté serveur plutôt que jetons signés : une session révoquée l'est
 * immédiatement, ce qui compte quand un compte donne accès aux marges de
 * l'agence.
 */
export const sessions = pgTable(
  "sessions",
  {
    /** Empreinte du jeton, jamais le jeton lui-même. */
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/*
 * Format et réseau : déclarés avant les clients parce que la décomposition
 * de leur engagement s'en sert. Une ligne de contrat porte le format qu'elle
 * produit, ce qui permet de fabriquer le mois et non seulement de le compter.
 */
export const contentKind = pgEnum("content_kind", ["feed", "story", "reel", "carrousel", "autre"]);

export const network = pgEnum("network", ["instagram", "facebook", "linkedin", "tiktok", "google"]);

/* ---------------------------------------------------------------- clients -- */

export const clients = pgTable(
  "clients",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** Nom complet, affiché dans le sélecteur de client. */
    name: text("name").notNull(),
    /** Nom court pour les tableaux denses. Vaut `name` si non renseigné. */
    shortName: text("short_name").notNull(),
    sector: text("sector"),
    /** Texte libre : « Client depuis mars 2024 · cheffe de projet Léa ». */
    since: text("since"),
    projectManagerId: uuid("project_manager_id").references(() => users.id, {
      onDelete: "set null",
    }),

    /* Contrat social — ce que l'agence s'est engagée à livrer chaque mois. */
    monthlyFeeCents: integer("monthly_fee_cents").notNull().default(0),
    /** Nombre de contenus dus par mois. Zéro = pas d'engagement chiffré. */
    contentTarget: integer("content_target").notNull().default(0),
    shootsIncluded: integer("shoots_included").notNull().default(0),
    adsBudgetLabel: text("ads_budget_label"),
    /** Heures vendues dans le forfait, base du calcul de rentabilité. */
    hoursSold: integer("hours_sold").notNull().default(0),
    renewal: text("renewal"),

    /*
     * Contrat web. Le web ne se vend pas au mois mais au projet : le montant
     * vendu vit donc sur chaque projet, pas ici. Ne restent au niveau du
     * client que les deux engagements qui courent au-delà d'un projet — ce
     * qu'on facture tous les mois pour garder le site en vie, et le volume
     * d'heures vendu sur l'ensemble de la relation.
     */
    /**
     * Comment le web est facturé : « forfait » ou « heure ».
     *
     * Le forfait est le cas courant — un site se vend à un prix convenu
     * d'avance, et les heures passées ne servent qu'à savoir si on l'a bien
     * vendu. La régie existe quand même (TMA, retouches au fil de l'eau), et
     * elle change les chiffres à afficher : un taux horaire et une enveloppe
     * plutôt qu'un montant arrêté.
     */
    webBilling: text("web_billing").notNull().default("forfait"),
    /** Maintenance, hébergement, TMA : ce qui revient chaque mois. */
    webMaintenanceCents: integer("web_maintenance_cents").notNull().default(0),
    /** En régie : le tarif appliqué à chaque heure passée. */
    webHourlyRateCents: integer("web_hourly_rate_cents").notNull().default(0),
    /** En régie : l'enveloppe d'heures vendue. Zéro = sans plafond. */
    webHoursSold: integer("web_hours_sold").notNull().default(0),

    /**
     * Les pôles qui travaillent pour ce client : « social », « web », ou les
     * deux.
     *
     * Un client web n'a rien à faire dans les écrans du social — ni dans le
     * cockpit, ni dans le sélecteur, ni dans les listes déroulantes. Chacun ne
     * voit que son portefeuille, sans quoi les compteurs d'engagement mensuel
     * afficheraient « 0 / 0 » pour des comptes qui n'ont jamais rien commandé
     * au pôle social.
     */
    departments: jsonb("departments").$type<string[]>().notNull().default(["social"]),

    /**
     * La marque Metricool du client (son « blogId »). Vide = pas de
     * statistiques ni de programmation automatique pour ce compte.
     */
    metricoolBrandId: text("metricool_brand_id"),

    /**
     * « validation » : chaque publication passe par le portail du client avant
     * de partir. « confiance » : le client nous laisse publier sans validation.
     * L'assistant IA respecte ce réglage, il ne le contourne jamais.
     */
    publishMode: text("publish_mode").notNull().default("validation"),
    /**
     * Le rythme de publication convenu : [{ day: 1-7 (lundi = 1), time: "18:00",
     * networks: ["instagram"], kind: "reel", note }]. Sert à planifier le mois.
     */
    postingPlan: jsonb("posting_plan")
      .$type<{ day: number; time: string; networks: string[]; kind: string; note?: string }[]>()
      .notNull()
      .default([]),
    /** Le dossier Google Drive où les vidéastes déposent les rushs de ce client. */
    driveFolderId: text("drive_folder_id"),
    /** Le client correspondant chez Abby (facturation). */
    abbyCustomerId: text("abby_customer_id"),

    active: boolean("active").notNull().default(true),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("clients_name_key").on(t.name)],
);

/**
 * Décomposition de l'engagement : 6 posts feed, 4 stories, 3 reels…
 * L'écran d'avancement compare ligne à ligne, pas seulement le total.
 */
export const contractLines = pgTable(
  "contract_lines",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    monthlyTarget: integer("monthly_target").notNull().default(0),
    /*
     * Le format et le réseau de la ligne.
     *
     * Le libellé est écrit pour un humain — « Posts feed », « 3 reels
     * produits » — et deux agences ne l'écrivent pas pareil. Deviner le format
     * à partir de ce texte marcherait neuf fois sur dix, et la dixième
     * créerait un mois entier au mauvais format. Ces deux champs sont donc
     * renseignés une fois pour toutes, à la signature du contrat, et c'est eux
     * qui permettent de fabriquer le mois plutôt que de seulement le compter.
     */
    kind: contentKind("kind").notNull().default("feed"),
    network: network("network").notNull().default("instagram"),
    /** Réseaux visés par cette ligne. Vide = seulement `network`. */
    networks: jsonb("networks").$type<string[]>().notNull().default([]),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("contract_lines_client_idx").on(t.clientId)],
);

/** Univers de marque : ce qu'un nouveau venu doit lire avant d'écrire un mot. */
export const brands = pgTable("brands", {
  clientId: uuid("client_id")
    .primaryKey()
    .references(() => clients.id, { onDelete: "cascade" }),
  fonts: text("fonts"),
  voice: text("voice"),
  /** ["#0F3B57", "#2E9BC4", …] */
  palette: jsonb("palette").$type<string[]>().notNull().default([]),
  tags: jsonb("tags").$type<string[]>().notNull().default([]),
  /** [{ word, reason }] — la raison est la moitié utile. */
  bannedWords: jsonb("banned_words")
    .$type<{ word: string; reason: string }[]>()
    .notNull()
    .default([]),
});

export const contactAccess = pgEnum("contact_access", ["complet", "lecture", "aucun"]);

export const contacts = pgTable(
  "contacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    role: text("role"),
    /** E-mail ou téléphone, selon ce que le contact préfère. */
    reach: text("reach"),
    access: contactAccess("access").notNull().default("aucun"),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("contacts_client_idx").on(t.clientId)],
);

/* --------------------------------------------------------------- contenus -- */

export const contentStatus = pgEnum("content_status", [
  "idee",
  "brief",
  "tournage",
  "derush",
  "creation",
  "revision",
  "validation",
  "pret",
  "publie",
  "manque", // prévu, jamais publié
]);



export const contents = pgTable(
  "contents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    kind: contentKind("kind").notNull().default("feed"),
    /**
     * Le réseau principal, gardé pour les tris et les regroupements.
     *
     * Un même post part souvent sur Instagram *et* Facebook : c'est une seule
     * production, avec un seul visuel et une seule légende, pas deux contenus à
     * suivre en double. La liste complète vit donc dans `networks`, et cette
     * colonne en garde la tête pour qu'un tri par réseau reste possible.
     */
    network: network("network").notNull().default("instagram"),
    /** Tous les réseaux visés. Vide = seulement `network`. */
    networks: jsonb("networks").$type<string[]>().notNull().default([]),
    status: contentStatus("status").notNull().default("idee"),
    caption: text("caption"),
    /**
     * Ce qu'on attend du post, pour celui qui le fabrique. Séparé de la
     * légende : l'une part en ligne, l'autre reste interne. Les confondre
     * finit toujours par publier une consigne de tournage.
     */
    instructions: text("instructions"),
    hashtags: jsonb("hashtags").$type<string[]>().notNull().default([]),

    /** Date et heure de publication prévues. Alimente le calendrier. */
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    /** Renseigné au moment où quelqu'un confirme la publication. */
    publishedAt: timestamp("published_at", { withTimezone: true }),
    /** Lien du post en ligne : la preuve que la publication a eu lieu. */
    publishedUrl: text("published_url"),
    publishedById: uuid("published_by_id").references(() => users.id, { onDelete: "set null" }),
    /** La publication programmée chez Metricool, si elle a été envoyée d'ici. */
    metricoolPostId: text("metricool_post_id"),
    metricoolSentAt: timestamp("metricool_sent_at", { withTimezone: true }),
    /**
     * Ce que Metricool dit de la publication, relevé toutes les 10 minutes :
     * « programme » (en attente de l'heure), « publie », « partiel » (un réseau
     * en erreur) ou « erreur ». Le détail par réseau vit dans `metricoolNetworks`.
     */
    metricoolState: text("metricool_state"),
    metricoolNetworks: jsonb("metricool_networks")
      .$type<{ network: string; status: string; url?: string | null; detail?: string | null }[]>()
      .notNull()
      .default([]),
    metricoolCheckedAt: timestamp("metricool_checked_at", { withTimezone: true }),
    /**
     * Pourquoi la programmation automatique (après validation) n'a pas pu
     * partir : « la légende est vide », « date passée »… Vide quand tout va bien.
     */
    publishBlocker: text("publish_blocker"),

    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    shootId: uuid("shoot_id"),
    /** Échéance de l'étape en cours, pour repérer les retards du pipeline. */
    dueAt: timestamp("due_at", { withTimezone: true }),
    /** Passage en validation client : sert à compter les jours d'attente. */
    submittedAt: timestamp("submitted_at", { withTimezone: true }),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("contents_client_idx").on(t.clientId),
    index("contents_status_idx").on(t.status),
    index("contents_scheduled_idx").on(t.scheduledAt),
  ],
);

export const contentVersions = pgTable(
  "content_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    contentId: uuid("content_id")
      .notNull()
      .references(() => contents.id, { onDelete: "cascade" }),
    /** 1, 2, 3 — affiché « V1 », « V2 »… */
    number: integer("number").notNull(),
    note: text("note"),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    /** Renseignés quand le client tranche. */
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    rejectedAt: timestamp("rejected_at", { withTimezone: true }),
    rejectionReason: text("rejection_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("content_versions_unique").on(t.contentId, t.number)],
);

/**
 * Un commentaire peut être épinglé à un point du visuel : c'est ce qui évite
 * les « en haut à droite » ambigus dans les allers-retours de validation.
 */
export const comments = pgTable(
  "comments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    contentId: uuid("content_id")
      .notNull()
      .references(() => contents.id, { onDelete: "cascade" }),
    versionId: uuid("version_id").references(() => contentVersions.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    /** Position de la pastille en pourcentage du visuel. */
    pinX: integer("pin_x"),
    pinY: integer("pin_y"),
    pinNumber: integer("pin_number"),
    /** Vue du carrousel visée par le client (1 = première), s'il en a choisi une. */
    slide: integer("slide"),
    /**
     * Suivi d'un retour client : « ouvert », « en_cours » ou « traite ».
     * Sert à ne pas traiter deux fois la même remarque. Sans objet pour les
     * messages de l'agence.
     */
    status: text("status").notNull().default("ouvert"),
    handledNote: text("handled_note"),
    handledAt: timestamp("handled_at", { withTimezone: true }),
    handledById: uuid("handled_by_id").references(() => users.id, { onDelete: "set null" }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("comments_content_idx").on(t.contentId)],
);

/** Statistiques saisies à la main : v1 ne se connecte à aucune plateforme. */
export const contentStats = pgTable(
  "content_stats",
  {
    contentId: uuid("content_id")
      .primaryKey()
      .references(() => contents.id, { onDelete: "cascade" }),
    reach: integer("reach"),
    engagement: integer("engagement"),
    clicks: integer("clicks"),
    saves: integer("saves"),
    capturedAt: timestamp("captured_at", { withTimezone: true }),
    capturedById: uuid("captured_by_id").references(() => users.id, { onDelete: "set null" }),
  },
);

/* -------------------------------------------------------------- tournages -- */

export const shootStatus = pgEnum("shoot_status", [
  "preparation",
  "a_securiser",
  "confirme",
  "realise",
  "annule",
]);

export const shoots = pgTable(
  "shoots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    place: text("place"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    status: shootStatus("status").notNull().default("preparation"),
    note: text("note"),
    moodboard: jsonb("moodboard").$type<string[]>().notNull().default([]),
    /**
     * Publié au client : le tournage et ses vidéos visibles apparaissent dans
     * son portail. Vide = brouillon interne, que le client ne voit pas. Une
     * date plutôt qu'une case : on sait depuis quand il a pu se préparer.
     */
    publishedAt: timestamp("published_at", { withTimezone: true }),
    /** Qui accueille l'équipe sur place, et comment le joindre (« Kevin, 0692… »). */
    onSiteContact: text("on_site_contact"),
    /** Où sont les rushes : le lien du dossier (Drive, WeTransfer…), donné par le vidéaste ou l'équipe. */
    rushesUrl: text("rushes_url"),
    rushesAt: timestamp("rushes_at", { withTimezone: true }),
    rushesById: uuid("rushes_by_id").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("shoots_client_idx").on(t.clientId), index("shoots_starts_idx").on(t.startsAt)],
);

export const shootCrew = pgTable(
  "shoot_crew",
  {
    shootId: uuid("shoot_id")
      .notNull()
      .references(() => shoots.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    roleLabel: text("role_label"),
    /** « Confirmé », « En option », « À confirmer ». */
    state: text("state").notNull().default("À confirmer"),
  },
  (t) => [primaryKey({ columns: [t.shootId, t.userId] })],
);

export const shootGear = pgTable(
  "shoot_gear",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shootId: uuid("shoot_id")
      .notNull()
      .references(() => shoots.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    state: text("state").notNull().default("Non réservé"),
    /** Le matériel non réservé bloque le départ : d'où un booléen explicite. */
    reserved: boolean("reserved").notNull().default(false),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("shoot_gear_shoot_idx").on(t.shootId)],
);

/**
 * Droit à l'image. Séparé du reste parce que c'est ce qui fait retirer une
 * publication après coup, et que ça se vérifie avant le tournage, pas après.
 */
export const shootRights = pgTable(
  "shoot_rights",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shootId: uuid("shoot_id")
      .notNull()
      .references(() => shoots.id, { onDelete: "cascade" }),
    person: text("person").notNull(),
    signed: boolean("signed").notNull().default(false),
    state: text("state").notNull().default("Non envoyée"),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("shoot_rights_shoot_idx").on(t.shootId)],
);

export const shots = pgTable(
  "shots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shootId: uuid("shoot_id")
      .notNull()
      .references(() => shoots.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    kind: text("kind"),
    /** Coché depuis le mobile pendant le tournage. */
    done: boolean("done").notNull().default(false),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("shots_shoot_idx").on(t.shootId)],
);

export const shootDeliverables = pgTable(
  "shoot_deliverables",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shootId: uuid("shoot_id")
      .notNull()
      .references(() => shoots.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    dueOn: date("due_on"),
    delivered: boolean("delivered").notNull().default(false),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("shoot_deliverables_shoot_idx").on(t.shootId)],
);

/**
 * Une vidéo prévue pour un tournage : ce qu'on va filmer, pour quel message,
 * d'après quelle référence, et ce que le client doit préparer.
 *
 * Séparée de la shotlist (`shots`) : un plan est une ligne cochée sur le
 * terrain par l'équipe ; une vidéo prévue est ce que le client lit pour se
 * préparer, avec son script et sa liste de choses à apporter. Les mêler
 * finirait par montrer au client « plan large, 24 mm, contre-jour ».
 *
 * Elle devient ensuite un contenu (`contentId`) : on la retrouve alors dans la
 * production et le calendrier.
 */
export const shootVideos = pgTable(
  "shoot_videos",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shootId: uuid("shoot_id")
      .notNull()
      .references(() => shoots.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    title: text("title").notNull(),
    /** Ce qu'on va filmer, le message. Lu par le client. */
    description: text("description"),
    /**
     * Les vidéos de référence (une tendance à reproduire…). La plateforme et
     * la vignette sont relevées à l'enregistrement, sans clé : une vignette
     * absente laisse place à une carte avec la plateforme et le lien.
     */
    references: jsonb("references")
      .$type<{ url: string; plateforme: string; vignette?: string | null; auteur?: string | null }[]>()
      .notNull()
      .default([]),
    /** Le script ou le texte à dire. Facultatif. */
    script: text("script"),
    /** Qui le dit : « client », « equipe » ou « voix_off ». */
    speaker: text("speaker"),
    /** Ce que le client doit préparer : tenue, produits, lieu, personnes… */
    prep: jsonb("prep").$type<{ id: string; label: string }[]>().notNull().default([]),
    /** Les éléments de `prep` que le client a cochés de son côté. */
    prepDone: jsonb("prep_done").$type<string[]>().notNull().default([]),
    /** Durée visée, en secondes. */
    durationSec: integer("duration_sec"),
    /** Format visé : reel, story, feed, carrousel, autre (comme un contenu). */
    format: text("format"),
    /** « a_preparer », « pret », « tourne » : l'état côté agence. */
    status: text("status").notNull().default("a_preparer"),
    /** Faux : la vidéo reste interne, même quand le tournage est publié. */
    visibleToClient: boolean("visible_to_client").notNull().default(true),
    /** Le contenu qu'elle devient, pour la retrouver en production. */
    contentId: uuid("content_id").references(() => contents.id, { onDelete: "set null" }),
    /** « Je suis prêt », coché par le client dans son portail. */
    clientReadyAt: timestamp("client_ready_at", { withTimezone: true }),
    clientReadyById: uuid("client_ready_by_id").references(() => users.id, { onDelete: "set null" }),
    /** Marquée « tournée » : quand, et par qui (souvent le vidéaste, sur place). */
    shotAt: timestamp("shot_at", { withTimezone: true }),
    shotById: uuid("shot_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("shoot_videos_shoot_idx").on(t.shootId, t.position)],
);

/**
 * Les échanges sur une vidéo prévue : une question du client (« je préfère
 * dire ça autrement »), la réponse de l'équipe. Le client ne modifie jamais
 * la description ni le script : il écrit ici.
 */
export const shootVideoComments = pgTable(
  "shoot_video_comments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    videoId: uuid("video_id")
      .notNull()
      .references(() => shootVideos.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("shoot_video_comments_video_idx").on(t.videoId)],
);

/**
 * Les notes de tournage d'une vidéo (« prise 3 la meilleure », « manque un
 * plan produit ») : internes à l'équipe, jamais montrées au client.
 */
export const shootVideoNotes = pgTable(
  "shoot_video_notes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    videoId: uuid("video_id")
      .notNull()
      .references(() => shootVideos.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("shoot_video_notes_video_idx").on(t.videoId)],
);

/* ----------------------------------------------------------------- assets -- */

export const assetRights = pgEnum("asset_rights", ["illimites", "a_renouveler", "expires"]);

/**
 * Les dossiers de la bibliothèque.
 *
 * Une bibliothèque à plat ne tient pas : les carrousels finis s'y mélangent
 * aux photos brutes du même shooting, et il faut ouvrir chaque vignette pour
 * savoir laquelle est laquelle. Les dossiers sont propres à un client — on ne
 * range pas les médias de deux marques ensemble — et s'imbriquent, parce qu'un
 * « Shooting mars » contient un « Brut » et un « Retouché ».
 *
 * Supprimer un dossier ne supprime jamais un média : son contenu remonte d'un
 * cran. Une suppression en cascade ferait disparaître le travail de plusieurs
 * jours sur un clic.
 */
export const assetFolders = pgTable(
  "asset_folders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    parentId: uuid("parent_id").references((): AnyPgColumn => assetFolders.id, {
      onDelete: "cascade",
    }),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("asset_folders_client_idx").on(t.clientId),
    index("asset_folders_parent_idx").on(t.parentId),
  ],
);

export const assets = pgTable(
  "assets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    shootId: uuid("shoot_id").references(() => shoots.id, { onDelete: "set null" }),
    /** Le dossier où le média est rangé. Nul = à la racine du client. */
    folderId: uuid("folder_id").references(() => assetFolders.id, { onDelete: "set null" }),
    filename: text("filename").notNull(),
    /** Chemin sur le volume du VPS, jamais une URL publique. */
    /** Le fichier Google Drive d'origine, quand le média a été importé de là : évite les doublons. */
    driveFileId: text("drive_file_id"),
    /** Vidéo venue du stock de taochyagency.com (identifiant là-bas) : évite de l'importer deux fois et y renvoie son état. */
    stockVideoId: text("stock_video_id"),
    storagePath: text("storage_path").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes"),
    width: integer("width"),
    height: integer("height"),
    rights: assetRights("rights").notNull().default("illimites"),
    /** Date au-delà de laquelle le média ne doit plus être publié. */
    rightsUntil: date("rights_until"),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("assets_client_idx").on(t.clientId), index("assets_rights_idx").on(t.rights)],
);

/** Un même média peut servir plusieurs fois : c'est justement ce qu'on veut voir. */
export const assetUsages = pgTable(
  "asset_usages",
  {
    assetId: uuid("asset_id")
      .notNull()
      .references(() => assets.id, { onDelete: "cascade" }),
    contentId: uuid("content_id")
      .notNull()
      .references(() => contents.id, { onDelete: "cascade" }),
    /**
     * Rang de la vue dans un carrousel. L'ordre est porteur de sens — la
     * première image arrête le défilement, la dernière appelle à l'action —
     * et se classer par date d'ajout donnerait l'ordre de l'import, pas
     * celui du post.
     */
    position: integer("position").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.assetId, t.contentId] })],
);

/* -------------------------------------------------------------- campagnes -- */

export const campaignStatus = pgEnum("campaign_status", ["brouillon", "active", "pause", "arretee"]);

export const campaigns = pgTable(
  "campaigns",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    platform: text("platform").notNull().default("Meta"),
    status: campaignStatus("status").notNull().default("brouillon"),
    startsOn: date("starts_on"),
    endsOn: date("ends_on"),
    budgetCents: integer("budget_cents").notNull().default(0),
    /** Objectif de coût par lead, pour situer le CPL constaté. */
    targetCplCents: integer("target_cpl_cents"),
    /** Campagne Metricool (Meta) reconnue comme la même : confirmée à la main, rien n'est écrasé. */
    metricoolCampaignId: text("metricool_campaign_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("campaigns_client_idx").on(t.clientId)],
);

export const adSets = pgTable(
  "ad_sets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    state: text("state").notNull().default("Active"),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("ad_sets_campaign_idx").on(t.campaignId)],
);

/**
 * Chiffres saisis chaque semaine. Une ligne par ensemble et par semaine :
 * on garde l'historique au lieu d'écraser, pour pouvoir comparer les périodes.
 */
export const adMetrics = pgTable(
  "ad_metrics",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    adSetId: uuid("ad_set_id")
      .notNull()
      .references(() => adSets.id, { onDelete: "cascade" }),
    weekStart: date("week_start").notNull(),
    spendCents: integer("spend_cents").notNull().default(0),
    impressions: integer("impressions").notNull().default(0),
    clicks: integer("clicks").notNull().default(0),
    leads: integer("leads").notNull().default(0),
    conversions: integer("conversions").notNull().default(0),
    revenueCents: integer("revenue_cents").notNull().default(0),
    capturedById: uuid("captured_by_id").references(() => users.id, { onDelete: "set null" }),
    capturedAt: timestamp("captured_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("ad_metrics_unique").on(t.adSetId, t.weekStart)],
);

export const creatives = pgTable(
  "creatives",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    assetId: uuid("asset_id").references(() => assets.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    kind: text("kind"),
    note: text("note"),
    spendCents: integer("spend_cents").notNull().default(0),
    leads: integer("leads").notNull().default(0),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("creatives_campaign_idx").on(t.campaignId)],
);

/* ------------------------------------------------------------ rentabilité -- */

/**
 * Heures passées, saisies par semaine. C'est la seule source du coût interne :
 * sans elles, la marge affichée serait une fiction.
 */
export const timeEntries = pgTable(
  "time_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    weekStart: date("week_start").notNull(),
    minutes: integer("minutes").notNull().default(0),
    /** « Création graphique », « Media buying »… */
    activity: text("activity"),
    /**
     * Le pôle sous lequel l'heure a été saisie.
     *
     * Sans lui, dix heures d'intégration passées sur un client qui achète les
     * deux prestations viendraient manger la marge de son forfait social. Le
     * pôle actif au moment de la saisie tranche, et « social » reste la valeur
     * par défaut : c'est ce qu'étaient toutes les heures déjà enregistrées.
     */
    pole: text("pole").notNull().default("social"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("time_entries_client_idx").on(t.clientId),
    index("time_entries_week_idx").on(t.weekStart),
  ],
);

/** Coût horaire par personne, historisé : un tarif change, l'historique reste juste. */
export const hourlyRates = pgTable(
  "hourly_rates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    costPerHourCents: integer("cost_per_hour_cents").notNull(),
    effectiveFrom: date("effective_from").notNull(),
  },
  (t) => [index("hourly_rates_user_idx").on(t.userId)],
);

/* ---------------------------------------------------------------- journal -- */

export const activity = pgTable(
  "activity",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "cascade" }),
    contentId: uuid("content_id").references(() => contents.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    /** Vide quand l'action vient du système (relance automatique, etc.). */
    actorLabel: text("actor_label"),
    text: text("text").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("activity_client_idx").on(t.clientId, t.createdAt)],
);

export type User = typeof users.$inferSelect;
export type Client = typeof clients.$inferSelect;
export type Content = typeof contents.$inferSelect;
export type Shoot = typeof shoots.$inferSelect;
export type Asset = typeof assets.$inferSelect;
export type Campaign = typeof campaigns.$inferSelect;

/* --------------------------------------------------- pièces jointes client -- */

/**
 * Documents rattachés à un client : contrat, charte de marque, brief annuel,
 * devis. Séparés des médias — un contrat n'est pas un visuel, il ne se
 * recompresse pas, ne s'affiche pas en grille et n'a rien à faire dans la
 * bibliothèque où l'on cherche une photo à publier.
 */
export const clientFiles = pgTable(
  "client_files",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    filename: text("filename").notNull(),
    storagePath: text("storage_path").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull().default(0),
    label: text("label"),
    /**
     * Qui voit ce document : « interne » (l'agence seule) ou « client »
     * (partagé, visible dans le portail).
     *
     * Le dossier d'un client contient les deux natures : le contrat signé et
     * la grille tarifaire n'ont rien à faire sous ses yeux, le devis validé et
     * la maquette livrée sont faits pour lui. Sans cette distinction, tout ce
     * que l'équipe déposait sur la fiche apparaissait dans le portail.
     *
     * Interne par défaut : un document qu'on n'a pas explicitement partagé ne
     * doit pas l'être par accident.
     */
    visibility: text("visibility").notNull().default("interne"),
    uploadedById: uuid("uploaded_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("client_files_client_idx").on(t.clientId)],
);

/* --------------------------------------------------------- notifications -- */

export const notificationKind = pgEnum("notification_kind", [
  "assignation",
  "validation_attendue",
  "valide",
  "modification_demandee",
  "publie",
  "tournage",
  "message",
  "devis",
  "publication_bloquee",
]);

/**
 * Une notification par destinataire.
 *
 * Dupliquer la ligne pour chaque personne concernée plutôt que de tenir une
 * liste de lecteurs : c'est ce qui permet de savoir qui a lu quoi, et
 * l'agence compte quelques personnes, pas des milliers.
 *
 * Le courriel est envoyé dans la foulée, et son sort est inscrit ici :
 * `emailedAt` s'il est parti, `emailError` sinon. Un envoi perdu en silence
 * est pire que pas d'envoi du tout — on croit avoir prévenu.
 */
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: notificationKind("kind").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    /** Où aller pour agir. Une notification sans destination est un constat. */
    href: text("href"),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "cascade" }),
    contentId: uuid("content_id").references(() => contents.id, { onDelete: "cascade" }),
    readAt: timestamp("read_at", { withTimezone: true }),
    emailedAt: timestamp("emailed_at", { withTimezone: true }),
    emailError: text("email_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("notifications_user_idx").on(t.userId, t.readAt)],
);

/* ----------------------------------------------------- liens externes -- */

/**
 * Un visuel qui vit ailleurs : Drive, WeTransfer, Frame.io.
 *
 * Tout ne passe pas par la bibliothèque. Un montage de 3 Go rendu par un
 * prestataire n'a rien à faire sur ce serveur — il est déjà stocké quelque
 * part, et le recopier ne ferait que remplir le disque d'une seconde copie
 * qu'il faudrait ensuite garder à jour. Le lien suffit à savoir où regarder.
 */
export const contentLinks = pgTable(
  "content_links",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    contentId: uuid("content_id")
      .notNull()
      .references(() => contents.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    label: text("label"),
    addedById: uuid("added_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("content_links_content_idx").on(t.contentId)],
);

/* ------------------------------------------------- matériel personnel -- */

/**
 * Le matériel habituel de quelqu'un.
 *
 * Chacun part avec à peu près le même sac d'un tournage à l'autre, et le
 * ressaisir ligne par ligne à chaque fiche est le genre de corvée qu'on finit
 * par sauter — laissant la liste vide, donc inutile. La liste est personnelle
 * et non partagée : le sac d'un cadreur n'est pas celui d'un photographe, et
 * une liste commune obligerait chacun à trier ce qui ne le concerne pas.
 */
export const gearPresets = pgTable(
  "gear_presets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("gear_presets_user_idx").on(t.userId)],
);

/* ------------------------------------------------------------ messagerie -- */

/**
 * Une conversation : le fil de l'équipe, ou un tête-à-tête.
 *
 * Deux formes seulement, et c'est volontaire. Des salons thématiques créés
 * librement finissent en archives mortes qu'on ne relit pas et où l'on cherche
 * ensuite dans lequel telle décision a été prise. Ici on parle à tout le monde,
 * ou à une personne — et dans les deux cas on sait où retrouver l'échange.
 */
export const conversationKind = pgEnum("conversation_kind", ["equipe", "direct"]);

export const conversations = pgTable("conversations", {
  id: uuid("id").defaultRandom().primaryKey(),
  kind: conversationKind("kind").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Qui participe, et jusqu'où il a lu.
 *
 * La date de dernière lecture est portée par la personne, pas par le message :
 * c'est ce qui permet à chacun d'avoir son propre compteur de non-lus sans
 * marquer chaque message un par un.
 */
export const conversationMembers = pgTable(
  "conversation_members",
  {
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    lastReadAt: timestamp("last_read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.conversationId, t.userId] }),
    index("conversation_members_user_idx").on(t.userId),
  ],
);

/**
 * Un message.
 *
 * L'auteur peut disparaître — un freelance dont le compte est supprimé — sans
 * emporter la conversation : ce qui a été dit reste, même sans nom en face.
 */
export const messages = pgTable(
  "messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("messages_conversation_idx").on(t.conversationId, t.createdAt)],
);

/* ============================================================== pôle web == */

/**
 * Le pôle auquel une personne appartient.
 *
 * L'agence fait deux métiers qui n'ont ni le même rythme ni les mêmes écrans :
 * le social se pilote au mois et se compte en contenus ; le web se pilote au
 * projet et se compte en jalons. Mélanger les deux dans une seule navigation
 * obligerait chacun à traverser le travail de l'autre pour trouver le sien.
 *
 * Ce n'est pas un niveau de droits — celui-là reste `users.role`. C'est le
 * métier qu'on exerce, et on peut en exercer deux.
 */
export const DEPARTMENTS = ["social", "web"] as const;
export type Department = (typeof DEPARTMENTS)[number];

/**
 * Ce que l'agence vend côté web.
 *
 * Le type n'est pas décoratif : il décide du brief proposé et des jalons
 * attendus. Une boutique demande des fiches produits et un moyen de paiement,
 * une landing page n'en demande aucun.
 */
export const webProjectType = pgEnum("web_project_type", [
  "vitrine",
  "ecommerce",
  "landing",
  "location",
  "refonte",
  "autre",
]);

/**
 * Les étapes d'un projet web, dans l'ordre où elles arrivent.
 *
 * Elles suivent la réalité d'une agence : on ne maquette pas sans brief, on
 * n'intègre pas sans maquette validée, et on ne met pas en ligne sans recette.
 * « Contenus » existe à part parce que c'est l'étape où l'on attend le client —
 * la confondre avec l'intégration fait croire que le retard vient de nous.
 */
export const webPhase = pgEnum("web_phase", [
  "cadrage",
  "brief",
  "maquette",
  "integration",
  "contenus",
  "recette",
  "en_ligne",
  "maintenance",
]);

export const webProjects = pgTable(
  "web_projects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Le devis signé chez Abby dont le projet est né : évite de créer deux fois le même projet. */
    abbyEstimateId: text("abby_estimate_id"),
    type: webProjectType("type").notNull().default("vitrine"),
    phase: webPhase("phase").notNull().default("cadrage"),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    /** Montant vendu, en centimes. Zéro = pas encore chiffré. */
    priceCents: integer("price_cents").notNull().default(0),
    /** Mise en ligne visée. C'est la date que le client retient. */
    dueAt: timestamp("due_at", { withTimezone: true }),
    launchedAt: timestamp("launched_at", { withTimezone: true }),
    domain: text("domain"),
    hosting: text("hosting"),
    stack: text("stack"),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("web_projects_client_idx").on(t.clientId), index("web_projects_phase_idx").on(t.phase)],
);

/**
 * Les jalons d'un projet.
 *
 * Un projet web se tient par ses jalons, pas par un pourcentage : « maquette
 * accueil validée » se vérifie, « 60 % » ne se vérifie pas. Ceux marqués
 * `clientVisible` apparaissent dans le portail — le client voit où l'on en est
 * sans avoir à le demander.
 */
export const webMilestones = pgTable(
  "web_milestones",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => webProjects.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    dueAt: timestamp("due_at", { withTimezone: true }),
    done: boolean("done").notNull().default(false),
    doneAt: timestamp("done_at", { withTimezone: true }),
    /** Le jalon attend une réponse du client, pas de l'agence. */
    waitingClient: boolean("waiting_client").notNull().default(false),
    clientVisible: boolean("client_visible").notNull().default(true),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("web_milestones_project_idx").on(t.projectId)],
);

/* ------------------------------------------------------------------ brief -- */

export const briefStatus = pgEnum("brief_status", ["brouillon", "envoye", "en_cours", "complete"]);

export const briefFieldKind = pgEnum("brief_field_kind", [
  "texte",
  "long",
  "choix",
  "oui_non",
  "url",
  "nombre",
]);

/**
 * Un brief : les questions qu'on pose avant de commencer.
 *
 * Il vit à part du projet parce qu'il a sa propre vie : on l'écrit, on
 * l'envoie, le client le remplit à son rythme, et l'agence complète ce qu'il a
 * laissé de côté. Les deux écrivent au même endroit — un brief recopié d'un
 * e-mail dans un document devient faux dès la première précision.
 */
export const briefs = pgTable(
  "briefs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => webProjects.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    intro: text("intro"),
    /**
     * L'avancement se déduit des réponses, mais « complet » se déclare.
     *
     * Le brief s'enregistre au fil de l'eau — l'agence lit les réponses sans
     * attendre — et le client dit lui-même quand il a terminé. Sans ce geste,
     * personne ne sait si un champ vide est une question oubliée ou une
     * question à laquelle il n'y a rien à répondre.
     */
    status: briefStatus("status").notNull().default("brouillon"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("briefs_client_idx").on(t.clientId)],
);

export const briefFields = pgTable(
  "brief_fields",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    briefId: uuid("brief_id")
      .notNull()
      .references(() => briefs.id, { onDelete: "cascade" }),
    section: text("section").notNull(),
    label: text("label").notNull(),
    /** Une phrase d'aide : c'est elle qui fait la différence entre une réponse utile et « oui ». */
    help: text("help"),
    kind: briefFieldKind("kind").notNull().default("texte"),
    /** Pour les questions à choix : les options, dans l'ordre. */
    options: jsonb("options").$type<string[]>().notNull().default([]),
    required: boolean("required").notNull().default(false),
    position: integer("position").notNull().default(0),
    /** La réponse. Vide tant que personne n'a répondu. */
    answer: text("answer"),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
    /** Qui a répondu : un compte interne, ou le client (vide). */
    answeredById: uuid("answered_by_id").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [index("brief_fields_brief_idx").on(t.briefId)],
);

/* -------------------------------------------------- réglages de l'agence -- */

/**
 * Les réglages de l'agence, en une seule ligne.
 *
 * Une table à une ligne plutôt qu'un fichier de configuration : le portail
 * client porte les couleurs de l'agence, et ces couleurs doivent pouvoir
 * changer sans redéployer. La clé fixe garantit qu'il n'y en aura jamais deux.
 */
export const settings = pgTable("settings", {
  id: text("id").primaryKey().default("agence"),
  agencyName: text("agency_name").notNull().default("Taochy Consulting"),
  /** Couleur d'accent du portail client, en hexadécimal. */
  primaryColor: text("primary_color").notNull().default("#B08D3F"),
  /** Fond des bandeaux du portail. */
  darkColor: text("dark_color").notNull().default("#121212"),
  /**
   * Les logos, un par pôle.
   *
   * La maison porte deux marques : l'une signe le travail réseaux sociaux,
   * l'autre le web. Un client n'a pas à voir celle qui ne le concerne pas, et
   * les écrans d'entrée — où l'on ignore encore qui se connecte — les montrent
   * toutes les deux.
   */
  logoPath: text("logo_path"),
  logoWebPath: text("logo_web_path"),
  /**
   * Le visuel des pages de connexion : colonne de droite sur un écran, fond
   * derrière le formulaire sur un téléphone. Vide = un dégradé construit à
   * partir des deux couleurs ci-dessus, qui reste aux couleurs de l'agence
   * sans rien demander à personne.
   */
  coverPath: text("cover_path"),
  portalWelcome: text("portal_welcome"),
  /**
   * La vidéo d'accueil du portail client, montrée en haut de l'accueil dès
   * l'arrivée. Stockée telle quelle (MP4 conseillé) : le serveur n'a pas de
   * quoi la réencoder, et une vidéo déjà montée n'a pas à l'être.
   */
  portalVideoPath: text("portal_video_path"),
  /**
   * L'objectif de revenu mensuel et ses paliers (page « Revenu mensuel ») :
   * { objectifCents, paliers: [{ montantCents, libelle }], tauxTva, base }.
   * Vide = les valeurs par défaut (src/lib/revenu-regles.ts).
   */
  revenueGoal: jsonb("revenue_goal").$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/* ------------------------------------------------------------- factures -- */

/**
 * Les factures déposées par l'agence pour ses clients.
 *
 * Un client réclame ses factures à son comptable près, souvent en janvier et
 * pour l'année entière. Les lui laisser dans son portail lui évite de nous
 * écrire, et nous évite de rechercher dans une boîte mail ce qui a été envoyé
 * dix mois plus tôt.
 *
 * Une table à part des pièces jointes, parce qu'une facture porte ce qu'un
 * document ordinaire n'a pas : un numéro, un montant, une date d'émission et
 * un état de règlement. C'est ce qui permet de la retrouver, de la totaliser
 * par année, et de dire d'un coup d'œil ce qui reste à payer.
 */
export const invoices = pgTable(
  "invoices",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    /** Le numéro de la facture, tel qu'il figure sur le document. */
    number: text("number").notNull(),
    /** « Prestation août 2026 », « Création du site ». */
    label: text("label"),
    /** Montant TTC en centimes : c'est ce que le client paie. */
    amountCents: integer("amount_cents").notNull().default(0),
    issuedOn: date("issued_on").notNull(),
    dueOn: date("due_on"),
    /** Le règlement est une date, pas une case : « quand » compte en compta. */
    paidOn: date("paid_on"),
    filename: text("filename").notNull(),
    storagePath: text("storage_path").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull().default(0),
    uploadedById: uuid("uploaded_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("invoices_client_idx").on(t.clientId), index("invoices_issued_idx").on(t.issuedOn)],
);

/* --------------------------------------------------------------- devis -- */

export const quoteStatus = pgEnum("quote_status", [
  "nouvelle",
  "en_cours",
  "envoye",
  "clos",
]);

/**
 * Une demande de devis, faite par un client depuis son portail.
 *
 * Un client qui a une idée l'a le soir, pas au moment où on l'appelle. Le
 * portail est ouvert en permanence : autant qu'il puisse y déposer sa demande
 * quand elle lui vient, avec ce qu'il en sait déjà.
 *
 * Le budget est un texte libre et non un montant. Un client dit « autour de
 * trois mille » ou « je ne sais pas encore » ; un champ chiffré obligatoire le
 * ferait renoncer, et une demande abandonnée coûte plus cher qu'une fourchette
 * imprécise.
 */
export const quoteRequests = pgTable(
  "quote_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    /** Le contact qui a fait la demande. */
    requestedById: uuid("requested_by_id").references(() => users.id, { onDelete: "set null" }),
    subject: text("subject").notNull(),
    /** « site », « social », « shooting », « ads » ou « autre ». */
    kind: text("kind").notNull().default("autre"),
    details: text("details"),
    budget: text("budget"),
    /** Pour quand le client l'espère. */
    deadline: date("deadline"),
    status: quoteStatus("status").notNull().default("nouvelle"),
    /** Note interne : jamais montrée au client. */
    agencyNote: text("agency_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("quote_requests_client_idx").on(t.clientId), index("quote_requests_status_idx").on(t.status)],
);

/* ------------------------------------------------------------ bannières -- */

/**
 * Les bannières du portail client.
 *
 * L'agence vend aussi à ses propres clients : un client réseaux sociaux qui
 * n'a pas de site est le meilleur prospect pour en commander un. Le portail
 * est l'endroit où il vient de lui-même, plusieurs fois par mois.
 *
 * Deux garde-fous plutôt qu'un : une bannière porte une audience — on ne
 * propose pas la création d'un site à qui vient d'en acheter un — et une date
 * de fin, parce qu'une promotion « ce mois-ci » encore affichée en décembre
 * décrédibilise tout le reste. Personne ne pense à retirer une bannière.
 */
export const promos = pgTable(
  "promos",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    title: text("title").notNull(),
    body: text("body"),
    /** Bouton facultatif : les deux vont ensemble ou aucun des deux. */
    ctaLabel: text("cta_label"),
    ctaUrl: text("cta_url"),
    /** Visuel facultatif, gardé dans ses proportions d'origine. */
    imagePath: text("image_path"),
    /** « tous », « social » ou « web ». */
    audience: text("audience").notNull().default("tous"),
    active: boolean("active").notNull().default(true),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("promos_active_idx").on(t.active)],
);

/* ------------------------------------------------------------ livrables -- */

export const deliverableStatus = pgEnum("deliverable_status", [
  "en_attente",
  "valide",
  "modifications",
]);

/**
 * Ce qu'on soumet au client : une maquette, une page de démo, un document.
 *
 * Un livrable vit sous deux formes et pas une : un lien — maquette Figma, site
 * de préproduction — ou un fichier déposé, PDF ou image. Obliger l'un ou
 * l'autre ferait bricoler l'équipe, qui collerait l'adresse d'un PDF dans un
 * champ prévu pour une capture d'écran.
 *
 * La réponse du client vit ici aussi : sans le motif d'un refus, la reprise
 * repart à l'aveugle et le même aller-retour se reproduit.
 */
export const webDeliverables = pgTable(
  "web_deliverables",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => webProjects.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    /** Une phrase de contexte : ce qu'on demande de regarder. */
    note: text("note"),
    /** Lien externe — Figma, préproduction, Drive. */
    url: text("url"),
    /** Fichier déposé dans le dossier du client. */
    fileId: uuid("file_id").references(() => clientFiles.id, { onDelete: "set null" }),
    status: deliverableStatus("status").notNull().default("en_attente"),
    /** Ce que le client a répondu quand il demande une reprise. */
    clientNote: text("client_note"),
    respondedAt: timestamp("responded_at", { withTimezone: true }),
    position: integer("position").notNull().default(0),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("web_deliverables_project_idx").on(t.projectId)],
);

/* --------------------------------------------------------- clés d'API -- */

/**
 * Les clés qui ouvrent l'API des agents.
 *
 * Une table à part des sessions, et non une colonne de plus sur celles-ci.
 * `currentUser()` interroge `sessions` sans autre filtre que l'expiration :
 * une clé rangée là deviendrait une session de navigateur valide dès qu'on
 * présenterait son jeton dans le cookie. Les deux chemins d'accès
 * partageraient une même table de vérité, et un oubli de filtre dans l'un
 * ouvrirait l'autre.
 *
 * Les cycles de vie n'ont d'ailleurs rien en commun : une session dure trente
 * jours, naît à chaque connexion et s'efface à la déconnexion ; une clé est
 * peu nombreuse, nommée, longue à vivre, et doit laisser une trace après sa
 * mort.
 */
export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** « Agent chef de projet — social ». Sert à savoir laquelle révoquer. */
    name: text("name").notNull(),
    /**
     * Empreinte SHA-256 du jeton, jamais le jeton.
     *
     * SHA-256 et non scrypt, contrairement aux mots de passe : le jeton fait
     * 256 bits d'aléa, aucun dictionnaire ne l'atteint. scrypt ajouterait une
     * centaine de millisecondes à chaque appel pour rien.
     */
    tokenHash: text("token_hash").notNull(),
    /**
     * Les premiers caractères du jeton, en clair.
     *
     * Sans eux, l'écran de gestion afficherait une liste de clés
     * indistinguables et un journal ne dirait pas laquelle a appelé.
     */
    prefix: text("prefix").notNull(),
    /** ["pipeline:read", "pipeline:write"] — même forme que users.departments. */
    scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
    /** Le périmètre métier, lu comme requireDepartment() le lit pour un humain. */
    departments: jsonb("departments").$type<string[]>().notNull().default([]),
    /**
     * Nul = toute la clientèle du pôle. Renseigné = un seul client.
     *
     * La colonne est branchée dans le `where` de chaque requête dès
     * maintenant, y compris quand elle est nulle. Une colonne prévue mais
     * jamais lue est une colonne qu'on oublie de brancher le jour où elle
     * sert.
     */
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "cascade" }),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    /**
     * Dernier usage constaté, réécrit avec parcimonie : sans cela, chaque
     * lecture coûterait une écriture sur une réserve de dix connexions.
     */
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    /**
     * Révoquer sans effacer : qui l'a créée, quand elle a servi et quand elle
     * est morte restent lisibles. Une ligne supprimée emporte son enquête.
     */
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("api_keys_token_key").on(t.tokenHash)],
);

export type ApiKey = typeof apiKeys.$inferSelect;

/**
 * Demandes de réinitialisation de mot de passe.
 *
 * Une table à part plutôt que de recycler le jeton d'invitation : l'invitation
 * sert à qui n'a pas encore de mot de passe, et sa page renvoie vers la
 * connexion dès qu'il en existe un. Mélanger les deux ferait d'une invitation
 * encore ouverte un moyen de remplacer le mot de passe d'un compte actif.
 *
 * Seule l'empreinte du jeton est stockée, comme pour les sessions : une fuite
 * de la base ne donne aucun lien utilisable.
 */
export const passwordResets = pgTable(
  "password_resets",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    /** Renseigné à l'usage : un lien ne sert qu'une fois. */
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("password_resets_user_idx").on(t.userId)],
);

/* ------------------------------------------------------------ Metricool -- */

/**
 * Les raccordements à des services extérieurs, une ligne par service.
 *
 * La clé d'API vit ici, côté serveur : elle n'est jamais renvoyée au
 * navigateur — l'écran de réglages n'affiche que « clé enregistrée ».
 */
export const integrations = pgTable("integrations", {
  id: text("id").primaryKey(),
  token: text("token"),
  /** L'identifiant du compte chez le service (le « userId » de Metricool). */
  accountId: text("account_id"),
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
  /** Le dernier échec, en clair, pour qu'on sache quoi réparer. Vide = tout va bien. */
  lastError: text("last_error"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Abonnés par client, par réseau et par jour, tels que Metricool les relève.
 * Les nouveaux abonnés d'un jour se déduisent de la différence avec la veille.
 */
export const audienceDaily = pgTable(
  "audience_daily",
  {
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    /** instagram, facebook, tiktok, linkedin, youtube. */
    network: text("network").notNull(),
    day: date("day").notNull(),
    followers: integer("followers").notNull(),
  },
  (t) => [primaryKey({ columns: [t.clientId, t.network, t.day] }), index("audience_daily_day_idx").on(t.day)],
);

/** Les publications réellement parues, avec leurs chiffres, relevées chez Metricool. */
export const socialPosts = pgTable(
  "social_posts",
  {
    /** « réseau:identifiant chez le réseau » : stable d'une synchronisation à l'autre. */
    id: text("id").primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    network: text("network").notNull(),
    /** post, reel, video. */
    kind: text("kind").notNull().default("post"),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull(),
    text: text("text"),
    imageUrl: text("image_url"),
    url: text("url"),
    reach: integer("reach").notNull().default(0),
    views: integer("views").notNull().default(0),
    interactions: integer("interactions").notNull().default(0),
    saves: integer("saves").notNull().default(0),
    /** En pour cent, tel que Metricool le calcule. */
    engagement: text("engagement"),
    /** Empreinte visuelle (dHash 64 bits) de la vignette, pour reconnaître une pub tirée de ce visuel. */
    imageHash: text("image_hash"),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("social_posts_client_idx").on(t.clientId), index("social_posts_published_idx").on(t.publishedAt)],
);

/**
 * Publicités Meta relevées par Metricool (réseau metaAds), une ligne par pub,
 * chiffres cumulés sur les jours relevés (`meta_ad_days`).
 *
 * Metricool ne dit pas de quelle publication vient une pub (sauf `boostId`
 * pour une publication boostée) : Pilot propose la plus probable
 * (`suggested_post_id`), l'agence confirme ou corrige. `link_state` :
 *   - null : rien de proposé, à relier ;
 *   - « propose » : une proposition attend une confirmation ;
 *   - « confirme » : reliée à `social_post_id`, jamais réécrite par un relevé ;
 *   - « aucune » : pub sans publication (dark post), comptée au niveau du client.
 */
export const metaAds = pgTable(
  "meta_ads",
  {
    id: text("id").primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    accountId: text("account_id"),
    campaignId: text("campaign_id"),
    campaignName: text("campaign_name"),
    adGroupId: text("ad_group_id"),
    adGroupName: text("ad_group_name"),
    adName: text("ad_name"),
    imageUrl: text("image_url"),
    imageHash: text("image_hash"),
    boostId: text("boost_id"),
    currency: text("currency"),
    firstDay: date("first_day"),
    lastDay: date("last_day"),
    spendCents: integer("spend_cents").notNull().default(0),
    impressions: integer("impressions").notNull().default(0),
    /** Portée exacte, seulement quand l'API la donne d'un bloc. */
    reach: integer("reach"),
    reachDaysSum: integer("reach_days_sum").notNull().default(0),
    reachDaysMax: integer("reach_days_max").notNull().default(0),
    clicks: integer("clicks").notNull().default(0),
    results: integer("results"),
    resultsLabel: text("results_label"),
    interactions: integer("interactions"),
    postEngagement: integer("post_engagement"),
    actions: jsonb("actions").$type<Record<string, number>>().notNull().default({}),
    socialPostId: text("social_post_id").references(() => socialPosts.id, { onDelete: "set null" }),
    linkState: text("link_state"),
    suggestedPostId: text("suggested_post_id"),
    suggestionScore: integer("suggestion_score"),
    suggestionReason: text("suggestion_reason"),
    linkedById: uuid("linked_by_id").references(() => users.id, { onDelete: "set null" }),
    linkedAt: timestamp("linked_at", { withTimezone: true }),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("meta_ads_client_idx").on(t.clientId), index("meta_ads_post_idx").on(t.socialPostId)],
);

/** Les chiffres de chaque pub, jour par jour (pour les totaux du mois). */
export const metaAdDays = pgTable(
  "meta_ad_days",
  {
    adId: text("ad_id")
      .notNull()
      .references(() => metaAds.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    spendCents: integer("spend_cents").notNull().default(0),
    impressions: integer("impressions").notNull().default(0),
    reach: integer("reach").notNull().default(0),
    clicks: integer("clicks").notNull().default(0),
    results: integer("results"),
    interactions: integer("interactions"),
  },
  (t) => [primaryKey({ columns: [t.adId, t.day] }), index("meta_ad_days_day_idx").on(t.day)],
);

/* -------------------------------------------------------------- Jarvis -- */

/**
 * Les conversations avec l'assistant IA (Jarvis), une par personne et par
 * sujet. `messages` garde l'échange complet tel que l'API l'attend, `log` la
 * liste lisible de ce que l'assistant a fait dans la plateforme.
 */
export const agentThreads = pgTable(
  "agent_threads",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull().default("Nouvelle conversation"),
    messages: jsonb("messages").$type<unknown[]>().notNull().default([]),
    log: jsonb("log").$type<{ at: string; agent: string; text: string; href?: string }[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("agent_threads_user_idx").on(t.userId)],
);

/* --------------------------------------------------------------- veille -- */

/**
 * Les analyses de tendances faites par l'IA à partir des publications des
 * concurrents d'un client : ce qui marche chez eux, et comment l'adapter.
 */
/**
 * Les comptes suivis en veille, avec leur rôle pour Pilot. Metricool les
 * suit tous comme des « concurrents » ; ici on distingue le concurrent
 * direct de l'inspiration du secteur (un compte du même métier ailleurs, ou
 * d'un secteur voisin dont les formats s'adaptent).
 */
export const veilleAccounts = pgTable(
  "veille_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    network: text("network").notNull(),
    handle: text("handle").notNull(),
    kind: text("kind").notNull().default("concurrent"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("veille_accounts_unique").on(t.clientId, t.network, t.handle)],
);

export const trendReports = pgTable(
  "trend_reports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    summary: text("summary").notNull(),
    trends: jsonb("trends").$type<{ titre: string; pourquoi: string; exemples: string[] }[]>().notNull().default([]),
    ideas: jsonb("ideas")
      .$type<{ titre: string; format: string; reseau: string; accroche: string; legende: string; consignes: string; inspiration?: string }[]>()
      .notNull()
      .default([]),
    postsAnalysed: integer("posts_analysed").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("trend_reports_client_idx").on(t.clientId)],
);

/**
 * La mémoire de la veille : chaque publication d'un compte suivi, relevée chez
 * Metricool, gardée ici une seule fois (client, réseau, identifiant de la
 * publication). Metricool ne garde l'historique d'un concurrent qu'à partir de
 * son ajout (voir src/lib/veille.ts) : en enregistrant tout ce qui passe,
 * l'historique s'accumule chez nous, et « Depuis toujours » le retrouve.
 * Les métriques sont celles du dernier relevé (`metricsAt`).
 */
export const veillePosts = pgTable(
  "veille_posts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    network: text("network").notNull(),
    /** L'identifiant de la publication chez le réseau (ou, à défaut, une empreinte stable). */
    externalId: text("external_id").notNull(),
    /** Le compte, en minuscules, sans @ (même clé que veille_accounts.handle). */
    handle: text("handle").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    /** reel, carrousel, photo, video, short ou publication. */
    format: text("format").notNull().default("publication"),
    /** Le type brut donné par Metricool (REEL, CAROUSEL_ALBUM…). */
    rawType: text("raw_type"),
    url: text("url"),
    imageUrl: text("image_url"),
    videoUrl: text("video_url"),
    /** Le début de la légende (280 caractères au plus) : pour reconnaître la publication, jamais pour la recopier. */
    caption: text("caption"),
    likes: integer("likes").notNull().default(0),
    comments: integer("comments").notNull().default(0),
    shares: integer("shares").notNull().default(0),
    views: bigint("views", { mode: "number" }).notNull().default(0),
    interactions: bigint("interactions", { mode: "number" }).notNull().default(0),
    engagement: doublePrecision("engagement"),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    metricsAt: timestamp("metrics_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("veille_posts_unique").on(t.clientId, t.network, t.externalId),
    index("veille_posts_client_date_idx").on(t.clientId, t.publishedAt),
  ],
);

/**
 * L'état des relevés de veille d'un client : le dernier relevé des 30 jours,
 * et la récupération de l'historique (par tranches, reprise là où elle s'est
 * arrêtée). Un bail empêche deux récupérations simultanées.
 */
export const veilleSync = pgTable("veille_sync", {
  clientId: uuid("client_id")
    .primaryKey()
    .references(() => clients.id, { onDelete: "cascade" }),
  recentAt: timestamp("recent_at", { withTimezone: true }),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  /** null (jamais lancée), « en_cours » (reprendra au prochain relevé) ou « termine ». */
  backfillStatus: text("backfill_status"),
  backfillStartedAt: timestamp("backfill_started_at", { withTimezone: true }),
  backfillDoneAt: timestamp("backfill_done_at", { withTimezone: true }),
  /** Par réseau : où en est la remontée (curseur), la taille des tranches apprise, les erreurs. */
  backfillState: jsonb("backfill_state").$type<Record<string, unknown>>().notNull().default({}),
  lastError: text("last_error"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type VeillePost = typeof veillePosts.$inferSelect;

/* ---------------------------------------------------------- annuaire -- */

/**
 * L'annuaire : une fiche par personne ou entreprise avec qui l'agence a affaire.
 *
 * Pourquoi une table à côté de `clients` plutôt que d'y verser les prospects :
 * `clients` est la table *opérationnelle*. Une trentaine de requêtes la
 * parcourent — sélecteur de client, cockpit, Metricool, préparation du mois,
 * agents — en supposant que chaque ligne est un compte qu'on sert. Y glisser
 * deux cents prospects trouvés sur Google Maps les ferait apparaître partout,
 * ou obligerait à ajouter un filtre à chacune de ces requêtes ; le jour où l'un
 * manquerait, un garage jamais contacté recevrait un « engagement du mois ».
 *
 * L'annuaire n'est pas pour autant un second fichier client concurrent : un
 * client de l'agence *est* sa ligne de `clients`, et sa fiche d'annuaire n'en
 * porte que la couche relationnelle (source, prochaine action, étiquettes),
 * créée à la première modification. L'écran « Contacts » réunit les deux :
 * tous les clients, avec ou sans fiche, plus les fiches sans client.
 *
 * Un prospect qui signe garde sa fiche : il suffit de la relier au client
 * (`clientId`), et tout son historique de prospection le suit.
 */
export const directoryEntries = pgTable(
  "directory_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /**
     * Le compte client correspondant, s'il y en a un. Unique : un client n'a
     * qu'une fiche. « set null » et non « cascade » : supprimer un client ne
     * doit pas effacer l'historique commercial qui a mené jusqu'à lui.
     */
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    /** Nom de l'entreprise, ou de la personne quand il n'y a pas d'entreprise. */
    name: text("name").notNull(),
    /** La personne à qui l'on parle : « Marie, gérante ». */
    contactName: text("contact_name"),
    /** « client », « prospect », « ancien_client », « partenaire », « autre ». */
    kind: text("kind").notNull().default("prospect"),
    /**
     * D'où vient la fiche : « agence », « agent_ventes_france »,
     * « agent_ventes_reunion », « agent_ventes_international », « google_maps »,
     * « bouche_a_oreille », « swapiles », « autre ».
     */
    source: text("source").notNull().default("agence"),
    /**
     * L'activité d'Emmanuel concernée : « agence » (Taochy) ou « swapiles »
     * (la marketplace). C'est ce qui empêche de mélanger les deux métiers.
     */
    activity: text("activity").notNull().default("agence"),
    /** Étapes de prospection, mêmes mots que l'agent ventes : a_contacter, contacte, relance, repondu, rdv, devis, gagne, perdu. */
    status: text("status"),
    email: text("email"),
    phone: text("phone"),
    website: text("website"),
    city: text("city"),
    country: text("country"),
    sector: text("sector"),
    /** Qui s'en occupe côté agence : « agent », « emmanuel »… Texte libre. */
    owner: text("owner"),
    nextAction: text("next_action"),
    nextActionOn: date("next_action_on"),
    note: text("note"),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    /**
     * Clés de rapprochement, calculées à l'écriture : l'e-mail en minuscules,
     * et « nom|ville » sans accents ni ponctuation. C'est ce qui empêche un
     * second import de créer un doublon.
     */
    emailKey: text("email_key"),
    nameKey: text("name_key"),
    /**
     * L'identifiant de la fiche dans le fichier d'origine (prospects.json,
     * sans-site.json). Un nouvel envoi du même fichier retrouve ainsi la même
     * fiche même si l'e-mail a changé.
     */
    externalSource: text("external_source"),
    externalId: text("external_id"),
    /** Le client Abby, pour une fiche qui n'est pas (encore) un client Pilot. */
    abbyCustomerId: text("abby_customer_id"),
    /**
     * Les identifiants chez les services raccordés plus tard (étapes 2 et 3) :
     * adresses Gmail à surveiller, client GoCardless, tableau ou étiquette
     * Trello. Rangés ici plutôt qu'en colonnes tant qu'aucun n'est branché.
     */
    links: jsonb("links")
      .$type<{
        gmail?: string[];
        /** Client GoCardless relié à la main (étape 3). */
        gocardlessCustomerId?: string;
        /** Client GoCardless délié à la main : le rapprochement automatique ne le reprend plus. */
        gocardlessExclus?: string[];
        trelloBoardId?: string;
        trelloLabel?: string;
        /** Cartes Trello reliées à la main (identifiants). */
        trelloCartes?: string[];
        /** Cartes Trello déliées à la main : le rapprochement par le nom ne les reprend plus. */
        trelloExclues?: string[];
        /** Mots du titre d'un rendez-vous qui le rattachent à cette fiche (lien manuel de l'agenda). */
        calendarQuery?: string;
      }>()
      .notNull()
      .default({}),
    /** Ce que le fichier d'origine sait en plus : note Google, avis, signaux, langue… */
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    /** Dernier échange ou dernier fait connu : sert au tri de l'annuaire. */
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true }),
    importedAt: timestamp("imported_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("directory_entries_client_key").on(t.clientId),
    uniqueIndex("directory_entries_external_key").on(t.externalSource, t.externalId),
    index("directory_entries_email_idx").on(t.emailKey),
    index("directory_entries_name_idx").on(t.nameKey),
    index("directory_entries_kind_idx").on(t.kind, t.activity),
  ],
);

/**
 * La frise d'une fiche : ce qui s'est passé avec ce contact, quelle que soit
 * la source.
 *
 * Une seule table pour toutes les sources à venir : l'historique de l'agent
 * ventes aujourd'hui, les e-mails Gmail (étape 2), les cartes Trello, les
 * rendez-vous et les paiements GoCardless (étape 3). Chaque source écrit ses
 * lignes avec son propre `source` et son identifiant, et la fiche les lit
 * toutes, triées par date. Brancher une source, c'est écrire des lignes ici —
 * pas refaire l'écran.
 *
 * L'activité interne de Pilot (table `activity`) n'est pas recopiée : elle est
 * lue à côté et fusionnée à l'affichage.
 */
export const directoryEvents = pgTable(
  "directory_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    entryId: uuid("entry_id")
      .notNull()
      .references(() => directoryEntries.id, { onDelete: "cascade" }),
    /** « agent_ventes », puis « gmail », « trello », « agenda », « gocardless », « note ». */
    source: text("source").notNull(),
    /** « email_sortant », « email_entrant », « action », « rdv », « paiement », « note », « evenement ». */
    kind: text("kind").notNull().default("evenement"),
    /** Identifiant chez la source (fil Gmail, carte Trello…) : un second relevé ne double rien. */
    externalId: text("external_id").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    title: text("title").notNull(),
    body: text("body"),
    /** Un message reçu qui attend une réponse (étape 2) ; une action encore ouverte (étape 3). */
    awaitingReply: boolean("awaiting_reply").notNull().default(false),
    dueOn: date("due_on"),
    doneAt: timestamp("done_at", { withTimezone: true }),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("directory_events_external_key").on(t.entryId, t.source, t.externalId),
    index("directory_events_entry_idx").on(t.entryId, t.occurredAt),
    /** Les e-mails sans réponse (accueil « Ce matin ») et le recalcul après chaque relevé. */
    index("directory_events_source_idx").on(t.source, t.awaitingReply, t.occurredAt),
  ],
);

export type DirectoryEntry = typeof directoryEntries.$inferSelect;
export type DirectoryEvent = typeof directoryEvents.$inferSelect;

/* ---------------------------------------------------- « Ce matin » : traité -- */

/**
 * Les lignes du bloc « Ce matin » que l'équipe a marquées « Traité ».
 *
 * Une ligne par clé stable (« prospect-repondu:<id> », « facture:<numéro> »,
 * « action:validation:<client> »…), partagée par toute l'agence : ce qu'un
 * membre archive disparaît pour tous. `state` est l'empreinte de la ligne au
 * moment de l'archivage (date de la dernière réponse, montant restant,
 * échéance…) : si l'empreinte change, la ligne revient d'elle-même. La règle
 * complète est écrite dans src/lib/ce-matin.ts.
 *
 * Rien n'est modifié ailleurs : archiver une facture ne touche pas Abby.
 */
export const ceMatinArchives = pgTable(
  "ce_matin_archives",
  {
    key: text("key").primaryKey(),
    /** « repondre », « argent » ou « actions ». */
    column: text("column").notNull(),
    state: text("state").notNull(),
    /** Ce que la ligne disait (« Garage Sud Auto · Facture F-101 »), pour la trace. */
    label: text("label").notNull().default(""),
    archivedBy: uuid("archived_by").references(() => users.id, { onDelete: "set null" }),
    archivedAt: timestamp("archived_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ce_matin_archives_column_idx").on(t.column)],
);

export type CeMatinArchive = typeof ceMatinArchives.$inferSelect;

/* ------------------------------------------------------- Gmail (étape 2) -- */

/**
 * Où en est la lecture de la boîte Gmail de la direction (lecture seule, IMAP).
 *
 * Une seule ligne (`id` = « compte ») : l'adresse relevée, la position atteinte
 * dans chaque dossier (UIDVALIDITY et dernier UID lu, pour ne relire que le
 * nouveau), un bail qui empêche deux relevés de tourner en même temps, et le
 * bilan du dernier passage (des nombres, jamais d'adresses ni de contenu).
 *
 * Les e-mails retenus, eux, sont des lignes de `directory_events`
 * (source « gmail »). Le mot de passe d'application est dans `integrations`,
 * chiffré (voir src/lib/secrets.ts).
 */
export const gmailSync = pgTable("gmail_sync", {
  id: text("id").primaryKey(),
  /** L'adresse Gmail relevée : un changement de compte repart de zéro. */
  account: text("account"),
  /** { inbox: { path, uidValidity, lastUid, initialDone }, sent: { … } } */
  folders: jsonb("folders")
    .$type<Record<string, { path: string; uidValidity: string; lastUid: number; initialDone: boolean; regles?: number }>>()
    .notNull()
    .default({}),
  /** Un relevé en cours jusqu'à cette heure : pas de second relevé en parallèle. */
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  /** Bilan chiffré du dernier passage : lus, retenus, ignorés, durée. */
  lastResult: jsonb("last_result").$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type GmailSync = typeof gmailSync.$inferSelect;

/**
 * Les réponses des prospects de l'agent ventes reconnues au relevé Gmail
 * (lib/reponses-prospects-regles.ts) : STOP, réponse d'une personne, absence,
 * rebond. L'admin taochyagency.com les lit (route /api/prospection/reponses-auto,
 * curseur `seq`) et bloque aussitôt l'adresse dans sa file d'envoi. Une ligne
 * par message (Message-ID) : un second relevé ne double rien. Seul un extrait
 * court est gardé, jamais le corps complet. Effacées après 120 jours.
 */
export const prospectReplies = pgTable(
  "prospect_replies",
  {
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity().primaryKey(),
    messageId: text("message_id").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
    fromEmail: text("from_email").notNull(),
    subject: text("subject").notNull(),
    excerpt: text("excerpt"),
    /** « stop », « reponse », « absence », « rebond ». */
    kind: text("kind").notNull(),
    reason: text("reason"),
    /** Rebond : les adresses en échec. */
    bounced: jsonb("bounced").$type<string[]>().notNull().default([]),
    /** Les Message-ID auxquels il répond (In-Reply-To, References), sans chevrons. */
    replyTo: jsonb("reply_to").$type<string[]>().notNull().default([]),
    /** La fiche prospect de l'annuaire reconnue par l'adresse ou le domaine (id de prospects.json). */
    prospectId: text("prospect_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("prospect_replies_message_key").on(t.messageId), index("prospect_replies_created_idx").on(t.createdAt)],
);

export type ProspectReply = typeof prospectReplies.$inferSelect;

/* ---------------------------------- Trello, GoCardless, Agenda (étape 3) -- */

/**
 * L'état du relevé de chaque service de l'étape 3, une ligne par service
 * (`id` = « trello », « gocardless », « agenda ») : le bail qui empêche deux
 * relevés en même temps, le bilan du dernier passage (des nombres), les
 * réglages choisis par Emmanuel (tableaux Trello suivis, environnement
 * GoCardless) et ce qui n'a pas de fiche (cartes Trello sans fiche, clients
 * GoCardless sans fiche), pour pouvoir les relier à la main.
 *
 * Les secrets (clé et jeton Trello, jeton GoCardless, adresses iCal) sont
 * dans `integrations`, chiffrés (voir src/lib/secrets.ts). Les lignes
 * rattachées à une fiche sont dans `directory_events` (sources « trello »,
 * « gocardless », « agenda »). Rien de l'agenda qui ne soit rattaché à une
 * fiche n'est gardé ici.
 */
export const releves = pgTable("releves", {
  id: text("id").primaryKey(),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  lastError: text("last_error"),
  lastResult: jsonb("last_result").$type<Record<string, unknown>>().notNull().default({}),
  config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
  donnees: jsonb("donnees").$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type Releve = typeof releves.$inferSelect;

export type ShootVideo = typeof shootVideos.$inferSelect;
export type ShootVideoComment = typeof shootVideoComments.$inferSelect;
export type ShootVideoNote = typeof shootVideoNotes.$inferSelect;

/* ------------------------------------------------------------ boîte à idées -- */

/**
 * La boîte à idées du portail : un mur partagé entre le client et l'agence.
 *
 * Une idée de post arrive rarement au bon moment — en caisse, dans la voiture,
 * pendant une réunion. Avant, elle finissait dans un WhatsApp et se perdait.
 * Ici, n'importe qui du client ou de l'agence la note, tout le monde la voit,
 * et l'équipe peut la marquer « retenue » ou « réalisée ».
 */
export const clientIdeas = pgTable(
  "client_ideas",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    /** Le nom affiché, gardé même si le compte disparaît. */
    authorName: text("author_name").notNull(),
    /** Vrai quand l'idée vient de l'agence (affichée « Équipe »). */
    fromAgency: boolean("from_agency").notNull().default(false),
    body: text("body").notNull(),
    /** « nouvelle », « retenue » ou « realisee ». */
    status: text("status").notNull().default("nouvelle"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("client_ideas_client_idx").on(t.clientId)],
);

export type ClientIdea = typeof clientIdeas.$inferSelect;
