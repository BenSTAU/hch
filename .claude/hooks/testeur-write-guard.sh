#!/bin/sh
# Garde PreToolUse de l'agent testeur HCH : cloisonnement par construction.
#
# ADR-013 §D3 : le testeur écrit les tests, jamais le code qu'il évalue.
# Trois surfaces à filtrer, pas une :
#   · Write / Edit : refusés hors des fichiers de test
#   · Bash         : liste blanche, sinon `sh -c 'cat > src/x.ts'` contourne tout
#   · PowerShell   : refusé en bloc, second interpréteur (trou de la PR #32)
#
# Sortie 2 = refus (le message stderr remonte à l'agent). Sortie 0 = laisser
# passer. Toute autre sortie est une erreur NON bloquante : le lanceur de
# settings.json la convertit en refus (fail-closed).

# Ancrage sur la racine du dépôt, déduite de l'emplacement du script : le cwd
# suit les `cd` de la session, et des chemins relatifs y ont rendu le garde
# introuvable (127, non bloquant) les 9 et 10 novembre 2026.
cd "$(dirname "$0")/../.." || exit 2

payload=$(cat)

field() {
  printf '%s' "$payload" \
    | sed -n 's/.*"'"$1"'"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' \
    | head -n 1
}

# Première occurrence de la clé, pas la dernière : le payload de fin d'agent
# liste l'agent_type de tous les agents en cours (`background_tasks`), après
# celui de l'appelant.
first() {
  printf '%s' "$payload" \
    | grep -o '"'"$1"'"[[:space:]]*:[[:space:]]*"[^"]*"' \
    | head -n 1 \
    | sed 's/^.*:[[:space:]]*"//; s/"$//'
}

# Deux signaux, indépendants (cf. agent-testeur-hch §La sentinelle) :
#   · l'identité : le harnais marque d'`agent_type` les appels d'un sous-agent
#     (Claude Code 2.1.335, mesuré le 2026-12-07). Le testeur est filtré même
#     sans sentinelle, relance par SendMessage comprise ;
#   · la fenêtre : la sentinelle, levée du lancement du testeur à sa fin,
#     retient le fil principal et les autres agents pendant la passe.
agent=$(first agent_type)
if [ "$agent" = "testeur" ]; then
  acteur=testeur
elif [ -f .claude/.testeur-actif ]; then
  acteur=${agent:-principal}
else
  exit 0
fi

# Trace des refus : un testeur qui tente d'écrire hors périmètre est un signal
# sur le dispositif, pas un incident à avaler. C'est aussi la preuve, pour le
# jury, que le cloisonnement s'applique au lieu d'être seulement déclaré.
# TESTEUR_REFUS_LOG n'est posé que par le harnais, pour ne pas mêler ses refus
# synthétiques à la preuve ; l'environnement d'un hook vient de Claude Code,
# aucune commande du testeur ne peut le fixer.
refuse() {
  log=${TESTEUR_REFUS_LOG:-.claude/logs/testeur-refus.log}
  mkdir -p "$(dirname "$log")" 2>/dev/null
  printf '%s\t%s\t%s\t%s\n' "$(date '+%F %T')" "$acteur" "$tool" "$(printf '%s' "$2" | head -c 200)" \
    >> "$log" 2>/dev/null
  echo "$1" >&2
  # Fail-closed n'est visible que si le bloqué sait pourquoi et comment sortir.
  if [ "$acteur" != "testeur" ]; then
    echo "Session principale : une passe de l'agent testeur est en cours (sentinelle .claude/.testeur-actif, levée à son lancement, retirée à sa fin). Attends sa fin. Si elle reste après un plantage, Benjamin la supprime hors de Claude Code : ni Write, ni Bash, ni PowerShell ne le peuvent pendant la fenêtre." >&2
  fi
  exit 2
}

tool=$(field tool_name)

