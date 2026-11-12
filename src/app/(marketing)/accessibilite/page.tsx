import type { Metadata } from "next";

import { lireIdentiteSociete } from "@/lib/db/queries/parametres";
import { CHEMIN_ACCESSIBILITE } from "@/components/layouts/site-navigation";

import { PageLegale, SectionLegale } from "../_components/page-legale";

export const metadata: Metadata = {
  title: "Déclaration d'accessibilité | HomeCycl'Home",
  description:
    "Déclaration de conformité partielle au RGAA 4.1 niveau A, non-conformités connues et voies de recours.",
};

/// Déclaration d'accessibilité - `US-RGPD`, PLAN S4 §2.3, écran **C13**,
/// onglet 3.
///
/// C13 nomme son troisième onglet « Conditions Générales de Vente ». Le triplet
/// de PLAN S4 §4.2 fait foi contre les trois autres qui circulaient dans les
/// artefacts (audit V3, item 6) : c'est cette page-ci, et elle est la seule des
/// trois portée par une obligation de forme.
///
/// **La non-conformité de contraste des champs de saisie a été retirée le
/// 2026-11-10.** Elle nommait l'absence de bordure au repos, avec ses chiffres
/// (1,11:1 sur une carte, 1,05:1 sur le fond de page) ; la revue T-B1-02 a
/// renversé cet arbitrage et `Input` porte à nouveau `border-input`, soit
/// 3,45:1 là où 3:1 est requis (ADR-012 §D4, amendement du 2026-11-10).
/// Déclarer en trop n'est pas neutre : une déclaration qui annonce un défaut
/// corrigé est fausse dans l'autre sens, et c'est le seul chiffre du produit
/// qui engage l'éditeur devant un tiers.
///
/// Aucune règle axe ne couvre 1.4.11, et axe-core en jsdom ne calcule aucun
/// contraste : la seule barrière de ce point est la mesure au navigateur de
/// `tests/e2e/pages-legales.spec.ts`, qui rougit désormais **dans les deux
/// sens** - si la bordure disparaît, ou si cette page déclare une
/// non-conformité que la mesure ne trouve plus.
export default async function AccessibilitePage() {
  const societe = await lireIdentiteSociete();

  return (
    <PageLegale
      titre="Déclaration d'accessibilité"
      chemin={CHEMIN_ACCESSIBILITE}
      miseAJour={DATE_DECLARATION}
      sommaire={SOMMAIRE}
      societe={societe}
    >
      <SectionLegale id="engagement" titre="Engagement">
        <p>
          {societe.nom ?? "L'éditeur du site"} s&apos;engage à rendre son
          service accessible, conformément à l&apos;article 47 de la loi n°
          2005-102 du 11 février 2005.
        </p>
        {/* 🐛 Disait « dans son intégralité » puis excluait le back-office
            trois sections plus bas (agent testeur, B8). Le modèle
            `numerique.gouv.fr` fait du périmètre une rubrique opposable : les
            deux phrases ne pouvaient pas coexister. */}
        <p>
          Cette déclaration s&apos;applique au site public et à l&apos;espace
          client de HomeCycl&apos;Home. L&apos;espace d&apos;administration et
          l&apos;espace technicien, réservés à l&apos;exploitant, en sont
          exclus.
        </p>
      </SectionLegale>

      <SectionLegale id="conformite" titre="État de conformité">
        <p className="rounded-2xl bg-secondary p-5 text-foreground">
          Le site est{" "}
          <strong>
            partiellement conforme au référentiel général d&apos;amélioration de
            l&apos;accessibilité (RGAA), version 4.1, niveau A
          </strong>
          , en raison des non-conformités énumérées ci-dessous.
        </p>
        <p>
          Le niveau visé pour cette version est le niveau A sur l&apos;ensemble
          du service, et le niveau AA sur le parcours de connexion et
          d&apos;inscription. Une passe dédiée au niveau AA sur l&apos;ensemble
          du parcours client est prévue pour la version suivante.
        </p>
      </SectionLegale>

      <SectionLegale id="tests" titre="Résultats des tests">
        <p>
          L&apos;évaluation est automatisée et rejouée à chaque modification du
          code, par le moteur axe-core : sur les composants dans un
          environnement de test, et sur les pages réelles dans un navigateur.
        </p>
        <p>
          Au {DATE_DECLARATION}, ces tests ne relèvent{" "}
          <strong className="text-foreground">
            aucune violation d&apos;impact modéré, sérieux ou critique
          </strong>{" "}
          sur les écrans couverts : accueil, inscription, activation, connexion,
          tunnel de réservation, espace client et pages légales.
        </p>
        <p>
          Ce résultat ne vaut pas conformité, et la section suivante dit
          pourquoi : un test automatisé ne couvre qu&apos;une partie des
          critères.
        </p>
      </SectionLegale>

      <SectionLegale id="non-conformites" titre="Contenus non accessibles">
        <h3 className="font-heading text-base font-bold text-foreground">
          Non-conformités
        </h3>
        <ul className="list-inside list-disc space-y-2">
          {NON_CONFORMITES.map((nonConformite) => (
            <li
              key={nonConformite.titre}
              data-critere={nonConformite.critere ?? undefined}
            >
              <strong className="text-foreground">
                {nonConformite.titre}
                {nonConformite.critere ? ` (${nonConformite.critere})` : null}
              </strong>{" "}
              : {nonConformite.detail}
            </li>
          ))}
        </ul>

        <h3 className="mt-4 font-heading text-base font-bold text-foreground">
          Critères non évalués par un outil automatique
        </h3>
        <p>
          Les points suivants ont été vérifiés à la main, écran par écran, mais
          aucun outil du projet ne les mesure. Ils n&apos;ont donc pas le même
          degré de preuve que le reste.
        </p>
        <ul className="list-inside list-disc space-y-1">
          {/* ⚠️ Disait « sur tous les éléments interactifs », sans borne. Non
              qualifiée, la phrase se lit comme une affirmation sur le produit
              entier, et elle est fausse à ce titre : le champ de montant de la
              modale de clôture, dans l'espace technicien, n'a ni limite ni
              halo au focus clavier (mesuré, agent testeur T2). Bornée au
              périmètre, elle redevient vraie et le reste même si l'espace
              technicien dérive. */}
          <li>
            La visibilité du focus au clavier (WCAG 2.4.7) : un halo contrasté
            est posé sur les éléments interactifs du périmètre de cette
            déclaration.
          </li>
          <li>
            Le contraste des textes sur les fonds colorés du parcours de
            réservation.
          </li>
          <li>
            Le parcours complet avec un lecteur d&apos;écran, qui n&apos;a pas
            été conduit sur cette version.
          </li>
        </ul>

        <h3 className="mt-4 font-heading text-base font-bold text-foreground">
          Hors périmètre
        </h3>
        {/* 🐛 Affirmait qu'un outil de tracé de zones « n'est pas utilisable au
            clavier » alors qu'il n'existe pas au HEAD courant (agent testeur,
            B8) : seule la page de paramètres société est livrée côté
            administration. Une déclaration ne décrit pas un artefact non
            écrit. */}
        {/* ⚠️ L'espace technicien a été AJOUTÉ ici le 2026-11-12. Il n'était
            nommé nulle part : ni dans le périmètre, ni hors de lui, et un
            lecteur ne pouvait pas savoir s'il était couvert. Le motif qui
            excluait déjà l'administration, « réservé à l'exploitant », vaut à
            l'identique pour un outil de travail du technicien salarié. Relevé
            par l'agent testeur (T2) sur un champ de la modale de clôture sans
            limite ni halo de focus, mesuré au navigateur. Dans un document
            opposable, une zone grise coûte plus cher qu'une exclusion
            assumée. */}
        <p>
          L&apos;espace d&apos;administration et l&apos;espace technicien,
          réservés à l&apos;exploitant, ne sont pas couverts par cette
          déclaration et n&apos;ont fait l&apos;objet d&apos;aucune évaluation.
        </p>
      </SectionLegale>

      <SectionLegale id="retour" titre="Retour d'information et contact">
        <p>
          Si vous n&apos;arrivez pas à accéder à un contenu ou à un service,
          écrivez-nous : nous vous indiquerons une alternative et nous
          traiterons le point.
        </p>
        {societe.email ? (
          <p>
            Email :{" "}
            <a
              className="text-primary underline"
              href={`mailto:${societe.email}`}
            >
              {societe.email}
            </a>
          </p>
        ) : null}
        {societe.telephone ? <p>Téléphone : {societe.telephone}</p> : null}
        {societe.adresse ? <p>Adresse : {societe.adresse}</p> : null}
      </SectionLegale>

      <SectionLegale id="recours" titre="Voies de recours">
        <p>
          Si vous constatez un défaut d&apos;accessibilité vous empêchant
          d&apos;accéder à un contenu ou à une fonctionnalité du site, que vous
          nous le signalez et que vous ne parvenez pas à obtenir de réponse,
          vous êtes en droit de faire parvenir vos doléances ou une demande de
          saisine au Défenseur des droits.
        </p>
        <p>Plusieurs moyens sont à votre disposition :</p>
        <ul className="list-inside list-disc space-y-1">
          <li>écrire un message au Défenseur des droits ;</li>
          <li>
            contacter le délégué du Défenseur des droits de votre département ;
          </li>
          <li>
            envoyer un courrier par la poste, sans affranchissement, à Défenseur
            des droits, libre réponse 71120, 75342 Paris Cedex 07.
          </li>
        </ul>
      </SectionLegale>
    </PageLegale>
  );
}

