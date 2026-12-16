import { PageHeader } from "@/components/shell/Screen";
import { Card, CardHead } from "@/components/ui/Card";
import { requireDirection } from "@/lib/auth";
import { reglages } from "@/db/web-queries";
import { mailConfigured } from "@/lib/mail";
import { FormulaireReglages } from "./Formulaire";
import { ImagesDeMarque } from "./Images";
import { Bannieres } from "./Bannieres";
import { listPromos } from "@/db/queries";
import { versionVideo } from "@/lib/portail-video";
import { VideoPortail } from "./VideoPortail";
import { basculerPromo, creerPromo, supprimerPromo } from "./actions";
import { apiKeys, clients, db } from "@/db";
import { listBrands, metricoolStatus, type MetricoolBrand } from "@/lib/metricool";
import { MetricoolReglages } from "./Metricool";
import { CleIntegration, ConnecteurClaude, OriginauxDrive, PublicationClients } from "./Integrations";
import { getSecret, secretStatus } from "@/lib/secrets";
import { countLegacyDriveImages, driveAccountEmail } from "@/lib/drive";
import { ImportProspects } from "./ImportProspects";
import { CleAdminTaochy } from "./CleAdminTaochy";
import { GmailReglages } from "./Gmail";
import { etatGmail } from "@/lib/gmail";
import { AgendaReglages, GoCardlessReglages, TrelloReglages, type EtatCommun } from "./Etape3";
import { etatTrello } from "@/lib/trello";
import { etatGoCardless } from "@/lib/gocardless";
import { etatAgenda } from "@/lib/agenda";
import { jourRelatif } from "@/lib/annuaire";
import { etatImports } from "@/lib/annuaire-import";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";

