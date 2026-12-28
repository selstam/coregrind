# CoreGrind documentation site

An [Astro Starlight](https://starlight.astro.build/) site for riders and people who run their own CoreGrind instance. Design notes, decision records, developer setup and CoreGrind Hub stay out of it.

It is a standalone npm package, not part of the root workspaces, so its dependencies stay out of the app's lockfile.

```bash
cd docs-site
npm ci
npm run dev      # http://localhost:4321
npm run build    # static output in docs-site/dist
```

Pages live in `src/content/docs/`. Each top-level folder is one sidebar section, generated automatically.
