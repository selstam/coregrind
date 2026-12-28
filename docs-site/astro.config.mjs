import { defineConfig } from 'astro/config'
import starlight from '@astrojs/starlight'

// The public address. For a custom domain, set `site` to it and `base` to '/'.
const site = 'https://selstam.github.io'
const base = '/coregrind'

// Astro does not add `base` to links in Markdown. This does, so pages can link to `/riding/strava/`.
const baseLinks = {
  name: 'base-links',
  hooks: {
    'astro:config:setup': ({ config }) => {
      const prefix = base.replace(/\/$/, '')
      config.markdown.processor.options.hastPlugins.push({
        name: 'base-links',
        element: {
          filter: ['a'],
          visit(node, context) {
            const href = node.properties?.href
            if (typeof href === 'string' && /^\/(?!\/)/.test(href)) context.setProperty(node, 'href', prefix + href)
          },
        },
      })
    },
  },
}

export default defineConfig({
  site,
  base,
  // There is no front page; the site opens on the introduction.
  redirects: { '/': `${base.replace(/\/$/, '')}/getting-started/introduction/` },
  integrations: [
    baseLinks,
    starlight({
      title: 'CoreGrind',
      description: 'Guides for riding with CoreGrind and running your own instance.',
      sidebar: [
        { label: 'Getting started', items: [{ autogenerate: { directory: 'getting-started' } }] },
        { label: 'Riding', items: [{ autogenerate: { directory: 'riding' } }] },
        { label: 'Self-hosting', items: [{ autogenerate: { directory: 'self-hosting' } }] },
        { label: 'Reference', items: [{ autogenerate: { directory: 'reference' } }] },
      ],
    }),
  ],
})
