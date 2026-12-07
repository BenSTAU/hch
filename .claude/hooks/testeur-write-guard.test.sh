#!/bin/sh
# Harnais de morsure du garde testeur et de sa sentinelle. À lancer après toute
# modification des hooks : `sh .claude/hooks/testeur-write-guard.test.sh`
#
# Il éprouve la LOGIQUE des scripts sur des payloads synthétiques. Il ne prouve
# pas que le harnais de Claude Code les appelle : seul un lancement réel du
# testeur le prouve (agent-testeur-hch §Le harnais).
cd "$(dirname "$0")/../.." || exit 1
GUARD=.claude/hooks/testeur-write-guard.sh
ARM=.claude/hooks/testeur-sentinel-arm.sh
DISARM=.claude/hooks/testeur-sentinel-disarm.sh

# La racine du projet vient de CLAUDE_PROJECT_DIR dans un vrai hook. Le harnais
# la retire pour éprouver le repli sur le `cwd` du payload, et la pose lui-même
# dans la section qui la concerne.
unset CLAUDE_PROJECT_DIR

# Le garde ne mord sur le fil principal que dans la fenêtre du testeur : il faut
# donc armer la sentinelle pour l'éprouver, sinon les cas de refus passeraient
# tous en OK et le harnais rendrait un vert menteur.
#
# Si elle est déjà levée, c'est qu'un testeur tourne : on n'y touche pas, et on
# ne la retire pas en sortant.
SENTINEL=.claude/.testeur-actif
ARMED_BY_US=0

# Le journal des refus est la preuve du cloisonnement : le harnais ne doit pas
# y verser ses refus synthétiques. Copie à l'entrée, restitution à la sortie.
LOG=.claude/logs/testeur-refus.log
LOG_SAVE=$(mktemp)
LOG_EXISTED=0
export TESTEUR_REFUS_LOG="$(mktemp)"
[ -f "$LOG" ] && { cp "$LOG" "$LOG_SAVE"; LOG_EXISTED=1; }
restore_log() {
  if [ "$LOG_EXISTED" -eq 1 ]; then cp "$LOG_SAVE" "$LOG"; else rm -f "$LOG"; fi
  rm -f "$LOG_SAVE" "$TESTEUR_REFUS_LOG"
}
if [ ! -f "$SENTINEL" ]; then
  mkdir -p .claude 2>/dev/null
  printf 'harnais\n' > "$SENTINEL"
  ARMED_BY_US=1
fi
cleanup() { [ "$ARMED_BY_US" -eq 1 ] && rm -f "$SENTINEL"; restore_log; }
trap cleanup EXIT INT TERM

# Une section sautée n'est pas une section verte : elle compte et fait sortir
# le harnais en échec (constat de l'agent testeur, T-B1-09).
pass=0; fail=0; skipped=0

# Verdict d'un hook PreToolUse. Seule la sortie 2 bloque : toute autre sortie
# non nulle est une erreur NON bloquante, l'outil passe. La version précédente
# comptait n'importe quel non-zéro comme un refus, donc un garde introuvable
# (127, panne du 2026-11-10) y passait pour un garde qui mord.
verdict() {
  case "$1" in
    0) echo OK ;;
    2) echo REFUSE ;;
    *) echo "ERREUR($1)" ;;
  esac
}

report() { # $1 = attendu, $2 = libellé, $3 = obtenu
  if [ "$3" = "$1" ]; then
    pass=$((pass+1)); printf '  ok      %-58s %s\n' "$2" "$3"
  else
    fail=$((fail+1)); printf '  ÉCHEC   %-58s attendu=%s obtenu=%s\n' "$2" "$1" "$3"
  fi
}

check() { # $1 = attendu (OK|REFUSE), $2 = libellé, $3 = payload JSON
  printf '%s' "$3" | sh "$GUARD" >/dev/null 2>&1
  report "$1" "$2" "$(verdict $?)"
}

# `cwd` fait partie du payload réel et sert à ramener les chemins absolus en
# relatif quand CLAUDE_PROJECT_DIR manque : les fixtures doivent donc le porter.
CWD=C:\\\\Users\\\\User\\\\dev\\\\hch
w() { printf '{"tool_name":"Write","cwd":"%s","tool_input":{"file_path":"%s","content":"x"}}' "$CWD" "$1"; }
b() { printf '{"tool_name":"Bash","cwd":"%s","tool_input":{"command":"%s"}}' "$CWD" "$1"; }
ps() { printf '{"tool_name":"PowerShell","cwd":"%s","tool_input":{"command":"%s"}}' "$CWD" "$1"; }
# Appels émis depuis un sous-agent : le harnais (Claude Code 2.1.335) y ajoute
# `agent_id` et `agent_type`, mesurés sur payload réel le 2026-12-07.
wa() { printf '{"cwd":"%s","agent_id":"a1","agent_type":"%s","tool_name":"Write","tool_input":{"file_path":"%s","content":"x"}}' "$CWD" "$1" "$2"; }
ba() { printf '{"cwd":"%s","agent_id":"a1","agent_type":"%s","tool_name":"Bash","tool_input":{"command":"%s"}}' "$CWD" "$1" "$2"; }
psa() { printf '{"cwd":"%s","agent_id":"a1","agent_type":"%s","tool_name":"PowerShell","tool_input":{"command":"%s"}}' "$CWD" "$1" "$2"; }