case "$tool" in
  Write|Edit)
    path=$(field file_path)
    # Normalise : antislashs Windows (échappés en JSON, donc doublés après
    # extraction brute), slashs répétés, ./ de tête.
    norm=$(printf '%s' "$path" | tr '\\' '/' | sed 's#//*#/#g; s#^\./##')

    # Traversée refusée AVANT toute autorisation : `tests/../src/x.ts` matche
    # sinon le motif `tests/*` et ouvre tout le dépôt. Vérifié en test.
    case "$norm" in
      *..*) refuse "Chemin refusé : aucune traversée (..) dans un chemin d'écriture." "$path" ;;
    esac

    # Ramène le chemin en relatif au dépôt, à partir de CLAUDE_PROJECT_DIR que
    # le harnais fournit au hook, sinon du `cwd` du payload. Le chemin du dépôt
    # diffère entre le PC maison et le PC Shadow, on ne l'ancre pas en dur ; et
    # le `cwd` suit les `cd` de la session, d'où la préférence.
    #
    # Cette normalisation remplace les motifs `*/src/…` et `*/tests/…` de la
    # première version, qui acceptaient trop : dans un `case` shell, `*`
    # traverse les `/`, donc `*/tests/*` matchait `src/lib/tests/n-importe.ts`
    # : un répertoire nommé `tests` n'importe où sous `src/` était en écriture
    # libre. Trou trouvé par l'agent testeur en T-J0-04.
    #
    # Si le `cwd` est absent ou ne préfixe pas le chemin, `norm` reste absolu,
    # aucun motif relatif ne matche, et l'écriture est refusée. Fail-closed.
    root=$(printf '%s' "${CLAUDE_PROJECT_DIR:-$(field cwd)}" | tr '\\' '/' | sed 's#//*#/#g; s#/$##')
    [ -n "$root" ] && norm=${norm#"$root"/}

    #   src/**/*.test.{ts,tsx} : unitaires co-localisés (ADR-014)
    #   tests/**               : E2E Playwright
    case "$norm" in
      src/*.test.ts|src/*.test.tsx|tests/*) exit 0 ;;
    esac

    refuse "Écriture refusée hors périmètre de test (ADR-013 §D3). Autorisé : src/**/*.test.ts, src/**/*.test.tsx, tests/**. Reçu : $norm. Tu ne corriges pas le code que tu évalues, tu le rapportes." "$path"
    ;;

  Bash)
    cmd=$(field command)

    # Chaînage, redirection, substitution : refusés d'office. Le test runner et
    # git log n'en ont jamais besoin, et c'est par là qu'on écrit sans Write.
    #
    # L'antislash est dans la liste, et ce n'est pas cosmétique : le SAUT DE
    # LIGNE est un séparateur de commandes, et il arrive ici encodé `\n` par le
    # JSON. La première version ne le voyait pas : `grep` recevait une seule
    # ligne, la liste blanche était satisfaite par le préfixe, et le shell
    # exécutait les deux commandes. `git status --short\nwhoami` ouvrait donc
    # un shell arbitraire, donc l'écriture arbitraire : le garde d'écriture se
    # contournait par le garde Bash, ce que ce filtre existe précisément pour
    # empêcher. Trou trouvé par l'agent testeur en T-J0-04, jamais exploité par
    # lui pour écrire. Aucune commande de la liste blanche n'a besoin d'un
    # antislash.
    if printf '%s' "$cmd" | grep -qE '(;|\||`|\$\(|>|<|&|\\)'; then
      refuse "Commande composée refusée : ni chaînage, ni redirection, ni substitution. Lance une commande à la fois." "$cmd"
    fi

    # Liste noire d'arguments, AVANT la liste blanche de verbes.
    #
    # La liste blanche ne regarde que le verbe, jamais ses arguments, et trois
    # verbes autorisés transportent une primitive d'écriture, de lecture ou
    # d'exécution arbitraire. Trouvé en sonde par l'agent testeur, T-J0-04 :
    #   git diff --output=<chemin>   écrit, donc écrase, n'importe quel fichier
    #   git diff --no-index <chemin> lit tout le disque, y compris .env.local,
    #                                que le `deny: Read(...)` ne protège pas ici
    #   pnpm lint --fix              réécrit les sources
    #   --config / --exec            détournent le runner vers autre chose
    #   --coverage.reportsDirectory  écrit le rapport HTML n'importe où (T-B1-09)
    #
    # C'est un colmatage, pas une garantie : filtrer des arguments connus est
    # une course. La vraie limite est ailleurs, voir l'avertissement en fin de
    # fichier.
    if printf '%s' "$cmd" | grep -qE '(--output|--no-index|--fix|--config|--exec|reportsDirectory|-o[= ])'; then
      refuse "Argument refusé : --output, --no-index, --fix, --config, --exec et reportsDirectory transportent une écriture, une lecture ou une exécution arbitraire, même derrière une commande autorisée." "$cmd"
    fi

    # Liste blanche stricte, ancrée en début de commande.
    if printf '%s' "$cmd" | grep -qE '^(pnpm (test|test:coverage|test:e2e|typecheck|lint)( |$)|pnpm exec vitest( |$)|pnpm exec playwright (test|show-report)( |$)|npx playwright (test|show-report)( |$)|git (status|diff|log|show|ls-files|branch)( |$))'; then
      exit 0
    fi

    refuse "Bash refusé pour l'agent testeur. Autorisé : pnpm test / test:coverage / test:e2e / typecheck / lint, vitest, playwright test, et git en lecture (status, diff, log, show, ls-files, branch)." "$cmd"
    ;;

  PowerShell)
    # Refusé en bloc, sans analyse de commande : ni le testeur (il n'a pas
    # l'outil) ni le fil principal (étape 6 : rien pendant la passe) n'en ont
    # besoin, et une liste blanche est une grammaire à contourner (six
    # contournements de celle de Bash en août). Trou de la PR #32 : c'est par
    # PowerShell que la sentinelle a été retirée, garde armé.
    refuse "PowerShell refusé pendant la passe de l'agent testeur (ADR-013 §D3). Le testeur passe par Bash, en liste blanche ; le fil principal attend sa fin." "$(field command)"
    ;;
esac

exit 0

# ─────────────────────────────────────────────────────────────────────────
# CE QUE CE GARDE NE PEUT PAS FERMER : constat de l'agent testeur, T-J0-04.
#
# Le périmètre autorisé (`src/**/*.test.ts`) est du code Node, et le runner
# qui l'exécute (`pnpm test`) est sur la liste blanche. Une écriture autorisée
# plus une commande autorisée valent les privilèges Node complets : écriture
# hors dépôt, lecture de `.env.local`, `execSync` de n'importe quoi, et même
# `unlink` de la sentinelle, qui rouvre la fenêtre au fil principal (le filtre
# d'identité, lui, tient : il ne dépend d'aucun fichier).
#
# Vérifié en sonde, jamais exercé au-delà du constat. Aucun resserrement de
# regex ne ferme ça : le périmètre lui-même est exécutable.
#
# Les deux issues honnêtes, à trancher en amendement d'ADR-013 §D3 :
#   · exécuter la suite dans un conteneur sans droit d'écriture hors d'un temp
#   · ou assumer que le contrôle réel sur ce point est la revue humaine du
#     diff de PR, et l'ÉCRIRE, plutôt que de laisser croire que le hook le
#     couvre
#
# En l'état, ce garde reste très supérieur au déclaratif : 10 tentatives
# d'écriture hors périmètre sur 10 refusées, chacune journalisée. Il borne
# l'accident et rend l'intention visible. Il n'arrête pas un agent décidé.
# ─────────────────────────────────────────────────────────────────────────
