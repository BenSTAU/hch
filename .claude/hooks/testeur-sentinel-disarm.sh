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

# Première occurrence, pas la dernière : `background_tasks` liste l'agent_type
# de TOUS les agents en cours. La fin d'un autre agent pendant la passe porte
# donc "testeur" plus loin dans son payload.
first() {
  printf '%s' "$payload" \
    | grep -o '"'"$1"'"[[:space:]]*:[[:space:]]*"[^"]*"' \
    | head -n 1 \
    | sed 's/^.*:[[:space:]]*"//; s/"$//'
}

if [ "$(first hook_event_name)" = "SubagentStop" ] &&
  [ "$(first agent_type)" = "testeur" ]; then
  rm -f .claude/.testeur-actif 2>/dev/null
fi

exit 0
