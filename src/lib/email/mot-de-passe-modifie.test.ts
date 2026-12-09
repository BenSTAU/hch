// @vitest-environment node
//
// Notification « Votre mot de passe a été modifié »,
// `US-COMPTE-MOT-DE-PASSE-OUBLIE` §Cas nominal : « si ce n'est pas vous,
// contactez immédiatement l'administrateur ».
//
// Le contact est celui que l'administrateur tient à jour dans `app_settings`
// (`company.email`, `company.phone`), et non une réponse à l'email, qui
// partirait vers l'adresse d'envoi (plan validé de T-V3-05, point 10). Les deux
// valeurs sont facultatives : l'email dit ce qui existe.
import { beforeEach, describe, expect, it, vi } from "vitest";

const sendEmail = vi.fn();
vi.mock("./transport", () => ({ sendEmail }));

const lireContactSociete = vi.fn();
vi.mock("@/lib/db/queries/parametres", () => ({
  lireContactSociete: () => lireContactSociete(),
}));

const { sendPasswordChangedEmail } = await import("./mot-de-passe-modifie");

type Envoye = { to: string; subject: string; text: string; html: string };

async function envoyer(): Promise<Envoye> {
  await sendPasswordChangedEmail({
    to: "camille@example.test",
    firstname: "Camille",
  });
  return sendEmail.mock.calls[0]![0] as Envoye;
}

beforeEach(() => {
  vi.clearAllMocks();
  sendEmail.mockResolvedValue(undefined);
  lireContactSociete.mockResolvedValue({
    telephone: "+33478000000",
    email: "contact@lecyclelyonnais.example",
  });
});

describe("sendPasswordChangedEmail", () => {
  it("part à l'adresse du compte, avec un sujet qui dit ce qui s'est passé", async () => {
    const email = await envoyer();

    expect(email.to).toBe("camille@example.test");
    expect(email.subject).toBe("Votre mot de passe a été modifié");
  });

  it("dit de contacter l'administrateur si ce n'est pas soi, avec ses deux coordonnées", async () => {
    const email = await envoyer();

    expect(email.text).toContain("Si ce n'est pas vous");
    expect(email.text).toContain("contact@lecyclelyonnais.example");
    expect(email.text).toContain("+33478000000");
    expect(email.html).toContain("contact@lecyclelyonnais.example");
  });

  it("ne donne que la coordonnée renseignée", async () => {
    lireContactSociete.mockResolvedValue({
      telephone: null,
      email: "contact@lecyclelyonnais.example",
    });

    const email = await envoyer();

    expect(email.text).toContain("contact@lecyclelyonnais.example");
    expect(email.text).not.toContain("null");
    expect(email.text).not.toMatch(/téléphone/i);
  });

  it("garde la consigne sans coordonnées quand aucune n'est renseignée", async () => {
    lireContactSociete.mockResolvedValue({ telephone: null, email: null });

    const email = await envoyer();

    expect(email.text).toContain(
      "contactez immédiatement l'administrateur de HomeCycl'Home",
    );
    expect(email.text).not.toContain("null");
  });

  it("n'invite pas à répondre au message", async () => {
    // La réponse partirait vers l'adresse d'envoi (`transport.ts`), qui n'est
    // pas celle que l'administrateur surveille.
    expect((await envoyer()).text).not.toMatch(/répondez/i);
  });

  it("échappe le prénom et les coordonnées dans le HTML", async () => {
    lireContactSociete.mockResolvedValue({
      telephone: null,
      email: "<i>x</i>@example.test",
    });
    await sendPasswordChangedEmail({
      to: "camille@example.test",
      firstname: "<b>Camille</b>",
    });
    const email = sendEmail.mock.calls[0]![0] as Envoye;

    expect(email.html).not.toContain("<b>Camille</b>");
    expect(email.html).not.toContain("<i>x</i>");
  });

  it("n'écrit aucun tiret cadratin ni demi-cadratin", async () => {
    const email = await envoyer();

    expect(`${email.subject} ${email.text} ${email.html}`).not.toMatch(
      /[\u2013\u2014]/,
    );
  });
});
