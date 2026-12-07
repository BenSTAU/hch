#!/bin/sh
# Arme la sentinelle du testeur : hook PreToolUse sur `Task`/`Agent`.
#
# La sentinelle est la FENÊTRE du garde : levée du lancement du testeur à sa
# fin, elle retient le fil principal et les autres agents pendant la passe
# (CLAUDE.md §Workflow, étape 6 : « tu n'écris rien pendant qu'il travaille »).
# Depuis que le testeur part en asynchrone, le fil principal reprend la main
# aussitôt : la fenêtre est ce qui l'empêche d'écrire pendant la vérification.
# Le testeur lui-même est filtré par son identité (`agent_type`), voir
# `testeur-write-guard.sh`.
#
# Personne n'arme à la main, et le testeur ne peut pas désarmer : `rm` n'est
# pas sur sa liste blanche Bash, PowerShell lui est refusé, et le garde lui
# refuse toute écriture dans `.claude/`.
#
# Limite assumée : la sentinelle est un booléen. Deux testeurs en parallèle et
# la fin du premier désarme la fenêtre du second (leur identité reste filtrée).

cd "$(dirname "$0")/../.." || exit 2

payload=$(cat)

field() {
  printf '%s' "$payload" \
    | sed -n 's/.*"'"$1"'"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' \
    | head -n 1
}

# `Task` ET `Agent` : le nom de l'outil d'invocation de sous-agent a changé
# entre deux versions du harnais. Constaté en T-J0-04, la première version
# n'écoutait que `Task` et n'a jamais armé.
tool=$(field tool_name)
if { [ "$tool" = "Task" ] || [ "$tool" = "Agent" ]; } &&
  [ "$(field subagent_type)" = "testeur" ]; then
  mkdir -p .claude 2>/dev/null
  date '+%F %T' > .claude/.testeur-actif 2>/dev/null
  # Fail-closed : pas de testeur sans fenêtre armée.
  if [ ! -f .claude/.testeur-actif ]; then
    echo "Sentinelle .claude/.testeur-actif impossible à poser : lancement du testeur refusé, son garde ne serait pas armé." >&2
    exit 2
  fi
fi

exit 0
