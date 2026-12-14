// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import mermaid from 'astro-mermaid';
import starlightLinksValidator from 'starlight-links-validator';
import { CONCEPT_PAGES } from './scripts/concept-pages.mjs';
import { GUIDE_GROUPS, CONTRIBUTING_DOCS } from './scripts/guide-groups.mjs';
import { UI_SIDEBAR } from './src/data/ui-sidebar.mjs';
import { SKILLS_SIDEBAR } from './src/data/skills-sidebar.mjs';
import { CAPABILITIES_SIDEBAR } from './src/data/capabilities-sidebar.mjs';
import ndigoDark from './src/themes/ndigo-dark.json';
import ndigoLight from './src/themes/ndigo-light.json';

// https://astro.build/config
export default defineConfig({
    site: 'https://ndigo.dev',
    // Old Concepts layout; the four architecture pages are flat now.
    redirects: {
        '/concepts/architecture/environment': '/concepts/environment',
        '/concepts/architecture/lifecycle-and-ownership': '/concepts/lifecycle-and-ownership',
        '/concepts/architecture/micro-frontends': '/concepts/micro-frontends',
        '/concepts/architecture/security': '/concepts/security',
        '/concepts/architecture/agent-first': '/concepts/agent-first',
        '/concepts/style-guide/': '/reference/contributing/style-guide/',
        '/guides/package-documentation/': '/reference/contributing/package-documentation/',
        '/guides/application-conventions/': '/reference/contributing/application-conventions/',
        '/reference/skills/': '/skills/',
    },
    integrations: [
        mermaid({ autoTheme: true }),
        starlight({
            title: 'Ndigo',
            description: 'One TypeScript framework, both sides of the wire — one context, one dispatcher, one view model, shared by browser and Node.',
            favicon: '/favicon.svg',
            plugins: [starlightLinksValidator({
                exclude: ({ file }) => file.includes('/reference/api/'),
            })],
            expressiveCode: {
                themes: [ndigoDark, ndigoLight],
            },
            logo: {
                src: './src/assets/ndigo.svg',
                alt: 'Ndigo',
                replacesTitle: true,
            },
            components: {
                Header: './src/components/Header.astro',
            },
            social: [
                { icon: 'github', label: 'GitHub', href: 'https://github.com/ndigo/ndigo' },
                { icon: 'blueSky', label: 'Bluesky', href: 'https://bsky.app/profile/ndigo.dev' },
            ],
            customCss: [
                './src/styles/tokens.css',
                './src/styles/ndigo-components.css',
                './src/styles/site.css',
            ],
            head: [
                // The display face is the page title on every page. Without a
                // preload, `font-display: swap` paints that title in Inter and
                // swaps once the 26 KB font arrives — so the same page title can
                // look different from one page load to the next.
                {
                    tag: 'link',
                    attrs: {
                        rel: 'preload',
                        href: '/fonts/michroma.woff2',
                        as: 'font',
                        type: 'font/woff2',
                        crossorigin: true,
                    },
                },
                {
                    tag: 'link',
                    attrs: { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
                },
                {
                    tag: 'link',
                    attrs: { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: true },
                },
                {
                    tag: 'link',
                    attrs: {
                        rel: 'stylesheet',
                        href: 'https://fonts.googleapis.com/css2?family=Fira+Code:wght@400;500;600&family=Inter:wght@400;500;600;700&display=swap',
                    },
                },
                {
                    tag: 'link',
                    attrs: { rel: 'icon', href: '/favicon.ico', sizes: '48x48' },
                },
                {
                    tag: 'link',
                    attrs: { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
                },
                {
                    tag: 'link',
                    attrs: { rel: 'manifest', href: '/site.webmanifest' },
                },
                {
                    tag: 'meta',
                    attrs: { name: 'theme-color', content: '#0c0c1e' },
                },
            ],
            defaultLocale: 'root',
            sidebar: [
                {
                    label: 'Start Here',
                    items: [
                        { label: 'Overview', slug: 'index' },
                        { label: 'Get Started', slug: 'get-started' },
                        { label: 'Examples', slug: 'examples' },
                    ],
                },
                {
                    label: 'Guides',
                    collapsed: true,
                    items: [
                        { label: 'All Guides', link: '/guides/' },
                        ...GUIDE_GROUPS.map((group) => ({
                            label: group.label,
                            collapsed: true,
                            items: group.guides.map((guide) => ({
                                label: guide.title,
                                link: `/guides/${guide.slug}/`,
                            })),
                        })),
                    ],
                },
                {
                    label: 'Concepts',
                    items: [
                        { label: 'Concepts Map', link: '/concepts/' },
                        ...CONCEPT_PAGES.map((page) => ({
                            label: page.title,
                            slug: `concepts/${page.dest.replace(/\.md$/, '')}`,
                        })),
                    ],
                },
                {
                    label: 'Skills',
                    collapsed: true,
                    items: SKILLS_SIDEBAR,
                },
                {
                    label: 'Capabilities',
                    collapsed: true,
                    items: CAPABILITIES_SIDEBAR,
                },
                {
                    label: 'UI',
                    collapsed: true,
                    items: UI_SIDEBAR,
                },
                {
                    label: 'Reference',
                    items: [
                        { label: 'API', link: '/reference/api/' },
                        { label: 'Packages', link: '/reference/packages/' },
                        { label: 'Scaffolding', link: '/reference/scaffolding/' },
                        { label: 'Changelog', link: '/reference/changelog/' },
                        {
                            label: 'Contributing',
                            collapsed: false,
                            items: [
                                { label: 'Contributing to Ndigo', link: '/reference/contributing/' },
                                { label: 'Style Guide', link: '/reference/contributing/style-guide/' },
                                ...CONTRIBUTING_DOCS.map((doc) => ({
                                    label: doc.title,
                                    link: `/reference/contributing/${doc.slug}/`,
                                })),
                            ],
                        },
                    ],
                },
            ],
        }),
    ],
});
