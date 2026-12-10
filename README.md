# Table Manager (web app)

The published page for the Pinball Table Manager: https://djentor.github.io/table-manager-app/

This repo only holds the static app. It holds no data. When you open the page it asks for a
GitHub token, then reads and saves tables, notes and tasks in the private data repo
(`djentor/pinball-table-manager`) straight from your browser. The token stays in that browser.

The app source lives in the data repo under `manager/static/`. This repo is the publish copy:
`index.html` at the root and the rest in `static/`.

`static/js-yaml.min.js` is js-yaml 4.3.3 (MIT, see `static/js-yaml.LICENSE`).
