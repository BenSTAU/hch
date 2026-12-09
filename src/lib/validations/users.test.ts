// @vitest-environment node
//
// Schémas de l'écran « Utilisateurs » (T-B1-05). L'écran ne produit pas toutes
// ces formes : ce qui est protégé, c'est l'appel direct d'une Server Action,
// endpoint POST public (ADR-006 v2).
import { describe, expect, it } from "vitest";

import {
  activiteUtilisateurSchema,
  inviterUtilisateurSchema,
  lireListeUtilisateurs,
  lireTriClients,
  modifierClientSchema,
  modifierUtilisateurSchema,
} from "./users";

const UUID = "11111111-1111-4111-8111-111111111111";

const INVITATION = {
  firstname: "Inès",
  lastname: "Garnier",
  email: "Ines.Garnier@Exemple.fr",
  roles: ["ROLE_TECH"],
};

function messages(resultat: { success: boolean; error?: unknown }): string[] {
  if (resultat.success) return [];
  const erreur = resultat.error as { issues: { message: string }[] };
  return erreur.issues.map((issue) => issue.message);
}

describe("inviterUtilisateurSchema", () => {
  it("normalise l'email en minuscules", () => {
    const analyse = inviterUtilisateurSchema.parse(INVITATION);
    expect(analyse.email).toBe("ines.garnier@exemple.fr");
  });

  it("refuse un email au format invalide avec le message de la SPEC", () => {
    const resultat = inviterUtilisateurSchema.safeParse({
      ...INVITATION,
      email: "pas-un-email",
    });
    expect(messages(resultat)).toContain("Email invalide");
  });

  it("exige au moins un rôle", () => {
    const resultat = inviterUtilisateurSchema.safeParse({
      ...INVITATION,
      roles: [],
    });
    expect(messages(resultat)).toContain("Au moins un rôle est requis");
  });

  it("refuse un rôle hors des trois de la v1", () => {
    // `hasRole` compare exactement : un `ROLE_SUPERADMIN` écrit en base ne
    // donnerait rien, mais un `role_admin` ou un `ROLE_ADMIN ` ouvrirait la
    // porte à une comparaison relâchée demain. Rien d'autre ne s'écrit.
    for (const role of ["ROLE_SUPERADMIN", "role_admin", "ROLE_ADMIN "]) {
      expect(
        inviterUtilisateurSchema.safeParse({ ...INVITATION, roles: [role] })
          .success,
      ).toBe(false);
    }
  });

  it("dédoublonne et ordonne les rôles", () => {
    // La forme canonique est celle du jeton de version et de l'audit : deux
    // ordres de cases cochées ne doivent pas faire deux états.
    const analyse = inviterUtilisateurSchema.parse({
      ...INVITATION,
      roles: ["ROLE_TECH", "ROLE_ADMIN", "ROLE_TECH"],
    });
    expect(analyse.roles).toEqual(["ROLE_ADMIN", "ROLE_TECH"]);
  });

  it("exige prénom et nom, après retrait des blancs", () => {
    const resultat = inviterUtilisateurSchema.safeParse({
      ...INVITATION,
      firstname: "   ",
      lastname: "",
    });
    expect(resultat.success).toBe(false);
  });

  it("ne transporte ni mot de passe, ni statut, ni identifiant", () => {
    // L'invité choisit son mot de passe ; le compte naît inactif ; l'id est un
    // UUID tiré par la base. Rien de cela ne se choisit depuis l'écran.
    const analyse = inviterUtilisateurSchema.parse({
      ...INVITATION,
      password: "choisi-par-l-admin",
      isActive: true,
      id: UUID,
    });
    expect(Object.keys(analyse).sort()).toEqual([
      "email",
      "firstname",
      "lastname",
      "roles",
    ]);
  });
});

describe("modifierUtilisateurSchema", () => {
  const FICHE = {
    id: UUID,
    version: "jeton",
    firstname: "Inès",
    lastname: "Garnier",
    phone: "06 12 34 56 78",
    roles: ["ROLE_TECH", "ROLE_CLIENT"],
  };

  it("normalise le téléphone au format de l'inscription", () => {
    expect(modifierUtilisateurSchema.parse(FICHE).phone).toBe("+33612345678");
  });

  it("vide le téléphone en NULL, pas en chaîne vide", () => {
    // Le CHECK E.164 refuse `""` ; NULL est l'état « pas de téléphone ».
    expect(modifierUtilisateurSchema.parse({ ...FICHE, phone: "" }).phone).toBe(
      null,
    );
  });

  it("refuse un téléphone invalide", () => {
    expect(
      modifierUtilisateurSchema.safeParse({ ...FICHE, phone: "12" }).success,
    ).toBe(false);
  });

  it("ne transporte PAS l'email", () => {
    // `US-UTILISATEUR-MODIFIER` §Contexte : l'email n'est pas modifiable par
    // l'admin. Un email glissé dans la charge utile tombe au parsing.
    const analyse = modifierUtilisateurSchema.parse({
      ...FICHE,
      email: "autre@exemple.fr",
    });
    expect(analyse).not.toHaveProperty("email");
  });

  it("ne transporte pas le statut actif, qui a sa propre action", () => {
    const analyse = modifierUtilisateurSchema.parse({
      ...FICHE,
      isActive: false,
    });
    expect(analyse).not.toHaveProperty("isActive");
  });

  it("refuse un identifiant qui n'est pas un UUID", () => {
    expect(
      modifierUtilisateurSchema.safeParse({ ...FICHE, id: "1" }).success,
    ).toBe(false);
  });

  it("exige au moins un rôle", () => {
    const resultat = modifierUtilisateurSchema.safeParse({
      ...FICHE,
      roles: [],
    });
    expect(messages(resultat)).toContain("Au moins un rôle est requis");
  });
});