/** « Les Copeaux d'Abord » ↔ « Les Copeaux d'Abord Réunion » : même nom, aux accents et espaces près. */
function cle(s: string) {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function suggerer(nom: string, brands: MetricoolBrand[]): string | null {
  const k = cle(nom);
  if (k.length < 3) return null;
  const hit = brands.find((b) => {
    const l = cle(b.label);
    return l.length >= 3 && (l.includes(k) || k.includes(l));
  });
  return hit?.id ?? null;
}

export const dynamic = "force-dynamic";

/** « il y a 4 min », « il y a 2 h », puis le jour. */
function ilYaCourt(d: Date) {
  const min = Math.floor((Date.now() - d.getTime()) / 60_000);
  if (min < 1) return "à l'instant";
  if (min < 60) return `il y a ${min} min`;
  if (min < 24 * 60) return `il y a ${Math.floor(min / 60)} h`;
  return jourRelatif(d);
}

/**
 * Les réglages de l'agence.
 *
 * Peu de choses, et toutes visibles par les clients : le nom, les deux
 * couleurs du portail, le mot de la fin. Le reste des réglages vit dans les
 * variables d'environnement du serveur, là où un mot de passe ne se lit pas
 * dans une page web.
 */
export default async function ReglagesPage() {
  await requireDirection();
  const [config, bannieres, mc, clientRows] = await Promise.all([
    reglages(),
    listPromos(),
    metricoolStatus(),
    db
      .select({ id: clients.id, name: clients.name, brandId: clients.metricoolBrandId, publishMode: clients.publishMode, driveFolderId: clients.driveFolderId })
      .from(clients)
      .where(eq(clients.active, true))
      .orderBy(asc(clients.name)),
  ]);
  const [clesImport, imports, clesAdmin] = await Promise.all([
    db
      .select({ id: apiKeys.id, name: apiKeys.name, prefix: apiKeys.prefix, createdAt: apiKeys.createdAt, lastUsedAt: apiKeys.lastUsedAt })
      .from(apiKeys)
      .where(and(isNull(apiKeys.revokedAt), sql`${apiKeys.scopes} ? 'annuaire:write'`))
      .orderBy(desc(apiKeys.createdAt)),
    etatImports(),
    db
      .select({ id: apiKeys.id, name: apiKeys.name, prefix: apiKeys.prefix, createdAt: apiKeys.createdAt, lastUsedAt: apiKeys.lastUsedAt })
      .from(apiKeys)
      .where(and(isNull(apiKeys.revokedAt), sql`${apiKeys.scopes} ? 'admin:prospection'`))
      .orderBy(desc(apiKeys.createdAt)),
  ]);
  const [ai, abby, drive, mcp, driveEmail, stockV, imagesReduites, gmail] = await Promise.all([
    secretStatus("anthropic"),
    secretStatus("abby"),
    secretStatus("google-drive"),
    getSecret("mcp"),
    driveAccountEmail(),
    secretStatus("stock-videos"),
    countLegacyDriveImages(),
    etatGmail(),
  ]);
  const [trello, gocardless, agenda] = await Promise.all([etatTrello(), etatGoCardless(), etatAgenda()]);
  const commun = (e: { relie: boolean; illisible: boolean; erreur: string | null; dernierReleve: Date | null; enCours: boolean }, bilan: string | null): EtatCommun => ({
    relie: e.relie,
    illisible: e.illisible,
    erreur: e.erreur,
    dernierReleve: e.dernierReleve ? ilYaCourt(e.dernierReleve) : null,
    bilan,
    enCours: e.enCours,
  });
  const etiquette = (e: { relie: boolean; illisible: boolean; erreur: string | null }) => (e.relie ? (e.illisible || e.erreur ? "En erreur" : "Relié") : "Non relié");
  const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? "s" : ""}`;
  const mcpUrl = mcp && process.env.APP_DOMAIN ? `https://${process.env.APP_DOMAIN}/api/mcp/${mcp.token}` : mcp ? `/api/mcp/${mcp.token}` : null;
  let brands: MetricoolBrand[] = [];
  let brandsError: string | null = null;
  if (mc.connected) {
    try {
      brands = await listBrands();
    } catch (e) {
      brandsError = (e as Error).message;
    }
  }

  return (
    <>
      <PageHeader title="Réglages" sub="Assistant IA, intégrations et ce que voient vos clients" />

      <div className="min-h-0 flex-1 overflow-auto px-4 pt-4 pb-6 lg:px-5">
        <div className="mx-auto flex w-full max-w-[720px] flex-col gap-4">
          <Card>
            <CardHead title="Assistant IA (Jarvis)" meta={ai.connected ? "Connecté" : "Non connecté"} />
            <CleIntegration
              id="anthropic"
              connected={ai.connected}
              fromEnv={ai.fromEnv}
              label="Clé d'API Claude (Anthropic)"
              help={<>console.anthropic.com → API Keys. Jarvis et ses agents l&apos;utilisent pour agir dans Pilot ; la consommation est facturée par Anthropic.</>}
            />
          </Card>

          <Card>
            <CardHead title="Clients : validation et rushs" meta={`${clientRows.length}`} />
            <p className="px-5 pt-1 text-small text-ink-3">
              « Valide avant publication » : chaque contenu passe par le portail du client, et part chez Metricool dès qu&apos;il est validé. « Nous fait
              confiance » : Jarvis peut programmer directement. Le dossier Drive est celui où les vidéastes déposent les rushs.
            </p>
            <PublicationClients rows={clientRows.map((c) => ({ id: c.id, name: c.name, publishMode: c.publishMode, driveFolderId: c.driveFolderId }))} />
          </Card>

          <Card>
            <CardHead title="Google Drive (rushs)" meta={drive.connected ? "Connecté" : "Non connecté"} />
            <CleIntegration
              id="google-drive"
              multiline
              connected={drive.connected}
              fromEnv={drive.fromEnv}
              label="Clé JSON du compte de service Google"
              help={
                <>
                  Google Cloud → IAM → Comptes de service → Clés → JSON (API Google Drive activée). Partagez ensuite chaque dossier de rushs, en lecture, avec{" "}
                  {driveEmail ? <b>{driveEmail}</b> : "l'adresse du compte de service"}.
                </>
              }
            />
            {drive.connected ? <OriginauxDrive restant={imagesReduites} /> : null}
          </Card>

          <Card>
            <CardHead title="Abby (devis et factures)" meta={abby.connected ? "Connecté" : "Non connecté"} />
            <CleIntegration
              id="abby"
              connected={abby.connected}
              fromEnv={abby.fromEnv}
              label="Clé d'API Abby"
              help={<>Abby → Paramètres → Intégrations → Créer une clé. Le chef de projet web IA y lit les devis signés pour lancer les projets ; l&apos;accueil et les fiches Contacts y lisent les factures impayées, l&apos;encaissé et les devis signés pas encore facturés.</>}
            />
          </Card>

          <Card className="scroll-mt-4">
            <div id="gmail" />
            <CardHead title="Gmail (lecture seule)" meta={gmail.relie ? (gmail.illisible || gmail.derniereErreur ? "En erreur" : "Relié") : "Non relié"} />
            <GmailReglages
              etat={{
                relie: gmail.relie,
                adresse: gmail.adresse,
                illisible: gmail.illisible,
                erreur: gmail.derniereErreur,
                dernierReleve: gmail.dernierReleve ? ilYaCourt(gmail.dernierReleve) : null,
                bilan: gmail.bilan
                  ? `${gmail.bilan.lus} message${gmail.bilan.lus > 1 ? "s" : ""} examiné${gmail.bilan.lus > 1 ? "s" : ""}, ${gmail.bilan.retenus} gardé${gmail.bilan.retenus > 1 ? "s" : ""}, ${gmail.bilan.ignoresInconnus + gmail.bilan.ignoresAutomatiques} ignoré${gmail.bilan.ignoresInconnus + gmail.bilan.ignoresAutomatiques > 1 ? "s" : ""}${gmail.bilan.incomplet ? " (il en reste, le prochain relevé continue)" : ""}`
                  : null,
                enCours: gmail.enCours,
              }}
            />
          </Card>

          <Card className="scroll-mt-4">
            <div id="trello" />
            <CardHead title="Trello (lecture seule)" meta={etiquette(trello)} />
            <TrelloReglages
              etat={commun(trello, trello.bilan ? `${pluriel(trello.bilan.cartes, "carte")}, ${trello.bilan.rattachees} sur une fiche, ${trello.bilan.agence} pour l'agence, ${trello.bilan.sansFiche} sans fiche` : null)}
              membre={trello.membre}
              disponibles={trello.disponibles}
              suivis={trello.suivis}
              sansFiche={trello.cartes.filter((c) => !c.entryId && !c.clientId && !c.agence).map((c) => ({ id: c.id, nom: c.nom, colonne: c.colonne, url: c.url }))}
            />
          </Card>

          <Card className="scroll-mt-4">
            <div id="gocardless" />
            <CardHead title="GoCardless (lecture seule)" meta={etiquette(gocardless)} />
            <GoCardlessReglages
              etat={commun(gocardless, gocardless.bilan ? `${pluriel(gocardless.bilan.clients, "client")}, ${gocardless.bilan.rattaches} sur une fiche, ${pluriel(gocardless.bilan.paiements, "paiement")}` : null)}
              environnement={gocardless.environnement}
              sansFiche={gocardless.sansFiche.map((c) => ({ id: c.id, nom: c.nom, echecs: c.echecs }))}
            />
          </Card>

          <Card className="scroll-mt-4">
            <div id="agenda" />
            <CardHead title="Google Agenda (lecture seule)" meta={etiquette(agenda)} />
            <AgendaReglages
              etat={commun(agenda, agenda.bilan ? `${agenda.bilan.lus} rendez-vous lus, ${agenda.bilan.gardes} gardé${agenda.bilan.gardes > 1 ? "s" : ""}, ${agenda.bilan.ignores} ignoré${agenda.bilan.ignores > 1 ? "s" : ""} sans être stocké${agenda.bilan.ignores > 1 ? "s" : ""}` : null)}
              agendas={agenda.agendas}
            />
          </Card>

          <Card>
            <CardHead title="Import des prospects" meta={clesImport.length ? "Clé active" : "Aucune clé"} />
            <ImportProspects
              origine={process.env.APP_DOMAIN ? `https://${process.env.APP_DOMAIN}` : "https://app.taochyagency.com"}
              cles={clesImport.map((c) => ({ id: c.id, name: c.name, prefix: c.prefix, createdAt: c.createdAt.toISOString(), lastUsedAt: c.lastUsedAt ? c.lastUsedAt.toISOString() : null }))}
              imports={imports}
            />
          </Card>

          <Card>
            <CardHead title="Admin taochyagency.com : réponses et devis" meta={clesAdmin.length ? "Clé active" : "Aucune clé"} />
            <CleAdminTaochy
              abby={abby.connected}
              cles={clesAdmin.map((c) => ({ id: c.id, name: c.name, prefix: c.prefix, createdAt: c.createdAt.toISOString(), lastUsedAt: c.lastUsedAt ? c.lastUsedAt.toISOString() : null }))}
            />
          </Card>

          <Card>
            <CardHead title="Stock vidéos taochyagency.com" meta={stockV.connected ? "Relié" : "Non relié"} />
            <CleIntegration
              id="stock-videos"
              connected={stockV.connected}
              fromEnv={stockV.fromEnv}
              label="Clé Pilot du stock vidéos"
              help={<>taochyagency.com/admin/videos.php → « Relier à Pilot ». Les Reels montés s&apos;importent alors depuis « Vidéos du stock », et Jarvis peut les programmer ; le site affiche leur état (importée, programmée, publiée).</>}
            />
          </Card>

          <Card>
            <CardHead title="Claude.ai + Canva" meta={mcpUrl ? "Prêt" : "À activer"} />
            <ConnecteurClaude url={mcpUrl} />
          </Card>

          <Card>
            <CardHead title="Metricool" meta={mc.connected ? "Connecté" : "Non connecté"} />
            <MetricoolReglages
              connected={mc.connected}
              fromEnv={mc.fromEnv}
              lastSyncAt={mc.lastSyncAt ? mc.lastSyncAt.toISOString() : null}
              lastError={mc.lastError}
              brands={brands.map((b) => ({ id: b.id, label: b.label, networks: b.networks }))}
              brandsError={brandsError}
              rows={clientRows.map((c) => ({ ...c, suggested: c.brandId ? null : suggerer(c.name, brands) }))}
            />
          </Card>

          <Card>
            <CardHead title="Identité du portail client" />
            <div className="p-[14px]">
              <FormulaireReglages
                agencyName={config.agencyName}
                primaryColor={config.primaryColor}
                darkColor={config.darkColor}
                portalWelcome={config.portalWelcome}
              />
            </div>
          </Card>

          <Card>
            <CardHead title="Logos et visuel" />
            <div className="p-[14px]">
              <ImagesDeMarque
                logo={Boolean(config.logoPath)}
                logoWeb={Boolean(config.logoWebPath)}
                cover={Boolean(config.coverPath)}
              />
            </div>
          </Card>

          <Card>
            <CardHead title="Vidéo d'accueil du portail client" />
            <div className="p-[14px]">
              <VideoPortail version={versionVideo(config.portalVideoPath)} />
            </div>
          </Card>

          <Card>
            <CardHead
              title="Bannières du portail client"
              meta={bannieres.length ? `${bannieres.length}` : undefined}
            />
            <Bannieres
              bannieres={bannieres}
              creer={creerPromo}
              basculer={basculerPromo}
              supprimer={supprimerPromo}
            />
          </Card>

          <Card>
            <CardHead title="Messagerie" />
            <div className="flex flex-col gap-2 p-[14px]">
              <p className="text-base text-ink-2">
                Deux boîtes d&apos;envoi : celle du pôle social pour les validations et les
                notifications, celle du pôle web pour les briefs et le suivi de projet. Un client
                qui reçoit son brief depuis l&apos;adresse marketing se demande s&apos;il
                s&apos;est trompé d&apos;interlocuteur, et sa réponse part dans la mauvaise boîte.
              </p>
              <ul className="flex flex-col gap-1 text-base">
                <li className={mailConfigured("social") ? "text-ok" : "text-warn"}>
                  {mailConfigured("social") ? "✓" : "○"} Pôle social —{" "}
                  {mailConfigured("social") ? "configuré" : "non configuré"}
                </li>
                <li className={mailConfigured("web") ? "text-ok" : "text-warn"}>
                  {mailConfigured("web") ? "✓" : "○"} Pôle web —{" "}
                  {mailConfigured("web")
                    ? "configuré"
                    : "non configuré, les briefs partiront de la boîte du social"}
                </li>
              </ul>
              <p className="text-small text-ink-3">
                Les identifiants se règlent sur le serveur, dans le fichier .env :{" "}
                <code>SMTP_WEB_HOST</code>, <code>SMTP_WEB_USER</code>,{" "}
                <code>SMTP_WEB_PASSWORD</code>, <code>SMTP_WEB_FROM</code>. Un mot de passe de
                boîte mail n&apos;a rien à faire dans une page web ni dans une base de données.
              </p>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