/// La date de la déclaration est celle de l'**évaluation**, pas celle du rendu
/// ni celle du merge : un `new Date()` la ferait glisser toute seule et
/// affirmerait que la conformité a été réévaluée un jour où personne n'a rien
/// mesuré. Si cette PR est mergée un autre jour, cette date ne bouge pas.
///
/// Portée au 2026-11-10, jour où la non-conformité de contraste des champs a
/// été remesurée et retirée. **Une seule date**, comme le prescrit PLAN S4
/// §2.3 : le format officiel distingue en principe l'établissement d'une
/// déclaration de ses mises à jour, et cette question rejoint le point ouvert
/// que T-V3-12 porte déjà sur les rubriques manquantes du format.
const DATE_DECLARATION = "10 novembre 2026";

/// Les non-conformités déclarées, en **donnée** et non en balisage.
///
/// Chaque entrée porte l'identifiant du critère qu'elle met en défaut, rendu à
/// l'écran et exposé en `data-critere`. C'est cet attribut qu'interroge
/// `tests/e2e/pages-legales.spec.ts` pour vérifier que la page déclare
/// exactement ce que la mesure trouve.
///
/// ⚠️ L'oracle cherchait auparavant un **libellé** dans la prose. L'agent
/// testeur a montré par injection que deux reformulations le contournaient
/// (« zones de saisie », « champs du formulaire de connexion »), dans un sens
/// comme dans l'autre : une non-conformité réelle redéclarée avec d'autres
/// mots l'aurait fait rougir à tort. Un document opposable ne peut pas être
/// gardé par une devinette sur sa propre prose.
///
/// `critere: null` quand aucun critère n'a été déterminé. La valeur ne
/// s'invente pas ici : un numéro de critère faux dans une déclaration de
/// conformité est pire qu'un numéro absent.
const NON_CONFORMITES = [
  {
    critere: null,
    titre: "Fonctionnalités dépendantes de JavaScript",
    detail:
      "la navigation sur petit écran et le menu qui contient la déconnexion " +
      "s'ouvrent par un composant interactif. Sans JavaScript, ces deux " +
      "commandes ne s'ouvrent pas. Toutes les pages restent atteignables et " +
      "lisibles.",
  },
] as const;

const SOMMAIRE = [
  { id: "engagement", label: "Engagement" },
  { id: "conformite", label: "État de conformité" },
  { id: "tests", label: "Résultats des tests" },
  { id: "non-conformites", label: "Contenus non accessibles" },
  { id: "retour", label: "Retour d'information" },
  { id: "recours", label: "Voies de recours" },
] as const;
