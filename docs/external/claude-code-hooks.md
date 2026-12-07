# Claude Code : ce que reçoivent les hooks du garde testeur

Source matérialisée pour le garde de l'agent testeur (T-B1-09). CLAUDE.md
§Cite or don't claim interdit de citer une doc externe sans la déposer ici.

**Pourquoi cette page existe** : le garde (`.claude/hooks/`) repose sur des
champs et des événements fournis par le harnais Claude Code, pas par le dépôt.
Ils ont changé entre août et décembre 2026, et c'est ce changement qui a laissé
le garde muet pendant la passe du testeur de la PR #59.

## Version et méthode

- Claude Code **2.1.335**, lancé par l'application de bureau (Windows), relevé
  le 2026-12-07 sur le PC Shadow.
- Deux sources, dans cet ordre de poids :
  1. **Payloads réels**, journalisés par un hook temporaire (non commité) qui
     recopiait son entrée standard dans un fichier, pendant un lancement réel
     du testeur.
  2. Le schéma d'entrée des hooks embarqué dans l'exécutable, lu par
     `grep -a` sur `claude.exe`. Paraphrasé ci-dessous ; il sert à
     interpréter les payloads, pas à les remplacer.

## Ce qui a été mesuré (payloads réels, 2026-12-07)

| Événement                                       | Champs utiles au garde                                                                                                                                    |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PreToolUse` sur `Agent`, fil principal         | `tool_input.subagent_type` (`"testeur"`) ; ni `agent_id` ni `agent_type`                                                                                  |
| `PostToolUse` sur `Agent`                       | arrive environ une seconde après le lancement, avec `tool_response.status: "async_launched"` et `isAsync: true` : le sous-agent part en arrière-plan      |
| `SubagentStart`                                 | `agent_id`, `agent_type: "testeur"`                                                                                                                       |
| `PreToolUse` d'un appel **émis par le testeur** | `agent_id`, `agent_type: "testeur"`, en plus des champs habituels                                                                                         |
| `SubagentStop` à la fin du testeur              | `agent_id`, `agent_type: "testeur"`, et `background_tasks` : la liste de **tous** les agents d'arrière-plan en cours, chacun avec son propre `agent_type` |
| Tous                                            | variable d'environnement `CLAUDE_PROJECT_DIR` = `C:/Users/Shadow/dev/hch` ; `cwd` du payload = répertoire courant de la session, qui suit ses `cd`        |

Selon le schéma embarqué : `agent_id` n'est présent que lorsque le hook part
d'un sous-agent, et c'est le champ recommandé pour distinguer un sous-agent du
fil principal ; `agent_type` accompagne `agent_id` dans un sous-agent, ou
apparaît seul sur le fil principal d'une session lancée avec `--agent`.

Autres constats de la même journée :

- les déclarations de hooks de `.claude/settings.json` sont **relues en cours
  de session** (une modification prend effet à l'appel suivant) ;
- la définition d'agent `.claude/agents/testeur.md`, elle, est lue **au
  démarrage de la session** : une version modifiée en cours de session n'est
  pas servie au testeur lancé ensuite (rapport du testeur, T-B1-09) ;
- un hook qui sort avec un code autre que 0 ou 2 (par exemple 127, script
  introuvable) est une erreur **non bloquante** : l'outil s'exécute.

## Ce qui a changé depuis août 2026

| Août (T-J0-04)                                                                                    | Décembre (T-B1-09)                                       |
| ------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Lancement du testeur bloquant (`run_in_background: false`), résultat de l'outil = rapport final   | Lancement asynchrone, résultat de l'outil en une seconde |
| Payload d'un appel du sous-agent identique à celui du fil principal                               | `agent_id` et `agent_type` présents                      |
| `SubagentStop` écouté sans filtre : l'identité de l'agent qui finit n'était pas lue (non mesurée) | `agent_type` présent, lu par le désarmement              |

## Ce que cette page ne garantit pas

Ces champs ne sont pas un contrat publié du dépôt : une version suivante du
harnais peut les renommer ou les réordonner. Le harnais du garde
(`testeur-write-guard.test.sh`) éprouve la logique sur ces formes ; **seul un
lancement réel du testeur** prouve qu'elles sont toujours celles qu'envoie le
harnais en service.
