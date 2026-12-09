"use client";

import { useState, useTransition } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { changerActiviteUtilisateurAction } from "@/lib/actions/users/changer-activite-utilisateur";

/// Désactivation et réactivation - `US-UTILISATEUR-SUPPRIMER` : « When je le
/// désactive ET JE CONFIRME ». `AlertDialog` comme pour le démarrage d'une
/// intervention : focus initial sur le refus, échappement sans rien envoyer.
///
/// Le succès redirige côté serveur vers la liste ; un refus (gardes, fiche
/// périmée) s'annonce ici, la boîte refermée.
export function UserActivity({
  id,
  version,
  actif,
  nom,
}: {
  id: string;
  version: string;
  actif: boolean;
  nom: string;
}) {
  const [enCours, envoyer] = useTransition();
  const [ouvert, setOuvert] = useState(false);
  const [erreur, setErreur] = useState<string | undefined>();

  const verbe = actif ? "Désactiver" : "Réactiver";

  function confirmer() {
    envoyer(async () => {
      const resultat = await changerActiviteUtilisateurAction({
        id,
        version,
        actif: !actif,
      });
      const message = resultat?.data?.error ?? resultat?.serverError;
      setOuvert(false);
      setErreur(message);
    });
  }

  return (
    <section
      aria-labelledby="activite-titre"
      className="flex max-w-xl flex-col gap-3"
    >
      <h2 id="activite-titre" className="font-heading text-xl font-bold">
        Accès au compte
      </h2>
      <p className="text-sm text-muted-foreground">
        {actif
          ? "Désactiver ferme l'accès dès la page suivante, sans rien effacer : interventions et paiements restent intacts. Le compte peut être réactivé."
          : "Ce compte est désactivé. Le réactiver lui rend ses accès à sa prochaine connexion."}
      </p>

      <p role="alert" className="text-sm text-destructive empty:hidden">
        {erreur ?? ""}
      </p>

      <AlertDialog open={ouvert} onOpenChange={setOuvert}>
        <AlertDialogTrigger asChild>
          <Button
            type="button"
            variant={actif ? "destructive" : "default"}
            className="self-start"
          >
            {verbe} le compte
          </Button>
        </AlertDialogTrigger>

        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {verbe} le compte de {nom} ?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {actif
                ? "Ses sessions ouvertes sont fermées et il ne pourra plus se connecter. Ses données sont conservées."
                : "Il pourra de nouveau se connecter avec son mot de passe."}
            </AlertDialogDescription>
          </AlertDialogHeader>

          <AlertDialogFooter>
            <AlertDialogCancel disabled={enCours}>Annuler</AlertDialogCancel>
            {/* `preventDefault` : la fermeture attend la réponse, comme pour
                `BoutonDemarrer`. */}
            <AlertDialogAction
              disabled={enCours}
              onClick={(evenement) => {
                evenement.preventDefault();
                confirmer();
              }}
            >
              {enCours ? "Enregistrement..." : verbe}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
