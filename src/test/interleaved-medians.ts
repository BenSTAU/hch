/// Médianes de durée de plusieurs chemins, mesurés ENTRELACÉS : A, B, C, A,
/// B, C… et non en blocs successifs.
///
/// Deux blocs successifs voient deux charges de machine différentes. Au
/// pre-push, `typecheck` tourne à côté de la suite, et Vitest fait tourner les
/// autres fichiers sur les autres cœurs : un second bloc mesuré pendant un pic
/// sortait à ~2×, exactement l'écart qu'un second hachage produit
/// (`expected 1.98 to be less than 1.8`, 2026-11-09). L'entrelacement expose
/// chaque chemin à la même charge ; les seuils des tests ne bougent pas.
///
/// Chaque chemin pose lui-même ses mocks avant de s'exécuter : ils sont
/// rejoués à chaque tour. La médiane écarte un hoquet du ramasse-miettes, que
/// la moyenne emporterait.
export async function interleavedMedians(
  paths: ReadonlyArray<() => Promise<unknown>>,
  rounds = 7,
): Promise<number[]> {
  const durations: number[][] = paths.map(() => []);
  for (let round = 0; round < rounds; round += 1) {
    for (const [index, run] of paths.entries()) {
      const start = performance.now();
      await run();
      durations[index]!.push(performance.now() - start);
    }
  }
  return durations.map((series) => {
    const sorted = [...series].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)]!;
  });
}
