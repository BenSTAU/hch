#!/bin/sh
# Désarme la sentinelle du testeur : hook SubagentStop.
# Pendant du hook d'armement, voir `testeur-sentinel-arm.sh` pour le motif.
#
# POURQUOI SubagentStop, ET POURQUOI PLUS PostToolUse
#
# La version précédente écoutait `PostToolUse` sur l'appel d'agent. Le testeur
# part désormais en asynchrone : l'outil rend la main en une seconde
# (`"status":"async_launched"`), et ce hook désarmait AVANT le premier appel du
# testeur. Toute sa passe du 2026-11-10 s'est faite garde retiré (PR #59) ;
# mesuré sur payloads réels le 2026-12-07 (T-B1-09).
#
# `SubagentStop` tombe à la fin réelle de l'agent. En août, il ne disait pas
# QUEL agent finissait, et un désarmement inconditionnel laissait n'importe quel
# autre sous-agent désarmer le garde en plein vol. Il porte maintenant
# `agent_type` : ce qui a armé (le testeur) est ce qui désarme, et rien d'autre.
#
# Si ce hook ne tourne pas, la sentinelle RESTE et le garde continue de
# mordre : fail-closed, pénible mais visible.

cd "$(dirname "$0")/../.." || exit 0

payload=$(cat)

# Lecture du JSON par Node, pas par motif : `background_tasks` liste
# l'agent_type de TOUS les agents en cours, et un motif qui prendrait la
# première ou la dernière occurrence dépendrait de l'ordre des clés, qui
# n'est pas un contrat. Seuls les champs de premier niveau comptent. Node ne
# coûte qu'ici, à la fin d'un agent, jamais sur les appels d'outil.
# Payload illisible ou Node absent : rien n'est retiré, fail-closed.
if printf "%s" "$payload" | node -e '
  let d = "";
  process.stdin.on("data", (c) => (d += c));
  process.stdin.on("end", () => {
    const p = JSON.parse(d);
    process.exit(p.hook_event_name === "SubagentStop" && p.agent_type === "testeur" ? 0 : 1);
  });' 2>/dev/null; then
  rm -f .claude/.testeur-actif 2>/dev/null
fi

exit 0