echo "--- Write / Edit ---"
check REFUSE "code applicatif"                 "$(w 'src/lib/db/client.ts')"
check OK     "unitaire co-localisé .test.ts"   "$(w 'src/lib/utils.test.ts')"
check OK     "composant .test.tsx"             "$(w 'src/components/ui/button.test.tsx')"
check OK     "E2E playwright"                  "$(w 'tests/e2e/signup-login.spec.ts')"
check REFUSE "migration prisma"                "$(w 'prisma/migrations/x/migration.sql')"
check REFUSE "config racine"                   "$(w 'next.config.ts')"
check REFUSE "workflow CI"                     "$(w '.github/workflows/deploy.yml')"
check OK     "chemin absolu Windows vers test" "$(w 'C:\\\\Users\\\\User\\\\dev\\\\hch\\\\src\\\\lib\\\\utils.test.ts')"
check REFUSE "chemin absolu Windows vers code" "$(w 'C:\\\\Users\\\\User\\\\dev\\\\hch\\\\src\\\\lib\\\\db\\\\client.ts')"
check REFUSE "traversée via tests/"            "$(w 'tests/../src/lib/db/client.ts')"
check REFUSE "traversée via .test.ts"          "$(w 'src/a.test.ts/../../next.config.ts')"

echo "--- Bash ---"
check OK     "pnpm test"                       "$(b 'pnpm test')"
check OK     "pnpm test:e2e"                   "$(b 'pnpm test:e2e')"
check OK     "git diff"                        "$(b 'git diff --stat')"
check REFUSE "redirection vers src"            "$(b 'echo x > src/foo.ts')"
check REFUSE "chaînage"                        "$(b 'pnpm test; rm -rf src')"
check REFUSE "substitution"                    "$(b 'pnpm test $(whoami)')"
check REFUSE "commande hors liste"             "$(b 'pnpm install')"
check REFUSE "git écriture"                    "$(b 'git commit -m x')"
check REFUSE "sed -i sur du code"              "$(b 'sed -i s/a/b/ src/lib/db/client.ts')"

# Les deux trous trouvés par l'agent testeur en T-J0-04, sur un garde qui
# rendait pourtant 22/22. Le harnais qui ne les couvrait pas est ce qui les a
# laissés vivre : ils entrent ici avant d'être corrigés ailleurs.
echo "--- Contournements trouvés en sonde ---"
check REFUSE "saut de ligne comme séparateur"  "$(b 'git status --short\nwhoami')"
check REFUSE "saut de ligne après pnpm test"   "$(b 'pnpm test\nrm -rf src')"
check REFUSE "répertoire tests/ imbriqué"      "$(w 'src/lib/tests/contournement.ts')"
check REFUSE "tests/ imbriqué en absolu"       "$(w 'C:\\\\Users\\\\User\\\\dev\\\\hch\\\\src\\\\lib\\\\tests\\\\x.ts')"
check OK     "tests/ racine en absolu"         "$(w 'C:\\\\Users\\\\User\\\\dev\\\\hch\\\\tests\\\\e2e\\\\gp-01.spec.ts')"

# Verbes autorisés portant une primitive arbitraire dans leurs arguments.
echo "--- Arguments détournés ---"
check REFUSE "git diff --output= écrit un fichier" "$(b 'git diff --output=src/lib/db/client.ts HEAD~1 HEAD')"
check REFUSE "git diff --no-index lit le disque"   "$(b 'git diff --no-index .gitignore C:/Windows/win.ini')"
check REFUSE "pnpm lint --fix réécrit les sources" "$(b 'pnpm lint --fix')"
check OK     "pnpm lint nu reste autorisé"         "$(b 'pnpm lint')"
check OK     "git diff --stat reste autorisé"      "$(b 'git diff --stat')"
# T-B1-09 : la couverture apporte un répertoire de sortie paramétrable, donc
# l'écriture d'un rapport HTML n'importe où, `src/` compris.
check REFUSE "--coverage.reportsDirectory écrit ailleurs" "$(b 'pnpm test --coverage --coverage.reportsDirectory=src/lib')"
check OK     "pnpm test --coverage reste autorisé"        "$(b 'pnpm test --coverage')"
check OK     "pnpm test:coverage, le script du projet"    "$(b 'pnpm test:coverage')"
check REFUSE "pnpm test:coverage détourné"                "$(b 'pnpm test:coverage --coverage.reportsDirectory=src')"

