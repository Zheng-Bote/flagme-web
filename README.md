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

`contracts/api.yaml` ist eine unveränderte Kopie aus dem Haupt-Repo, Git-Tag `contracts-v0.1.0`.
