import { setTimeout as attendre } from "node:timers/promises";

import type { Prisma, PrismaClient } from "@prisma/client";

/// Fait attendre une écriture sur le verrou de ligne d'une transaction
/// concurrente, puis commite celle-ci : le second cas de la réévaluation du
/// `WHERE` en `READ COMMITTED` (cf. flux-catalogue-forfaits).
///
/// Déterministe, sans `sleep` : l'attente de B est OBSERVÉE dans
/// `pg_blocking_pids` avant que A ne commite. Sans cette preuve, un B lent à
/// démarrer passerait après le commit et le test éprouverait l'autre cas
/// (instantané pris après le commit) en croyant éprouver celui-ci.
///
/// `ecritureObservee` doit lire la ligne avant de l'écrire : sa lecture voit la
/// version commitée, et seule son écriture bloque.
export async function ecrireSousVerrouConcurrent<T>(
  db: PrismaClient,
  ecrireSansCommettre: (tx: Prisma.TransactionClient) => Promise<unknown>,
  ecritureObservee: () => Promise<T>,
): Promise<T> {
  let liberer: () => void = () => undefined;
  const porte = new Promise<void>((resolve) => {
    liberer = resolve;
  });
  let signalerPid: (pid: number) => void = () => undefined;
  const pidConcurrent = new Promise<number>((resolve) => {
    signalerPid = resolve;
  });

  const concurrente = db.$transaction(
    async (tx) => {
      await ecrireSansCommettre(tx);
      const [ligne] = await tx.$queryRaw<{ pid: number }[]>`
        SELECT pg_backend_pid() AS pid
      `;
      signalerPid(ligne!.pid);
      await porte;
    },
    { maxWait: 5_000, timeout: 20_000 },
  );

  // Si la transaction concurrente échoue avant d'avoir posé son verrou, on le
  // sait ici au lieu d'attendre un pid qui ne viendra pas.
  const echecPrecoce = concurrente.then(() => {
    throw new Error("la transaction concurrente a rendu avant son verrou");
  });
  echecPrecoce.catch(() => undefined);
  const pid = await Promise.race([pidConcurrent, echecPrecoce]);

  const observee = ecritureObservee();
  // Un rejet avant le `await` final ne doit pas sortir en rejet non géré.
  observee.catch(() => undefined);

  try {
    const echeance = Date.now() + 10_000;
    for (;;) {
      const [etat] = await db.$queryRaw<{ attend: boolean }[]>`
        SELECT EXISTS (
          SELECT 1 FROM pg_stat_activity
          WHERE ${pid}::int = ANY (pg_blocking_pids(pid))
        ) AS attend
      `;
      if (etat?.attend) break;
      if (Date.now() > echeance) {
        throw new Error(
          "l'écriture observée n'a jamais attendu le verrou de la transaction " +
            "concurrente : le cas éprouvé ne serait pas celui du verrou",
        );
      }
      await attendre(20);
    }
  } finally {
    liberer();
    await concurrente;
  }

  return observee;
}