describe("activiteUtilisateurSchema", () => {
  it("transporte l'identifiant, le jeton et l'état voulu", () => {
    expect(
      activiteUtilisateurSchema.parse({ id: UUID, version: "j", actif: false }),
    ).toEqual({ id: UUID, version: "j", actif: false });
  });

  it("refuse un état qui n'est pas un booléen", () => {
    expect(
      activiteUtilisateurSchema.safeParse({
        id: UUID,
        version: "j",
        actif: "false",
      }).success,
    ).toBe(false);
  });
});

describe("lireListeUtilisateurs", () => {
  it("retombe au défaut sur des valeurs illisibles", () => {
    expect(
      lireListeUtilisateurs({ role: "superadmins", page: "-3", q: undefined }),
    ).toEqual({ role: "tous", page: 1, recherche: "" });
  });

  it("lit les quatre filtres de rôle de la SPEC", () => {
    for (const role of ["tous", "clients", "techniciens", "administrateurs"]) {
      expect(lireListeUtilisateurs({ role }).role).toBe(role);
    }
  });

  it("borne et nettoie la recherche", () => {
    const lu = lireListeUtilisateurs({ q: `  ${"a".repeat(500)}  ` });
    expect(lu.recherche.length).toBeLessThanOrEqual(180);
    expect(lu.recherche.startsWith("a")).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Filtre « Clients » et fiche client - `US-CLIENT-LISTER`, `US-CLIENT-MODIFIER`
// (T-B1-06).
// ─────────────────────────────────────────────────────────────────────────

describe("modifierClientSchema", () => {
  const FICHE = {
    id: UUID,
    version: "jeton",
    firstname: "Inès",
    lastname: "Garnier",
    phone: "06 12 34 56 78",
  };

  it("normalise le téléphone au format de l'inscription", () => {
    expect(modifierClientSchema.parse(FICHE).phone).toBe("+33612345678");
  });

  it("vide le téléphone en NULL", () => {
    expect(modifierClientSchema.parse({ ...FICHE, phone: "  " }).phone).toBe(
      null,
    );
  });

  it("rend les messages de l'inscription", () => {
    // `US-CLIENT-MODIFIER` §Cas d'erreur : « les mêmes messages qu'à
    // l'inscription ».
    const resultat = modifierClientSchema.safeParse({
      ...FICHE,
      firstname: " ",
      phone: "12",
    });
    expect(messages(resultat)).toEqual([
      "Ce champ est requis",
      "Téléphone invalide (exemple : 06 12 34 56 78)",
    ]);
  });

  it("ne transporte ni les rôles, ni l'email, ni le statut", () => {
    // La fiche client ne modifie « ni l'email ni les rôles » (§Contexte) :
    // l'interdit tient au schéma, pas à l'absence des cases à l'écran.
    const analyse = modifierClientSchema.parse({
      ...FICHE,
      roles: ["ROLE_ADMIN"],
      email: "autre@exemple.fr",
      isActive: false,
    });
    expect(Object.keys(analyse).sort()).toEqual([
      "firstname",
      "id",
      "lastname",
      "phone",
      "version",
    ]);
  });

  it("refuse un identifiant qui n'est pas un UUID", () => {
    expect(modifierClientSchema.safeParse({ ...FICHE, id: "1" }).success).toBe(
      false,
    );
  });
});

describe("lireTriClients", () => {
  it("trie par nom croissant par défaut", () => {
    expect(lireTriClients({})).toEqual({ tri: "nom", sens: "asc" });
  });

  it("lit les deux tris de la SPEC dans les deux sens", () => {
    expect(lireTriClients({ tri: "inscription", sens: "desc" })).toEqual({
      tri: "inscription",
      sens: "desc",
    });
    expect(lireTriClients({ tri: "nom", sens: "desc" })).toEqual({
      tri: "nom",
      sens: "desc",
    });
  });

  it("retombe au défaut sur un tri ou un sens inconnu", () => {
    // Un tri inconnu passé à Prisma serait une injection de clé (patron,
    // pièce « Tri de colonne »).
    expect(lireTriClients({ tri: "email", sens: "haut" })).toEqual({
      tri: "nom",
      sens: "asc",
    });
    expect(lireTriClients({ tri: "__proto__" }).tri).toBe("nom");
  });
});
