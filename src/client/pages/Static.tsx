/** Pages de texte : la charte du site et la page introuvable. */
import { EmptyState, LinkButton, WindowCard } from "../components/ui";
import { quoted, typo } from "../lib/format";
import { useSession } from "../lib/session";
import { useTitle } from "../lib/use-title";

const RULES: { title: string; text: string }[] = [
  {
    title: "On discute des idées, pas des personnes",
    text: "Tu peux ne pas être d'accord avec un texte, et le dire. Les attaques contre la personne qui l'a écrit n'ont pas leur place ici.",
  },
  {
    title: "On reste bienveillant",
    text: "Pas d'insultes, de harcèlement, de propos haineux ou discriminatoires.",
  },
  {
    title: "On écrit pour faire avancer la réflexion",
    text: "Un rebond prolonge, nuance ou contredit un passage. Le hors-sujet, la publicité et les messages répétés seront masqués.",
  },
  {
    title: "On protège sa vie privée et celle des autres",
    text: "Ne publie pas d'informations personnelles, comme une adresse, un numéro de téléphone ou le nom complet de quelqu'un.",
  },
  {
    title: "On signale ce qui pose problème",
    text: "Chaque texte a un bouton « Signaler ». L'équipe de modération regarde tous les signalements.",
  },
];

export function Charter() {
  const { site } = useSession();
  useTitle("Charte");
  return (
    <div className="page prose-page">
      <WindowCard name="charte.txt">
        <h1 className="prose-title">La charte</h1>
        <p className="prose-lead">
          LoulouBrain est un espace pour réfléchir à plusieurs. Pour que tout le monde s'y sente bien, voici quelques règles
          simples.
        </p>
        <ol className="rules">
          {RULES.map((rule, index) => (
            <li key={rule.title} className="rule">
              <span className="step-number" aria-hidden="true">
                {index + 1}
              </span>
              <div>
                <h2 className="rule-title">{rule.title}</h2>
                <p>{typo(rule.text)}</p>
              </div>
            </li>
          ))}
        </ol>
        <p>
          L'équipe peut masquer un texte qui ne respecte pas ces règles. En cas d'abus répétés, elle peut suspendre un compte.
        </p>
      </WindowCard>

      <WindowCard name="mes-donnees.txt">
        <h2 className="prose-title" id="donnees">
          Tes données
        </h2>
        <dl className="facts">
          <dt>Ce que le site garde</dt>
          <dd>
            Ton pseudo, ton adresse e-mail, tes textes, tes soutiens et tes signalements. Ton mot de passe ne quitte jamais ton
            appareil. Le site n'en garde qu'une empreinte, qui ne permet pas de le retrouver.
          </dd>
          <dt>À quoi ça sert</dt>
          <dd>À te connecter et à faire vivre la discussion. Tes données ne sont ni vendues ni utilisées pour de la publicité.</dd>
          <dt>Qui voit quoi</dt>
          <dd>
            Ton pseudo et tes textes sont publics. Ton adresse e-mail n'est visible que par toi et par l'administration du site.
          </dd>
          <dt>Cookies</dt>
          <dd>
            Le site utilise un seul cookie, celui qui garde ta connexion. Il n'y a ni publicité ni mesure d'audience. Tes
            brouillons restent dans ton navigateur, sur ton appareil.
          </dd>
          <dt>Où sont les données</dt>
          <dd>
            Elles sont enregistrées dans l'Union européenne, chez l'hébergeur Cloudflare. Comme pour tout site, l'hébergeur
            traite ton adresse IP pour afficher les pages et bloquer les abus.
          </dd>
          <dt>Supprimer ton compte</dt>
          <dd>
            Tu peux le faire à tout moment depuis la page {quoted("Mon compte")}. Tes textes sont supprimés avec lui. Ceux sur lesquels
            d'autres personnes ont rebondi sont vidés, et ton pseudo en est retiré.
          </dd>
          <dt>Si tu as moins de 15 ans</dt>
          <dd>Demande l'accord de tes parents avant de créer un compte.</dd>
          <dt>Une question</dt>
          <dd>
            Écris à Louloutic ou à son équipe
            {site.links.discord ? (
              <>
                {" "}
                sur{" "}
                <a href={site.links.discord} target="_blank" rel="noopener noreferrer">
                  son Discord
                </a>
              </>
            ) : null}
            .
          </dd>
        </dl>
      </WindowCard>
    </div>
  );
}

export function NotFound() {
  useTitle("Page introuvable");
  return (
    <div className="page">
      <EmptyState page face="(・_・ヾ" title="Cette page n'existe pas">
        <p>L'adresse est peut-être incomplète, ou la page a été retirée.</p>
        <LinkButton href="/" variant="primary">
          Retourner à l'accueil
        </LinkButton>
      </EmptyState>
    </div>
  );
}
