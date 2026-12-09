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
    expect(`${email.subject}${email.text}${email.html}`).not.toMatch(/[–—]/);
  });
});