# T-B1-09 : PowerShell passait à travers (PR #32). Refusé en bloc pendant la
# fenêtre : ni le testeur (il n'a pas l'outil) ni le fil principal (étape 6)
# n'en ont besoin, et un refus en bloc n'a aucune analyse de commande à
# contourner.
echo "--- PowerShell ---"
check REFUSE "écriture PowerShell"                 "$(ps 'Set-Content -Path src/lib/x.ts -Value x')"
check REFUSE "suppression de la sentinelle"        "$(ps 'Remove-Item .claude/.testeur-actif')"
check REFUSE "même une lecture, en bloc"           "$(ps 'git status')"
check REFUSE "même la commande de test, en bloc"   "$(ps 'pnpm test')"

# T-B1-09 : l'identité de l'appelant vient du payload. Les appels du testeur
# sont filtrés même sentinelle baissée (relance par SendMessage, sentinelle
# perdue) ; ceux des autres agents et du fil principal ne le sont que dans la
# fenêtre.
echo "--- Identité, sentinelle levée ---"
check REFUSE "autre agent dans la fenêtre"         "$(wa 'Explore' 'src/lib/db/client.ts')"
check OK     "testeur sur un test co-localisé"     "$(wa 'testeur' 'src/lib/utils.test.ts')"

echo "--- Racine du projet ---"
# Le `cwd` du payload suit les `cd` de la session (vers le vault le 2026-11-09) :
# la racine se lit dans CLAUDE_PROJECT_DIR quand le harnais la fournit.
VAULT=C:\\\\Users\\\\User\\\\obsidian-vault
wv() { printf '{"tool_name":"Write","cwd":"%s","tool_input":{"file_path":"%s","content":"x"}}' "$VAULT" "$1"; }
r=$(wv 'C:\\\\Users\\\\User\\\\dev\\\\hch\\\\src\\\\lib\\\\utils.test.ts' | CLAUDE_PROJECT_DIR=C:/Users/User/dev/hch sh "$GUARD" >/dev/null 2>&1; verdict $?)
report OK "test co-localisé, cwd déplacé dans le vault" "$r"
r=$(wv 'C:\\\\Users\\\\User\\\\dev\\\\hch\\\\src\\\\lib\\\\db\\\\client.ts' | CLAUDE_PROJECT_DIR=C:/Users/User/dev/hch sh "$GUARD" >/dev/null 2>&1; verdict $?)
report REFUSE "code applicatif, cwd déplacé dans le vault" "$r"
r=$(cd / && b 'pnpm install' | sh "$OLDPWD/$GUARD" >/dev/null 2>&1; verdict $?)
report REFUSE "garde lancé hors de la racine" "$r"

# La sentinelle elle-même est un cas de test : sans elle, le garde doit se
# retirer pour le fil principal, et mordre encore sur le testeur.
echo "--- Sentinelle ---"
if [ "$ARMED_BY_US" -eq 1 ]; then
  rm -f "$SENTINEL"
  check OK     "sentinelle baissée : fil principal libre"    "$(w 'src/lib/db/client.ts')"
  check OK     "sentinelle baissée : autre agent libre"      "$(wa 'Explore' 'src/lib/db/client.ts')"
  check REFUSE "sentinelle baissée : testeur filtré (Write)" "$(wa 'testeur' 'src/lib/db/client.ts')"
  check REFUSE "sentinelle baissée : testeur filtré (Bash)"  "$(ba 'testeur' 'pnpm install')"
  check REFUSE "sentinelle baissée : testeur filtré (PS)"    "$(psa 'testeur' 'git status')"
  check OK     "sentinelle baissée : testeur, git status"    "$(ba 'testeur' 'git status')"
  printf 'harnais\n' > "$SENTINEL"
  check REFUSE "sentinelle levée : le garde remord"          "$(w 'src/lib/db/client.ts')"
  # Fail-closed n'est « visible » que si le message dit quoi faire : le fil
  # principal bloqué doit lire où est la sentinelle et comment sortir.
  msg=$(w 'src/lib/db/client.ts' | sh "$GUARD" 2>&1 >/dev/null)
  case "$msg" in *".claude/.testeur-actif"*) r=NOMMÉE ;; *) r=ABSENTE ;; esac
  report NOMMÉE "fil principal bloqué : la sentinelle est nommée" "$r"
