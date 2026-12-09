// @vitest-environment node
//
// Email de réinitialisation, `US-COMPTE-MOT-DE-PASSE-OUBLIE` (ADR-017
// §Périmètre). Ce que la SPEC contraint : le lien porte le jeton EN CLAIR
// (amendée le 2026-11-09), et il vaut une heure.
import { beforeEach, describe, expect, it, vi } from "vitest";

const sendEmail = vi.fn();
vi.mock("./transport", () => ({ sendEmail }));

const serverEnv = vi.fn();
vi.mock("@/lib/env", () => ({ serverEnv }));

const { reinitialisationUrl, sendPasswordResetEmail } =
  await import("./reinitialisation");

const JETON = "aaaabbbbccccddddeeeeffffgggghhhhiiiijjjjkkk";

beforeEach(() => {
  vi.clearAllMocks();
  serverEnv.mockReturnValue({
    appUrl: "https://hch.glanford.eu/",
    mail: { transport: "noop" as const },
  });
  sendEmail.mockResolvedValue(undefined);
});

describe("reinitialisationUrl", () => {
  it("mène à l'écran de réinitialisation, en URL absolue, sans double barre oblique", () => {
    expect(reinitialisationUrl(JETON)).toBe(
      `https://hch.glanford.eu/reinitialiser-mot-de-passe?token=${JETON}`,
    );
  });
});

describe("sendPasswordResetEmail", () => {
  async function envoyer() {
    await sendPasswordResetEmail({
      to: "camille@example.test",
      firstname: "Camille",
      token: JETON,
    });
    return sendEmail.mock.calls[0]![0] as {
      to: string;
      subject: string;
      text: string;
      html: string;
    };
  }

  it("part à l'adresse du compte", async () => {
    expect((await envoyer()).to).toBe("camille@example.test");
  });

  it("porte le lien avec le jeton en clair, en texte et en HTML", async () => {
    const email = await envoyer();
    const lien = `https://hch.glanford.eu/reinitialiser-mot-de-passe?token=${JETON}`;

    expect(email.text).toContain(lien);
    expect(email.html).toContain(`href="${lien}"`);
  });

  it("annonce la durée de validité d'une heure", async () => {
    expect((await envoyer()).text).toContain("1 heure");
  });

  it("dit quoi faire si la demande n'est pas de soi", async () => {
    expect((await envoyer()).text).toContain(
      "Si vous n'êtes pas à l'origine de cette demande",
    );
  });

  it("échappe le prénom dans le HTML", async () => {
    await sendPasswordResetEmail({
      to: "camille@example.test",
      firstname: "<b>Camille</b>",
      token: JETON,
    });
    const email = sendEmail.mock.calls[0]![0] as { html: string };

    expect(email.html).toContain("&lt;b&gt;Camille&lt;/b&gt;");
    expect(email.html).not.toContain("<b>Camille</b>");
  });

  it("n'écrit aucun tiret cadratin ni demi-cadratin", async () => {
    const email = await envoyer();

    expect(`${email.subject} ${email.text} ${email.html}`).not.toMatch(
      /[\u2013\u2014]/,
    );
  });
});
