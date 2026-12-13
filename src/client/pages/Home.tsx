/** Page d'accueil : à quoi sert le site, et les sujets lancés par Louloutic. */
import { useEffect, useState } from "react";
import { excerpt } from "../../shared/text";
import type { TopicDTO } from "../../shared/types";
import { ArrowRightIcon, Bow, BranchIcon, PenIcon, PlusIcon, Sparkle } from "../components/icons";
import { Button, Chip, EmptyState, LinkButton, Notice, Spinner, WindowCard } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { count, timeAgo, typo } from "../lib/format";
import { Link } from "../lib/router";
import { isStaff, useSession } from "../lib/session";
import { useTitle } from "../lib/use-title";

type Load = { phase: "loading" } | { phase: "error"; message: string } | { phase: "ready"; topics: TopicDTO[] };

export function Home() {
  const { user, site } = useSession();
  const [load, setLoad] = useState<Load>({ phase: "loading" });
  useTitle(null);

  const fetchTopics = () => {
    api
      .get<{ topics: TopicDTO[] }>("/api/topics")
      .then((data) => setLoad({ phase: "ready", topics: data.topics }))
      .catch((error: unknown) => setLoad({ phase: "error", message: errorMessage(error) }));
  };
  // La liste dépend de la personne connectée : l'équipe voit aussi les brouillons.
  const userId = user?.id ?? null;
  useEffect(fetchTopics, [userId]);

  const topics = load.phase === "ready" ? load.topics : [];
  const current = topics.filter((topic) => topic.status !== "closed");
  const closed = topics.filter((topic) => topic.status === "closed");

  return (
    <div className="page home">
      <section className="hero">
        <p className="hero-kicker">
          <Bow size={30} />
          <span>L'espace de réflexion de la communauté de Louloutic</span>
          <Bow size={30} />
        </p>
        <h1 className="hero-title">Réfléchissons ensemble</h1>
        <p className="hero-text">
          Louloutic lance un sujet. Tu partages ta réflexion. Les autres rebondissent dessus, passage par passage, et les idées
          poussent comme un arbre.
        </p>
        {!user && !site.needsSetup && (
          <div className="hero-actions">
            {site.registration !== "closed" && (
              <LinkButton href="/inscription" variant="primary">
                Créer mon compte
              </LinkButton>
            )}
            <LinkButton href="/connexion">Me connecter</LinkButton>
          </div>
        )}
      </section>

      {site.needsSetup && (
        <Notice kind="warn">
          Le site n'est pas encore installé. Pour créer le compte administrateur, ouvre le lien d'installation que tu as reçu.
        </Notice>
      )}

      <section className="section" aria-labelledby="sujets-titre">
        <div className="section-head">
          <h2 id="sujets-titre">Sujets en cours</h2>
          {user?.role === "admin" && (
            <LinkButton href="/admin/sujets?nouveau=1" small icon={<PlusIcon size={17} />}>
              Nouveau sujet
            </LinkButton>
          )}
        </div>
        {load.phase === "loading" && <Spinner label="Chargement des sujets" />}
        {load.phase === "error" && (
          <EmptyState face="(；￣Д￣)" title="Impossible de charger les sujets">
            <p>{load.message}</p>
            <Button
              variant="primary"
              onClick={() => {
                setLoad({ phase: "loading" });
                fetchTopics();
              }}
            >
              Réessayer
            </Button>
          </EmptyState>
        )}
        {load.phase === "ready" && current.length === 0 && (
          <EmptyState face="( ˘ω˘ )zzZ" title="Aucun sujet en cours">
            {user?.role === "admin" ? (
              <>
                <p>Lance le premier sujet pour ouvrir la discussion.</p>
                <LinkButton href="/admin/sujets?nouveau=1" variant="primary">
                  Créer un sujet
                </LinkButton>
              </>
            ) : (
              <p>Louloutic n'a pas encore lancé de sujet. Reviens bientôt !</p>
            )}
          </EmptyState>
        )}
        {current.length > 0 && (
          <div className="topic-grid">
            {current.map((topic) => (
              <TopicCard key={topic.id} topic={topic} />
            ))}
          </div>
        )}
      </section>

      {closed.length > 0 && (
        <section className="section" aria-labelledby="clos-titre">
          <div className="section-head">
            <h2 id="clos-titre">Sujets clos</h2>
          </div>
          <ul className="closed-list">
            {closed.map((topic) => (
              <li key={topic.id}>
                <Link href={`/sujet/${topic.slug}`} className="closed-item">
                  <span className="closed-title">{typo(topic.title)}</span>
                  <span className="closed-meta">
                    {count(topic.reflections, "réflexion")} · {count(topic.replies, "rebond")}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="section" aria-labelledby="principe-titre">
        <div className="section-head">
          <h2 id="principe-titre">Comment ça marche</h2>
        </div>
        <ol className="steps">
          <li className="step">
            <span className="step-number" aria-hidden="true">
              1
            </span>
            <h3>Louloutic lance un sujet</h3>
            <p>Elle pose une question ou un thème, avec quelques mots pour démarrer.</p>
          </li>
          <li className="step">
            <span className="step-number" aria-hidden="true">
              2
            </span>
            <h3>Tu partages ta réflexion</h3>
            <p>Tu écris ce que le sujet t'inspire, avec tes mots. Il n'y a pas de bonne ou de mauvaise réponse.</p>
          </li>
          <li className="step">
            <span className="step-number" aria-hidden="true">
              3
            </span>
            <h3>On rebondit, passage par passage</h3>
            <p>
              Sélectionne un passage d'un texte pour l'approfondir, ou réponds à l'ensemble. Chaque rebond ouvre une nouvelle
              branche.
            </p>
          </li>
        </ol>
        {isStaff(user) ? null : (
          <p className="tip">
            <Sparkle size={16} /> Avant de participer, jette un œil à <Link href="/charte">la charte</Link>. Elle tient en une
            minute.
          </p>
        )}
      </section>
    </div>
  );
}

function TopicCard({ topic }: { topic: TopicDTO }) {
  const href = `/sujet/${topic.slug}`;
  const draft = topic.status === "draft";
  return (
    <WindowCard name={draft ? "brouillon.txt" : "sujet.txt"} className="topic-card">
      <div className="topic-card-top">
        <Chip kind={draft ? "warn" : "ok"}>{draft ? "Brouillon" : "Sujet ouvert"}</Chip>
        {topic.premoderated && <Chip kind="plain">Textes relus avant publication</Chip>}
      </div>
      <h3 className="topic-card-title">
        <Link href={href}>{typo(topic.title)}</Link>
      </h3>
      {topic.intro && <p className="topic-card-intro">{excerpt(topic.intro, 220)}</p>}
      <ul className="topic-stats">
        <li>
          <PenIcon size={18} /> {count(topic.reflections, "réflexion")}
        </li>
        <li>
          <BranchIcon size={18} /> {count(topic.replies, "rebond")}
        </li>
        {topic.lastActivityAt && <li>Dernière activité {timeAgo(topic.lastActivityAt)}</li>}
      </ul>
      <div className="topic-card-actions">
        <LinkButton href={href} variant="primary" icon={<ArrowRightIcon size={18} />}>
          {draft ? "Ouvrir le brouillon" : "Participer"}
        </LinkButton>
      </div>
    </WindowCard>
  );
}
