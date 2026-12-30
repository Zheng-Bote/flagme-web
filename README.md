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

`contracts/api.yaml` ist eine unveränderte Kopie aus dem Haupt-Repo, Git-Tag `contracts-v0.9.0`.

## CSRF-Token

`src/app/api/csrf.interceptor.ts` holt vor der ersten ändernden Anfrage ein Token von `/api/v1/csrf` und schickt es mit jeder weiteren als `X-CSRF-Token` mit, nur an die eigene Adresse. Lehnt die api es ab, holt er ein neues und wiederholt die Anfrage genau einmal. Dienste und Seiten müssen nichts davon wissen.

## Seiten

- `/` zeigt die Startseite mit Anmeldestatus und Abmeldung oder der Anmeldung per Passkey oder mit Benutzername und Code. Fehlt dem Konto TOTP, lässt es sich dort einrichten, wenn die Anmeldung höchstens 10 Minuten alt ist.
- `/setup` richtet einen Passkey mit dem Token aus dem Linkfragment ein und entfernt das Fragment sofort aus der Adresse. Danach bietet die Seite TOTP an, mit QR-Code und Schlüssel als Text oder zum Überspringen; beide erscheinen nur einmal.
- `/admin/accounts` listet Konten und Gruppen, legt sie an und ändert Rolle, Status und Gruppen. Bei fremden Konten mit Passkey setzt sie nach einer Rückfrage die Faktoren zurück und zeigt den neuen Einrichtungslink; ist das Konto nicht aktiv, gibt es ihn erst nach dem Aktivieren mit „Neuer Link“. Die Seite fragt nur mit `user.read` nach Daten und zeigt Änderungen nur mit `user.manage`; geprüft wird auf dem Server. Ein Einrichtungslink erscheint einmal, bis zum Schließen oder Verlassen der Seite.
- `/status` zeigt den Zustand der Plattform einschließlich der Passkey-Prüfung und fragt ihn nur ab, solange die Seite offen ist.
