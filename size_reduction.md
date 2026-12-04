This boilerplate out of the box has about a 400 MB node_module folder, just for prod only deployments (no dev dependencies).

Our direct dependencies are listed in package.json. node_modules includes the direct dependencies and their depndencies, transient dependencies, etc. Some of the transient dependencies might be shared between multiple packages.
So, adding/removing a package to package.json has an impact that might be more than the direct size of the package.

As a boilerplate project, we care about only using packages that are maintained by established maintainers. That means:

1. We can't replace a package with another one that is not actively maintained.
2. We can't replace a package with another one that causes deprecation of volunerability warnings during clean npm installations.
3. We can't trust a package that seems to be from a maintainer that isn't well established or well known. There has been an increase in new packages being published which are questionable in terms of their maintainer having the intent to continue to main tain them, or if the publishing user is a face for a malacious actor with the intent to replace the content with malicious code years later.

The following table is a list of packages that we can replace with another package or with some small amount of code within our own project (i.e. config/*.js similar to config/flash.js, etc.) where their replacement will cause more than 10 MB of reduction to the overall size of node_modules.

(note: there might be cases that replacing a few packages together may result in a significant size reduction, and those options are good to know as well.)

An alternative that needs no package changes, a build that holds only what the app loads at runtime, is covered in [Alternative: bundling or trimming the deployment](#alternative-bundling-or-trimming-the-deployment).

## How the numbers were measured

- Baseline: the production tree (non-dev entries in `package-lock.json`, resolved with Node's lookup rules, including installed optional and peer dependencies) is **389.8 MB across 461 packages**.
- Sizes are `du` disk usage (4 KB blocks) of each package folder, not counting nested `node_modules`. This matches how the 400 MB figure is usually measured. Packages with thousands of small files take noticeably more disk than their byte size.
- "Removes" means the packages that no other remaining direct dependency still reaches, so shared transitive dependencies are only counted when they actually go away.
- Measured on 2026-12-02 on Linux x64 (glibc), npm 11.21. Platform-specific binaries (for example `@napi-rs/canvas-linux-x64-gnu`) differ in size on other OS/arch combinations.

## Candidates over 10 MB

| #   | Package(s)                                                                                         | Removes from node_modules                                                                                           | Replacement                                                                                                              | Adds                                                                            | Net            | Where it's used                                                                          |
| --- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- | -------------- | ---------------------------------------------------------------------------------------- |
| 1   | `pdfjs-dist`                                                                                       | 72.0 MB, 3 packages (`pdfjs-dist` 37.6, optional `@napi-rs/canvas-linux-x64-gnu` 34.2, `@napi-rs/canvas` 0.2)       | `unpdf`                                                                                                                  | ~3.1 MB unpacked, 177 files, 0 dependencies (disk size not measured, est. ~3.5) | about −68.5 MB | `controllers/ai.js` `loadPdfDocuments()` (RAG PDF ingest), text extraction only          |
| 2   | `@fortawesome/fontawesome-free`                                                                    | 41.6 MB, 1 package (25 MB of bytes in 5,839 files)                                                                  | Copy the 3 `.woff2` files and the `scss/` folder into the project                                                        | ~0.6 MB to the git repo, 0 to node_modules                                      | −41.6 MB       | `public/css/main.scss` (4 `@import`s), `app.js` `libFiles` (3 webfont entries)           |
| 3   | `twilio`                                                                                           | 23.1 MB, 11 packages (`twilio` 20.4, `dayjs` 2.1, `xmlbuilder`, `jsonwebtoken`, …)                                  | `fetch` to Twilio's REST API                                                                                             | ~15–20 lines in `controllers/api.js`                                            | −23.1 MB       | `controllers/api.js` `postTwilio()`, one call: `messages.create`                         |
| 4   | `stripe`                                                                                           | 22.6 MB, 1 package (1,640 files)                                                                                    | `fetch` to Stripe's REST API                                                                                             | ~10–15 lines in `controllers/api.js`                                            | −22.6 MB       | `controllers/api.js` `postStripe()`, one call: `charges.create`                          |
| 5   | `@octokit/rest`                                                                                    | 18.0 MB, 12 packages (14.3 MB of it is three copies of `@octokit/openapi-types`, which only holds TypeScript types) | `fetch` to `api.github.com`                                                                                              | ~20 lines in `controllers/api.js`                                               | −18.0 MB       | `controllers/api.js` `getGithub()`, 4 GET calls                                          |
| 6   | Private `mongodb` copies inside `@langchain/mongodb` and `@langchain/langgraph-checkpoint-mongodb` | 16.3 MB, 14 packages (two copies each of `mongodb` 6.22 4.5, `bson` 6 2.8, `whatwg-url`, `tr46`, …)                 | Not a replacement: a scoped npm `overrides` entry pointing both packages at the root `mongodb` (`"mongodb": "$mongodb"`) | 0                                                                               | −16.3 MB       | Both packages declare `mongodb ^6`, while the root, `mongoose` and `@keyv/mongo` use 7.9 |

Taken together, rows 1–5 remove **177.4 MB** (36 packages). Adding row 6 and subtracting the unpdf estimate brings node_modules from about 390 MB to about **200 MB**.

### Notes per row

1. **`pdfjs-dist` → `unpdf`.** `@napi-rs/canvas` is an optional dependency of `pdfjs-dist` that is only needed for rendering pages to images; this project only extracts text. npm can't drop a single package's optional dependency (`--omit=optional` would also drop platform binaries for `@node-rs/bcrypt` and `sass`), so swapping the package is the practical way to remove it. `unpdf` is in the `unjs` GitHub org (maintainer Johann Schopplich), has ~12.6M weekly downloads, and its latest release (2.2.3) was published 2026-11-26. It bundles a serverless build of pdf.js pinned to `~6.5.438`, the same version used today, with no canvas. `getDocumentProxy()` returns the same pdf.js document object, so the per-page loop in `loadPdfDocuments()` stays almost unchanged. `pdfjsLib.version` can come from the `unpdf/pdfjs` export. It is ESM-only; `require()` works because `engines.node` is `>=24.18.0`. Trade-off: pdf.js security fixes now arrive through an `unpdf` release instead of directly, and it has one primary maintainer.
2. **Font Awesome → copied files.** Only `webfonts/` (0.27 MB, and only 3 of its files) and `scss/` (0.33 MB) are used. The other 41 MB is `svgs/`, `svgs-full/`, `js/`, `metadata/`, `sprites/`, `sprites-full/` and `css/`. Copying the used files into, for example, `public/webfonts/` and a `scss` vendor folder removes the package. Remove the three webfont entries from `libFiles` at the same time: `app.js` throws at startup if a `libFiles` URL also exists in `public/`. Trade-offs: Dependabot no longer updates it, so updates become a manual copy, and the Font Awesome Free license file must be kept alongside the copy (icons CC BY 4.0, fonts SIL OFL 1.1, code MIT). The views use 88 distinct `fa-*` icon names, so switching to a different icon package (`@fortawesome/fontawesome-svg-core` plus icon packages, or `bootstrap-icons`) means remapping every icon in the views and isn't a smaller change.
3. **`twilio` → `fetch`.** The SDK is used for a single `POST https://api.twilio.com/2010-04-01/Accounts/{TWILIO_SID}/Messages.json` with Basic auth and a form-encoded `To`/`From`/`Body`. Twilio's JSON error body carries the same numeric `code` that `postTwilio()` maps to friendly messages. There are 7 replay fixtures for `POST api.twilio.com` used by `test/e2e/twilio.e2e.test.js`; the new request must match them, or they need re-recording with live keys. Other examples (NYT, QuickBooks, Foursquare) already use plain `fetch`, so this follows an existing pattern.
4. **`stripe` → `fetch`.** One call: `POST https://api.stripe.com/v1/charges` with `Authorization: Bearer STRIPE_SKEY` and form-encoded `amount`, `currency`, `source`, `description`. Separately, the example uses legacy Stripe Checkout (`checkout.js`) with the Charges API. That is unrelated to size, but a modernized example (Checkout Sessions) would also be just a couple of `fetch` calls.
5. **`@octokit/rest` → `fetch`.** Calls used: `GET /user`, `GET /user/repos?per_page=`, `GET /users/{login}/events?per_page=`, and the unauthenticated `GET /repos/sahat/hackathon-starter`. Response bodies are the same JSON the view already renders (`data`). There is a replay fixture for `GET api.github.com`.
6. **LangChain's private MongoDB driver.** In the installed versions, `@langchain/mongodb`'s `dist/` never loads `mongodb` at runtime (type imports only). `@langchain/langgraph-checkpoint-mongodb` loads it only in `dist/store.*` (`MongoDBStore`), which this app doesn't use. At runtime both already run against MongoDB 7 objects: `ai-agent.js` passes mongoose's client to `MongoDBSaver`, and `ai.js` passes collections from the root `mongodb`. The latest published versions of both (1.3.1 and 1.5.2) still declare `^6`. The project already uses `overrides` with a matching `overrideReasons` entry, so this fits that pattern. Remove the override once they move to `^7`. Not yet verified with a clean install and the RAG/agent e2e tests.

## Combinations

| Packages replaced together                                                                                                                                                                        | Removes              | Why it's more than the parts                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `twilio` + `@lob/lob-typescript-sdk`                                                                                                                                                              | 30.4 MB, 25 packages | Lob alone is 4.0 MB, but `axios` (2.5 MB) and its dependencies (`form-data`, `proxy-from-env`, …) are shared by these two and only go when both do. Together, Lob adds 7.3 MB on top of row 3.        |
| `@huggingface/inference` + `@lob/lob-typescript-sdk` + `lastfm` + `@googleapis/drive` + `@googleapis/sheets`                                                                                      | 22.8 MB, 25 packages | Each is under 10 MB alone (9.8, 4.0, 2.8 and 6.2 for the Google pair). All are thin HTTP wrappers that `fetch` can replace (see below).                                                               |
| Every third-party API SDK: `twilio`, `stripe`, `@octokit/rest`, `@lob/lob-typescript-sdk`, `lastfm`, `@googleapis/drive`, `@googleapis/sheets`                                                    | 80.1 MB, 71 packages | Replaces every `/api/*` SDK with `fetch`, matching the examples that already work that way.                                                                                                           |
| The whole LangChain stack: `langchain`, `@langchain/core`, `@langchain/groq`, `@langchain/langgraph`, `@langchain/langgraph-checkpoint-mongodb`, `@langchain/mongodb`, `@langchain/textsplitters` | 91.5 MB, 40 packages | Big shared pieces only go when all of them go: `js-tiktoken` 21.5, `@langchain/core` 13.7, `langsmith` 8.6, `zod` 8.2, `@langchain/langgraph-sdk` 7.3. With `@huggingface/inference` added: 101.3 MB. |
| Agent side only: `langchain`, `@langchain/langgraph`, `@langchain/langgraph-checkpoint-mongodb`                                                                                                   | 27.2 MB, 19 packages | Only if `controllers/ai-agent.js` is rewritten without LangChain. `@langchain/core` (and `js-tiktoken`, `langsmith`, `zod`) stays because the RAG example still needs it.                             |

The LangChain rows are not "a small amount of code". `/ai/ai-agent` is written as a demo of LangChain's `createAgent` with `toolRetryMiddleware`, `summarizationMiddleware`, a custom prompt-guard middleware, Zod-schema tools and a MongoDB checkpointer, and its view links to the LangChain docs. Replacing it means writing a tool-calling loop, retries, summarization and persistence, and changes what the example teaches. They are listed only so the size is known.

## Under 10 MB (only useful as part of a combination)

| Package                                    | Removes | Replacement and notes                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------ | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@huggingface/inference`                   | 9.8 MB  | 5.8 MB of it is `@huggingface/tasks` (model task metadata). Used only for `featureExtraction` in `createHuggingFaceEmbeddings()`. A `fetch` replacement is short for the default HF inference endpoint; the `HUGGINGFACE_PROVIDER` option makes it larger, because URL and payload differ per provider. The retry helper must then check `response.status` instead of `InferenceClientProviderApiError`. |
| `cheerio`                                  | 9.6 MB  | Used once in `getScraping()` to pick links off Hacker News. `htmlparser2` plus `css-select` (both by fb55, who also maintains cheerio's parser stack; already in the tree under cheerio) could do this. It would also remove `undici` 2.2 and the `encoding-sniffer` override. Net saving not measured, because those packages stay.                                                                     |
| `bootstrap`                                | 9.8 MB  | Only `scss/` (0.6 MB) and `dist/js/bootstrap.min.js` are used; 8.4 MB is `dist/`. It could be copied into the project the same way as Font Awesome, with the same trade-offs, for a little under 10 MB.                                                                                                                                                                                                  |
| `chart.js`                                 | 6.6 MB  | Only `dist/chart.umd.min.js` is served, for `/api/chart`.                                                                                                                                                                                                                                                                                                                                                |
| `@googleapis/drive` + `@googleapis/sheets` | 6.2 MB  | Two GET calls with the user's Google access token as a Bearer token: `drive/v3/files?fields=…` and `sheets/v4/spreadsheets/{id}/values/{range}`. Also removes `google-auth-library`, `gaxios`, `bignumber.js`.                                                                                                                                                                                           |
| `@lob/lob-typescript-sdk`                  | 4.0 MB  | Three calls: `POST /v1/us_zip_lookups`, `POST /v1/letters`, `GET /v1/letters/{id}`, using Basic auth with `LOB_KEY`. See the `twilio` combination above for the shared `axios`.                                                                                                                                                                                                                          |
| `lastfm`                                   | 2.8 MB  | 2.6 MB of it is `underscore`. Three `GET ws.audioscrobbler.com/2.0/?method=…&format=json` calls; there are 3 replay fixtures for them.                                                                                                                                                                                                                                                                   |

## Not candidates

These are large but are core to the boilerplate, or have no reasonable replacement under the rules above: `pug` (8.8 MB, view engine; mostly `@babel/parser`/`@babel/types`), `sass` (8.4 MB, builds the CSS in `postinstall`/`start`), `@simplewebauthn/server` (7.7 MB, passkey security code that shouldn't be hand-rolled), `mongoose`/`mongodb` (12 MB and 8 MB as trees, both core), `patch-package` (3.8 MB, applies `patches/` in `postinstall`).

## Alternative: bundling or trimming the deployment

An alternative to the package replacements above: build a copy of the app that holds only what it loads at runtime, and deploy that instead of running `npm ci --omit=dev` on the server. It needs no package changes, so the replacements can still be done later, independently. Each one would then also make the build smaller.

Both options below produce a working build. Both were built on Linux x64 after `npm ci`, which applies `patches/` and builds `public/css/main.css`. Each build holds native binaries for the machine it was built on, so build on the same OS and CPU type as the server.

### What a build has to handle

This app loads four things in ways that following `require` and `import` from `app.js` doesn't reveal:

- Express loads the view engine (`pug`) by a name computed from `app.set('view engine', ...)`.
- `app.js` serves the `libFiles` entries (10 browser files) from `node_modules` by path, and throws at startup if one is missing.
- `views/` and `public/` are read by path.
- pdf.js imports its worker (`pdf.worker.mjs`) by a computed path when it opens a PDF.

### Option 1: `@vercel/ncc` bundle

Three steps, after `npm ci` in a clean checkout:

1. `ncc build app.js -o tmp/production-build`
2. Copy the 10 `libFiles` paths listed in `app.js` to the same paths inside `tmp/production-build/`, for example `tmp/production-build/node_modules/chart.js/dist/chart.umd.min.js`.
3. Copy `node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs` to `tmp/production-build/pdf.worker.mjs`.

Start the app with `node index.js` from inside the folder.

ncc 0.45.0 is a webpack-based bundler. It handles the view engine, `views/` and `public/` itself, and copies `@node-rs/bcrypt`'s `.node` binary. Steps 2 and 3 add the `libFiles` and the pdf.js worker, which ncc doesn't detect. Build from a clean checkout: ncc copies folders the code refers to, so local files in git-ignored folders such as `rag_input/` would otherwise end up in the build.

- **Result:** 40.3 MB on disk in 74 files, a 7.6 MB tarball. Most of it is one 33 MB `index.js`; the rest is four smaller chunk files, the bcrypt binary, `pdf.worker.mjs`, `views/`, `public/` and the 10 `libFiles`.
- **Verified against the build:**
  - `test/app.test.js`, which loads the whole app: 18 of 18 pass.
  - In replay mode (`test/tools/start-with-memory-db.js` with `API_MODE=replay` and `test/.env.test`), the 17 pages the e2e tests open and their 3 form posts (Twilio, LLM classifier, file upload) return the same status and the same page size, byte for byte, as the source app.
  - RAG ingest reads and parses a PDF, the same as the source app.
- **Not run against the build:** the Playwright e2e tests in a browser. The other unit tests load and stub single modules, which a bundle doesn't have, so they can't run against it.
- **Differences from running the source:**
  - `rag_input/` and `uploads/` are next to the build folder, not inside it. The controllers build those paths as `../rag_input` and `../uploads` from their own folder, and in a bundle that folder is the build folder.
  - Every start prints three pdf.js warnings: `Cannot access the require function`, `Cannot polyfill DOMMatrix` and `Cannot polyfill Path2D`. They concern rendering PDF pages as images, which this app doesn't do. Text extraction works.
  - Stack traces point into the bundle, for example `index.js:203541`, instead of the source files.
- **Adds:** `@vercel/ncc` as a dev dependency (18.6 MB unpacked, no dependencies of its own). No changes to the app's code.
- **Upkeep:** a new `libFiles` entry must also be added to step 2. If it isn't, the build throws at startup, which `test/app.test.js` against the build catches.

It can live in either place:

- **In hackathon-starter,** as `npm run build:prod`. Step 1 is one line in `package.json`. Steps 2 and 3 need a short copy step next to it, which repeats the 10 `libFiles` paths from `app.js`.
- **In the deployment's own repo,** as described in [Building in the deployment's repo](#building-in-the-deployments-repo). Nothing changes in hackathon-starter.

### Option 2: trace-and-copy with `@vercel/nft`, in the deployment's repo

A build script traces `require` and `import` from `app.js` with `@vercel/nft`, and copies only the files the app loads plus the four loads above. The project's files keep their layout, so the whole unit test suite can run against the build.

- **Result:** about 60 MB on disk (4,984 traced files from 355 packages, an 8.1 MB tarball).
- **Verified against the build:** all 329 unit tests pass.
- **Needs:** a 176-line build script, a 129-line runner to test the build, and a 124-line workflow to build, test and publish it. The README states hackathon-starter's primary focus as simplicity and ease of use, and a novice can't read or change that much build code during a hackathon, so it belongs in the deployment's repo.

### Building in the deployment's repo

The demo deployment already copies its own files from a separate private repo over a hackathon-starter checkout. That repo's workflow would:

1. check out hackathon-starter's `master` and apply the demo's own files;
2. build and test for Linux x64 and arm64;
3. publish the tarballs as a release in the private repo.

The host then downloads the tarball for its architecture, instead of cloning and running `npm ci`.

- **Costs:** a private repo uses the account's included Actions usage. A full build on both architectures is estimated at about 300 minutes a month, about $1.65, against $12 included on GitHub Free; arm64 runners are available to private repos. Release assets don't expire.
- **Upkeep:** if hackathon-starter starts loading a file in a way the build doesn't pick up, the demo's build tests fail, and the fix goes in the demo repo.

### Recommendation

Option 1, in the deployment's repo. It is the smallest working build, at 40.3 MB. It needs one ncc command and two copies, and no changes to the app. In the deployment's repo, hackathon-starter stays free of build steps.

Option 2 if the deployment needs the full unit test suite to run against the deployed files.
