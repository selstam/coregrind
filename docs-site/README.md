# CoreGrind documentation site

An [Astro Starlight](https://starlight.astro.build/) site for riders and people who run their own CoreGrind instance. Design notes, decision records, developer setup and CoreGrind Hub stay out of it.

It is a standalone npm package, not part of the root workspaces, so its dependencies stay out of the app's lockfile.

```bash
cd docs-site
npm ci
npm run dev      # http://localhost:4321/coregrind/
npm run build    # static output in docs-site/dist
```

Pages live in `src/content/docs/`. Each top-level folder is one sidebar section, generated automatically. Link between pages with root paths such as `/riding/strava/`; the build adds the `/coregrind` base path from `astro.config.mjs`. In the `hero` links in `index.mdx`, use relative paths such as `getting-started/introduction/`.

GitHub Pages hosts the site at https://selstam.github.io/coregrind/. A push to `main` on GitHub that changes `docs-site/` deploys it.
