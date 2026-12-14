# Spec Delta

## MODIFIED Requirements

### Requirement: The built component browser is served at /nightshift

The api SHALL serve the static Storybook build from the root `apps/api/bundlePaths.ts` names, at `/nightshift/`, for
`GET` and `HEAD`. A file whose name has a content hash, which is a file after `/nightshift/assets/` named
`<name>-<hash>.<extension>`, SHALL be sent with `Cache-Control: public, max-age=31536000, immutable`. Every other file,
including `index.html`, `iframe.html`, `index.json`, the manifests, and the fixed-name files Storybook writes for its
manager and its addons, SHALL be sent with `Cache-Control: no-cache` and no `CDN-Cache-Control`, so a deploy never
leaves a stale manager at the edge. Every response for a path after `/nightshift/` SHALL set its own content security
policy, which allows the app's own frame sources, so the manager can frame its own preview and a story can frame what
the app frames, allows `frame-ancestors 'self'`, and restricts `object-src` to none and `base-uri` and `form-action` to
this origin, and SHALL send `X-Robots-Tag: noindex`. The sitemap, `llms.txt`, and `llms-full.txt` SHALL NOT list a
`/nightshift` url. If the build is missing, which is the normal state in local development, every other route SHALL keep
working and a `/nightshift` request SHALL respond 404.

#### Scenario: A hashed preview asset is cached for a year

- **WHEN** a file such as `/nightshift/assets/iframe-B2xT9kQa.js` is served
- **THEN** its `Cache-Control` is `public, max-age=31536000, immutable`

#### Scenario: The manager revalidates

- **WHEN** `/nightshift/sb-manager/runtime.js` or `/nightshift/index.json` is served
- **THEN** its `Cache-Control` is `no-cache`, so the next deploy's manager reaches the browser on its next request

#### Scenario: The manager frames its own preview

- **WHEN** a browser opens `/nightshift/` and the manager loads `/nightshift/iframe.html` in its preview frame
- **THEN** the preview's policy allows `frame-ancestors 'self'`, and the story renders inside the frame

#### Scenario: Every other page still blocks framing

- **WHEN** any page outside `/nightshift` and the topic widget's route after `/embed/topics/` responds
- **THEN** its policy still sends `frame-ancestors 'none'`

#### Scenario: The component browser is not indexed

- **WHEN** a crawler fetches `/nightshift/`
- **THEN** the response has `X-Robots-Tag: noindex`, and neither the sitemap nor the llms files name it

#### Scenario: The api runs with no component browser built

- **WHEN** the server starts with no built component browser and a request arrives for `/nightshift/`
- **THEN** every other route works, and the request responds 404 without an unhandled error
