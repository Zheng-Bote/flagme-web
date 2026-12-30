# flagme-web

Teil von [FlagMe - The Geo Gallery](https://github.com/Zheng-Bote/flag-me_gallery).

## Entwickeln

Voraussetzungen: Node.js und npm.

```bash
npm ci --ignore-scripts
```

Entwicklungsserver starten (Host `localhost`, Port `4200`; `/api` und `/health` werden an `http://127.0.0.1:8080` weitergeleitet):

```bash
npm start
```

Unit-Tests ausführen:

```bash
npm test -- --watch=false
```

Produktions-Build erstellen:

```bash
npm run build
```

API-Typen aus `contracts/api.yaml` neu erzeugen:

```bash
npm run gen:api
```

`contracts/api.yaml` ist eine unveränderte Kopie aus dem Haupt-Repo, Git-Tag `contracts-v0.6.0`.

## Seiten

- `/` zeigt die Startseite mit Anmeldestatus und Passkey-Anmeldung oder Abmeldung.
- `/setup` richtet einen Passkey mit dem Token aus dem Linkfragment ein und entfernt das Fragment sofort aus der Adresse.
- `/admin/accounts` listet Konten und Gruppen, legt sie an und ändert Rolle, Status und Gruppen. Die Seite fragt nur mit `user.read` nach Daten und zeigt Änderungen nur mit `user.manage`; geprüft wird auf dem Server. Ein Einrichtungslink erscheint einmal, bis zum Schließen oder Verlassen der Seite.
- `/status` zeigt den Zustand der Plattform einschließlich der Passkey-Prüfung und fragt ihn nur ab, solange die Seite offen ist.
