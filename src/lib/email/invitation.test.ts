// @vitest-environment node
//
// Email d'invitation, `US-UTILISATEUR-AJOUTER` (ADR-017 §Périmètre, « Invitation
// utilisateur »). Ce que la SPEC contraint : un lien de définition du mot de
// passe qui active le compte, porteur du jeton en clair, valable 24 h.
import { beforeEach, describe, expect, it, vi } from "vitest";

const sendEmail = vi.fn();
vi.mock("./transport", () => ({ sendEmail }));

const serverEnv = vi.fn();
vi.mock("@/lib/env", () => ({ serverEnv }));

const { invitationUrl, sendInvitationEmail } = await import("./invitation");
const { CHEMIN_INVITATION } = await import("@/lib/routes");

const JETON = "aaaabbbbccccddddeeeeffffgggghhhhiiiijjjjkkk";

beforeEach(() => {
  vi.clearAllMocks();
  serverEnv.mockReturnValue({
    appUrl: "https://hch.glanford.eu/",
    mail: { transport: "noop" as const },
  });
  sendEmail.mockResolvedValue(undefined);
});

describe("invitationUrl", () => {
  it("mène à l'écran d'invitation, en URL absolue, sans double barre oblique", () => {
    expect(invitationUrl(JETON)).toBe(
      `https://hch.glanford.eu/invitation?token=${JETON}`,
    );
  });

  // Ajout de l'agent testeur : le chemin était épinglé en littéral des deux
  // côtés (ici et dans `invitation.ts`), donc la correspondance entre le lien
  // de l'email et la route tenait par convention. Un renommage de l'écran et
  // de `CHEMIN_INVITATION` laisserait ce fichier vert et l'email en 404 - rien
  // d'autre ne relie les deux, le jeton ne vivant que dans cette URL.
  it("part du chemin déclaré de l'écran, pas d'un littéral parallèle", () => {
    expect(invitationUrl(JETON)).toBe(
      `https://hch.glanford.eu${CHEMIN_INVITATION}?token=${JETON}`,
    );
  });

  it("encode un jeton qui porterait un caractère de query string", () => {
    // `base64url` ne produit ni `+`, ni `/`, ni `=` - mais c'est une propriété
    // du générateur, pas de cette fonction, et le jour où elle changerait le
    // lien se couperait en silence au premier `&`.
    expect(invitationUrl("a&b=c")).toBe(
      `https://hch.glanford.eu${CHEMIN_INVITATION}?token=a%26b%3Dc`,
    );
  });
});

describe("sendInvitationEmail", () => {
  async function envoyer(firstname = "Inès") {
    await sendInvitationEmail({
      to: "ines@example.test",
      firstname,
      token: JETON,
    });
    return sendEmail.mock.calls[0]![0] as {
      to: string;
      subject: string;
      text: string;
      html: string;
    };
  }

  it("part à l'adresse invitée", async () => {
    expect((await envoyer()).to).toBe("ines@example.test");
  });

  it("porte le lien avec le jeton en clair, en texte et en HTML", async () => {
    const email = await envoyer();
    const lien = `https://hch.glanford.eu/invitation?token=${JETON}`;

    expect(email.text).toContain(lien);
    expect(email.html).toContain(`href="${lien}"`);
  });

  it("annonce la durée de validité de 24 heures", async () => {
    expect((await envoyer()).text).toContain("24 heures");
  });

  it("échappe le prénom dans le HTML", async () => {
    // Saisi par un administrateur, mais rien ne garantit qu'il soit inoffensif.
    const email = await envoyer('<img src=x onerror="x">');
    expect(email.html).not.toContain("<img");
    expect(email.html).toContain("&lt;img");
  });

  it("n'écrit ni tiret cadratin ni demi-cadratin", async () => {
    const email = await envoyer();
    // Par leurs points de code : le dépôt ne porte aucun tiret cadratin, même
    // dans un test, et le lint réécrit un échappement de regex en littéral.
    const tirets = String.fromCodePoint(0x2013, 0x2014);
    const texte = `${email.subject}${email.text}${email.html}`;
    expect([...texte].filter((car) => tirets.includes(car))).toEqual([]);
  });
});
