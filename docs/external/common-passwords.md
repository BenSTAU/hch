# Liste des mots de passe courants (liste noire d'ADR-018 §4)

Source matérialisée pour `src/lib/auth/common-passwords.json` (T-B1-04).
ADR-018 §4 exige que l'origine, la licence et la taille de la liste soient
citées dans le dépôt.

## Ce qui est embarqué

|                             |                                                                                                                                                                                     |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fichier                     | `src/lib/auth/common-passwords.json`                                                                                                                                                |
| Entrées                     | **1 197**                                                                                                                                                                           |
| Source                      | `Passwords/Common-Credentials/100k-most-used-passwords-NCSC.txt` du dépôt SecLists (`danielmiessler/SecLists`), commit `d768eca266c5332ba677e03db1a7f4b41e4e1eb4`, lu le 2026-12-08 |
| Empreinte du fichier source | SHA-256 `c2e5696882c603b76bb67a47ee970897e5a76fc4c3f5547abe3d0ca340c576e0` (99 839 lignes)                                                                                          |
| Filtrage                    | forme NFC ; longueur de **12 à 128 points de code**, les bornes de la politique ; minuscules ; doublons retirés ; tri                                                               |

Le filtrage est ce qui rend la liste utile : un mot de passe de moins de 12
caractères est déjà refusé par la longueur. Mesuré le 2026-12-08, une liste de
10 000 entrées n'en garde que 10 à 24 au-delà de 11 caractères ; d'où le choix
d'une liste de 100 000, et l'écart avec « de l'ordre de 10 000 » d'ADR-018 §4
(plan validé de T-B1-04, point 3).

Les entrées en `$hex[…]` sont l'encodage hashcat de chaînes non imprimables,
gardées telles quelles : elles ne bloquent rien d'utile, et les retirer serait
un tri de plus à justifier.

Pour régénérer : reprendre le fichier source au même commit et appliquer le
filtrage ci-dessus.

## Provenance, vérifiée à la source le 2026-12-08

Billet du NCSC britannique « Passwords, passwords everywhere », par Dan U,
publié le 21 avril 2019, retiré du site du NCSC et lu dans les archives
nationales britanniques :
`https://webarchive.nationalarchives.gov.uk/ukgwa/20191212134248/https://www.ncsc.gov.uk/blog-post/passwords-passwords-everywhere`

> « in collaboration with Troy Hunt, we're releasing a file containing the top
> 100,000 passwords from his Have I Been Pwned data set. »

Fichier publié : `https://www.ncsc.gov.uk/static-assets/documents/PwnedPasswordTop100k.txt`.

## Licence

**Retenue : Open Government Licence v3.0, avec attribution**, décision de
Benjamin le 2026-12-08.

- Le billet ne mentionne **aucune** licence pour le fichier.
- Les conditions du site du NCSC (`https://www.ncsc.gov.uk/section/about-this-website/terms-and-conditions`,
  mises à jour le 13 avril 2026) placent son contenu sous Crown copyright,
  « unless stated otherwise », réutilisable selon l'**Open Government Licence
  v3.0**, à condition d'en citer la source.
- **Ambiguïté assumée** : ces mêmes conditions excluent « materials … under
  licence from third parties ». Or la liste dérive des données Pwned Passwords
  de Troy Hunt, que `https://haveibeenpwned.com/Passwords` présente comme
  « free and open source for everyone to use », sans licence nommée.

Attribution : _Contient des informations du secteur public publiées par le
National Cyber Security Centre (NCSC), réutilisées selon l'Open Government
Licence v3.0, dérivées des données Pwned Passwords de Have I Been Pwned (Troy
Hunt)._

### Notice de la copie redistribuée (SecLists, MIT)

Le fichier a été pris dans SecLists, qui le redistribue sous la licence MIT de
son dépôt. Sa notice, exigée dans toute copie substantielle :

```
MIT License

Copyright (c) 2018 Daniel Miessler

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