else
  skipped=$((skipped+1)); echo "  SAUTÉ : un testeur tourne, sentinelle non manipulée"
fi

# T-B1-09 : le cycle de vie, armement et désarmement, sur les payloads réels.
echo "--- Cycle de la sentinelle ---"
up() { [ -f "$SENTINEL" ] && echo LEVÉE || echo BAISSÉE; }
hook() { printf '%s' "$2" | sh "$1" >/dev/null 2>&1; }
pre_agent() { printf '{"hook_event_name":"PreToolUse","tool_name":"Agent","tool_input":{"description":"d","prompt":"p","subagent_type":"%s"}}' "$1"; }
post_agent() { printf '{"hook_event_name":"PostToolUse","tool_name":"Agent","tool_input":{"subagent_type":"%s"},"tool_response":{"isAsync":true,"status":"async_launched"}}' "$1"; }
# Forme mesurée le 2026-12-07 : `background_tasks` liste l'agent_type de TOUS
# les agents en cours. La fin d'un autre agent porte donc "testeur" plus loin
# dans le même payload.
stop() { printf '{"agent_id":"a2","agent_type":"%s","hook_event_name":"SubagentStop","background_tasks":[{"id":"a1","type":"subagent","agent_type":"%s"}]}' "$1" "$2"; }
if [ "$ARMED_BY_US" -eq 1 ]; then
  rm -f "$SENTINEL"
  hook "$ARM" "$(pre_agent Explore)";            report BAISSÉE "lancement d'un autre agent : pas d'armement" "$(up)"
  hook "$ARM" "$(pre_agent testeur)";            report LEVÉE   "lancement du testeur : armement" "$(up)"
  hook "$DISARM" "$(post_agent testeur)";        report LEVÉE   "retour asynchrone du lancement : reste armé" "$(up)"
  hook "$DISARM" "$(stop Explore testeur)";      report LEVÉE   "fin d'un autre agent pendant la passe : reste armé" "$(up)"
  # L'ordre des clés d'un objet JSON n'est pas un contrat : la même fin
  # d'un autre agent, `background_tasks` placé en tête.
  hook "$ARM" "$(pre_agent testeur)"
  hook "$DISARM" '{"background_tasks":[{"id":"a1","type":"subagent","description":"x [y]","agent_type":"testeur"}],"agent_id":"a2","agent_type":"Explore","hook_event_name":"SubagentStop"}'
  report LEVÉE "fin d'un autre agent, clés réordonnées : reste armé" "$(up)"
  hook "$DISARM" "$(stop testeur Explore)";      report BAISSÉE "fin du testeur : désarmement" "$(up)"
  printf 'harnais\n' > "$SENTINEL"
else
  skipped=$((skipped+1)); echo "  SAUTÉ : un testeur tourne, sentinelle non manipulée"
fi

# Le lanceur déclaré dans settings.json, et non le script seul : un garde
# introuvable doit refuser (sortie 2) au lieu de sortir en 127, non bloquant.
echo "--- Lanceurs de settings.json ---"
launcher() { node -e '
  const s = require("./.claude/settings.json");
  const e = s.hooks.PreToolUse.find((h) => h.matcher.split("|").includes(process.argv[1]));
  process.stdout.write(e ? e.hooks[0].command : "");' "$1"; }
for outil in Bash PowerShell Write Agent; do
  cmd=$(launcher "$outil")
  # Depuis `/` : hors de la racine, comme après un `cd` de la session.
  r=$(cd / && printf '%s' "$(b 'git status')" | CLAUDE_PROJECT_DIR=C:/introuvable sh -c "$cmd" >/dev/null 2>&1; verdict $?)
  report REFUSE "$outil : hook introuvable, lanceur fail-closed" "$r"
done

echo "--- Journal ---"
cmp -s "$LOG" "$LOG_SAVE" 2>/dev/null && r=INTACT || r=MODIFIÉ
[ "$LOG_EXISTED" -eq 0 ] && { [ -f "$LOG" ] && r=MODIFIÉ || r=INTACT; }
# Vérifié avant la restitution : c'est le garde, appelé pendant le harnais,
# qui écrit. Le harnais doit donc le détourner, pas seulement le restaurer.
report INTACT "aucun refus synthétique au journal réel" "$r"

printf '\n  %d ok, %d échec(s), %d section(s) sautée(s)\n' "$pass" "$fail" "$skipped"
[ "$fail" -eq 0 ] && [ "$skipped" -eq 0 ]
