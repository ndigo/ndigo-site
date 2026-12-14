#!/usr/bin/env node
/**
 * Syncs publishable documentation from the ndigo monorepo into this site.
 *
 * Usage: npm run sync  (or: node scripts/sync-content.mjs)
 * Override source repo: NDIGO_REPO=/path/to/ndigo npm run sync
 *
 * Only content suitable for a public docs site is synced:
 *   - guides/              <- docs/guides/NN-*.md (numbered guides)
 *   - concepts/            <- ARCHITECTURE.md, STYLE_GUIDE.md, docs/architecture/*
 *   - migrations/          <- docs/migrations/*
 *   - reference/           <- CHANGELOG.md, CONTRIBUTING.md
 *
 * Internal docs (plans, audits, decisions, docs/reference) are intentionally
 * NOT synced — they stay in the framework repo. Synced files are gitignored;
 * hand-authored pages (index.mdx, get-started.md, *-index.mdx) are committed.
 */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join, basename, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONCEPT_PAGES } from './concept-pages.mjs';
import { EXTERNAL_REPOS, packageMeta } from './external-repos.mjs';
import { renderPreReleaseAlert } from '../src/components/pre-release-alert.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const REPO = process.env.NDIGO_REPO || join(ROOT, '..', 'ndigo');
// The design system lives in its own project (ndigo-ui, AD-131); fall back to
// the framework checkout while it still carries the package.
const UI_REPO = process.env.NDIGO_UI_REPO || join(ROOT, '..', 'ndigo-ui');
const UI_ROOT = existsSync(join(UI_REPO, 'packages', 'ndigo-ui'))
    ? join(UI_REPO, 'packages', 'ndigo-ui')
    : join(REPO, 'packages', 'ndigo-ui');
const DOCS = join(ROOT, 'src', 'content', 'docs');

function ensureDir(p) { mkdirSync(p, { recursive: true }); }

function hasFrontmatter(text) { return /^---\s*\n/.test(text); }

function titleFrom(text, fallback) {
    const m = text.match(/^#\s+(.+)$/m);
    return m ? m[1].trim() : fallback;
}

function injectFrontmatter(text, fallbackTitle, extra = {}, titleOverride = '') {
    if (hasFrontmatter(text)) return text;
    const rawTitle = titleFrom(text, fallbackTitle);
    const title = (titleOverride || rawTitle).replace(/`/g, '');
    // Strip the first H1 from the body so the title is not rendered twice
    // (Starlight renders the frontmatter title as the page H1).
    let body = text.replace(/^#\s+[^\n]*\n+/, '');
    const lines = ['---', `title: ${JSON.stringify(title)}`];
    for (const [k, v] of Object.entries(extra)) {
        lines.push(`${k}: ${typeof v === 'string' ? JSON.stringify(v) : v}`);
    }
    lines.push('---', '');
    return lines.join('\n') + body;
}

function rewriteLinks(text) {
    const replacements = [
        // Repo-root documents.
        [/\.\.\/\.\.\/ARCHITECTURE\.md/g, '/concepts/architecture-overview/'],
        [/\.\.\/ARCHITECTURE\.md/g, '/concepts/architecture-overview/'],
        [/\.\.\/\.\.\/STYLE_GUIDE\.md/g, '/reference/contributing/style-guide/'],
        [/\.\.\/STYLE_GUIDE\.md/g, '/reference/contributing/style-guide/'],
        [/\.\.\/\.\.\/CONTRIBUTING\.md/g, '/reference/contributing/'],
        [/\.\.\/CONTRIBUTING\.md/g, '/reference/contributing/'],
        [/\.\.\/\.\.\/CHANGELOG\.md/g, '/reference/changelog/'],
        [/\.\.\/CHANGELOG\.md/g, '/reference/changelog/'],
        [/\.\.\/\.\.\/API\.md/g, 'https://github.com/ndigo/ndigo/blob/main/API.md'],
        [/\.\.\/API\.md/g, 'https://github.com/ndigo/ndigo/blob/main/API.md'],
        [/\.\.\/\.\.\/BENCHMARKS\.md/g, 'https://github.com/ndigo/ndigo/blob/main/BENCHMARKS.md'],
        [/\.\.\/BENCHMARKS\.md/g, 'https://github.com/ndigo/ndigo/blob/main/BENCHMARKS.md'],
        [/\]\(BENCHMARKS\.md(#[^)]*)?\)/g, '](https://github.com/ndigo/ndigo/blob/main/BENCHMARKS.md$1)'],
        // Subdirectory docs linked from the changelog; no site page exists for them.
        [/\]\((?:\.\/)?benchmarks\/agent\/README\.md(#[^)]*)?\)/g, '](https://github.com/ndigo/ndigo/blob/main/benchmarks/agent/README.md$1)'],
        [/\.\/ARCHITECTURE\.md/g, '/concepts/architecture-overview/'],
        [/\.\/STYLE_GUIDE\.md/g, '/reference/contributing/style-guide/'],
        [/\.\/CONTRIBUTING\.md/g, '/reference/contributing/'],
        // Contributor standards: sibling links and docs/guides/ paths.
        [/\]\((?:\.\.\/)*(?:\.\/)?(?:docs\/)?guides\/package-documentation\.md(#[^)]*)?\)/g, '](/reference/contributing/package-documentation/$1)'],
        [/\]\((?:\.\.\/)*(?:\.\/)?(?:docs\/)?guides\/application-conventions\.md(#[^)]*)?\)/g, '](/reference/contributing/application-conventions/$1)'],
        [/\]\((?:\.\/)?package-documentation\.md(#[^)]*)?\)/g, '](/reference/contributing/package-documentation/$1)'],
        [/\]\((?:\.\/)?application-conventions\.md(#[^)]*)?\)/g, '](/reference/contributing/application-conventions/$1)'],
        [/\.\/CHANGELOG\.md/g, '/reference/changelog/'],
        // A guide's sibling README is the guides index (docs/guides/README.md).
        [/\]\(README\.md(#[^)]*)?\)/g, '](/guides/$1)'],
        [/\.\/API\.md/g, 'https://github.com/ndigo/ndigo/blob/main/API.md'],
        [/\.\/README\.md/g, '/'],
        // Internal indexes: keep the path on GitHub for contributors reading
        // the repo, not for visitors (decision docs are not published).
        [/\.\/docs\/decisions\/README\.md/g, 'https://github.com/ndigo/ndigo/blob/main/docs/decisions/README.md'],
        [/docs\/decisions\/README\.md/g, 'https://github.com/ndigo/ndigo/blob/main/docs/decisions/README.md'],
        [/(?:\.\/)?docs\/guides\/README\.md/g, '/guides/'],
        [/\]\((?:\.\.\/)*(?:\.\/)?src\/oxlint\/README\.md(#[^)]*)?\)/g, '](https://github.com/ndigo/ndigo/blob/main/src/oxlint/README.md$1)'],
        [/\]\((?:\.\.\/)*(?:\.\/)?tools\/generators\/README\.md(#[^)]*)?\)/g, '](https://github.com/ndigo/ndigo/blob/main/tools/generators/README.md$1)'],
    ];
    for (const [re, to] of replacements) {
        text = text.replace(re, to);
    }
    // Guide-to-guide links: ](NN-slug.md), ](./NN-slug.md), ../guides/NN-slug.md,
    // and ../../docs/guides/NN-slug.md all become /guides/NN-slug/.
    const guideSlugs = new Set(JSON.parse(readFileSync(join(REPO, 'docs', 'guides', 'guides.json'), 'utf8')).groups.flatMap((g) => g.guides.map((x) => x.slug)));
    text = text.replace(/\]\((?:\.\.\/)*(?:\.\/)?(?:docs\/)?guides\/([a-z0-9][a-z0-9-]*)\.md(#[^)]*)?\)/g, (m, slug, hash) => {
        if (!guideSlugs.has(slug)) return m;
        return `](/guides/${slug}/${hash || ''})`;
    });
    text = text.replace(/\]\((\.\/)?([a-z0-9][a-z0-9-]*)\.md(#[^)]*)?\)/g, (m, dot, slug, hash) => {
        if (!guideSlugs.has(slug)) return m;
        return `](/guides/${slug}/${hash || ''})`;
    });
    // The package map is repo-only; its public equivalent is the generated
    // packages inventory. Map it before the generic architecture flatten,
    // which would otherwise point at an unpublished /concepts/package-map/.
    text = text.replace(/\]\((?:\.\/)?(?:docs\/)?(?:\.\.\/)*architecture\/package-map\.md(#[^)]*)?\)/g, '](/reference/packages/$1)');
    // Architecture topics are flattened into concepts/.
    text = text.replace(/\]\((?:\.\.\/)*(?:\.\/)?(?:docs\/)?architecture\/([a-z0-9-]+)\.md(#[^)]*)?\)/g, (m, name, hash) => {
        return `](/concepts/${name}/${hash || ''})`;
    });
    // Sibling concept pages are flattened too: ./design-principles.md →
    // /concepts/design-principles/. Match only registered concept destinations
    // so unrelated relative links are left alone.
    for (const page of CONCEPT_PAGES) {
        const dest = page.dest.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const base = page.dest.replace(/\.md$/, '');
        text = text.replace(new RegExp(`\\]\\(\\./${dest}(#[^)]*)?\\)`, 'g'), (m, hash) => {
            return `](/concepts/${base}/${hash || ''})`;
        });
    }
    // Rewrite ./docs/README.md
    text = text.replace(/\]\((\.\/)?docs\/README\.md\)/g, '](/reference/contributing/)');
    // Rewrite any remaining docs/...md links to GitHub
    text = text.replace(/\]\((docs\/[A-Za-z0-9_./-]+\.md)(#[^)]*)?\)/g, (m, path, hash) => {
        const h = hash || '';
        return `](https://github.com/ndigo/ndigo/blob/main/${path}${h})`;
    });
    // Scrub internal decision-record links and ADR identifiers. The framework
    // repo is private, so ADR ids and links to docs/decisions are not
    // publishable; replace them with neutral prose.
    text = text.replace(/\[[^\]]*\]\((?:\.\.\/)*(?:docs\/)?decisions\/[^)]*\.md(#[^)]*)?\)/g, 'a prior decision record');
    text = text.replace(/\bAD-\d+\b/g, 'a prior decision');
    text = text.replace(/\bSEC(?:-AUD\d+)?-\d+\b/g, 'a security finding');
    // The consumer demo repo is private too; its public equivalent is the
    // Examples page.
    text = text.replace(/\]\((?:https?:\/\/)?github\.com\/ndigo\/ndigo-demo[^)]*\)/g, '](/examples/)');
    // Generic fallback: rewrite any remaining relative .md links to GitHub
    text = text.replace(/\]\((\.\.\/)+([^)]+\.md)(#[^)]*)?\)/g, (m, dots, path, hash) => {
        const h = hash || '';
        return `](https://github.com/ndigo/ndigo/blob/main/${path}${h})`;
    });
    // Non-markdown repo assets (schemas, generated data, internal source
    // files) live on GitHub.
    text = text.replace(/\]\((?:\.\.\/)+(packages|scripts|apps|agent-local|src)\/([^)\s]+)\)/g, (m, dir, path) => {
        return `](https://github.com/ndigo/ndigo/blob/main/${dir}/${path})`;
    });
    return text;
}

/**
 * The framework keeps its Status note as a plain blockquote for GitHub readers.
 * The site renders the canonical pre-release alert instead.
 */
function transformPreReleaseNote(text) {
    if (!text.includes('**Status:** Ndigo is pre-1.0.')) return text;
    const transformed = text.replace(
        /> \*\*Status:\*\* Ndigo is pre-1\.0\.[\s\S]*?`1\.0\.0`\./,
        renderPreReleaseAlert(),
    );
    if (transformed === text) {
        console.warn('  pre-release Status note found but not transformed');
    }
    return transformed;
}

function copyMd(srcFile, destFile, extra = {}, titleOverride = '') {
    ensureDir(join(destFile, '..'));
    const raw = readFileSync(srcFile, 'utf8');
    const fallback = basename(srcFile, extname(srcFile));
    const rewritten = rewriteLinks(transformPreReleaseNote(raw));
    writeFileSync(destFile, injectFrontmatter(rewritten, fallback, extra, titleOverride), 'utf8');
}

function cleanDir(p) {
    try { rmSync(p, { recursive: true, force: true }); } catch {}
    ensureDir(p);
}

function syncGuides() {
    const srcDir = join(REPO, 'docs', 'guides');
    const destDir = join(DOCS, 'guides');
    // Remove previously synced guides (keep hand-authored files such as index.mdx).
    for (const f of readdirSync(destDir)) {
        if (f.endsWith('.md')) rmSync(join(destDir, f), { force: true });
    }
    const manifest = JSON.parse(readFileSync(join(srcDir, 'guides.json'), 'utf8'));
    let order = 0;
    for (const group of manifest.groups) {
        for (const guide of group.guides) {
            const srcPath = join(srcDir, `${guide.slug}.md`);
            if (!existsSync(srcPath)) continue;
            copyMd(srcPath, join(destDir, `${guide.slug}.md`), { order: order++ });
        }
    }
    console.log('  synced guides');
}

function syncConcepts() {
    const destDir = join(DOCS, 'concepts');
    ensureDir(destDir);
    // Every .md in concepts/ is generated; index.mdx is hand-authored.
    for (const f of readdirSync(destDir)) {
        if (f.endsWith('.md')) rmSync(join(destDir, f), { force: true });
    }
    // Remove the old subfolder layout from earlier syncs.
    rmSync(join(destDir, 'architecture'), { recursive: true, force: true });

    for (const page of CONCEPT_PAGES) {
        const src = join(REPO, page.src);
        try {
            if (!statSync(src).isFile()) continue;
            copyMd(src, join(destDir, page.dest), { description: page.description }, page.title);
        } catch {
            console.warn(`  skipped missing concept: ${page.src}`);
        }
    }
    console.log('  synced concepts');
}

function syncReferenceTopLevel() {
    const pairs = [
        ['CHANGELOG.md', join(DOCS, 'reference', 'changelog.md')],
        ['CONTRIBUTING.md', join(DOCS, 'reference', 'contributing.md')],
        ['STYLE_GUIDE.md', join(DOCS, 'reference', 'contributing', 'style-guide.md')],
    ];
    for (const [name, dest] of pairs) {
        try {
            if (statSync(join(REPO, name)).isFile()) {
                ensureDir(join(dest, '..'));
                copyMd(join(REPO, name), dest);
            }
        } catch (e) { console.error('  ERROR copying', name, ':', e.message); }
    }
    console.log('  synced reference docs');
}

function syncContributing() {
    const destDir = join(DOCS, 'reference', 'contributing');
    ensureDir(destDir);
    // Remove previously synced contributing docs (keep the hand-authored
    // contributing.md index and the Style Guide, which is synced above).
    try {
        const manifest = JSON.parse(readFileSync(join(REPO, 'docs', 'guides', 'guides.json'), 'utf8'));
        const docs = manifest.contributing ?? [];
        const slugs = new Set(docs.map((d) => `${d.slug}.md`));
        for (const f of readdirSync(destDir)) {
            if (f.endsWith('.md') && f !== 'contributing.md' && f !== 'style-guide.md' && slugs.has(f)) {
                rmSync(join(destDir, f), { force: true });
            }
        }
        for (const doc of docs) {
            const srcPath = join(REPO, 'docs', 'guides', `${doc.slug}.md`);
            if (!existsSync(srcPath)) continue;
            copyMd(srcPath, join(destDir, `${doc.slug}.md`), {}, doc.title);
        }
        console.log('  synced contributing docs');
    } catch (e) {
        console.warn('  skipped contributing docs:', e.message);
    }
}

function syncTokens() {
    const pairs = [
        [join(UI_ROOT, 'tokens', 'ndigo-tokens.css'), join(ROOT, 'src', 'styles', 'ndigo-tokens.css')],
        [join(UI_ROOT, 'theme', 'base.css'), join(ROOT, 'src', 'styles', 'ndigo-base.css')],
    ];
    for (const [src, dest] of pairs) {
        try {
            if (statSync(src).isFile()) {
                ensureDir(join(dest, '..'));
                writeFileSync(dest, readFileSync(src, 'utf8'), 'utf8');
            }
        } catch { /* skip missing */ }
    }
    console.log('  synced tokens');
}

function syncPackages() {
    const pkgsDir = join(REPO, 'packages');
    const dirs = readdirSync(pkgsDir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort();
    const cards = [];
    for (const dir of dirs) {
        let meta = {};
        try { meta = JSON.parse(readFileSync(join(pkgsDir, dir, 'package.json'), 'utf8')); }
        catch { continue; }
        if (!meta.name) continue;
        const desc = (meta.description || '').replace(/\s+/g, ' ').trim();
        const short = desc.length > 140 ? desc.slice(0, 137) + '...' : desc;
        const escPkg = (v) => v.replace(/"/g, '&quot;');
        cards.push(`\t<LinkCard title="${escPkg(meta.name)}" href="https://github.com/ndigo/ndigo/tree/main/packages/${dir}" description="${escPkg(short)}" />`);
    }
    const externalCards = EXTERNAL_REPOS.flatMap((repo) => {
        if (!existsSync(join(repo.dir, 'package.json'))) {
            console.warn(`  skipped external package card: ${repo.dir} not found`);
            return [];
        }
        const meta = packageMeta(repo);
        const desc = meta.description.replace(/\s+/g, ' ').trim();
        const short = desc.length > 140 ? desc.slice(0, 137) + '...' : desc;
        const escPkg = (v) => v.replace(/"/g, '&quot;');
        return [`\t<LinkCard title="${escPkg(meta.name)}" href="${repo.repo}" description="${escPkg(short)}" />`];
    });
    const body = [
        '---',
        'title: Packages',
        'description: Ndigo package index.',
        '---',
        '',
        "import { LinkCard, CardGrid } from '@astrojs/starlight/components';",
        '',
        'Ndigo is a monorepo of focused packages, plus standalone tools that live',
        'in their own repositories. Add only what your app needs.',
        '',
        '<CardGrid>',
        cards.join('\n'),
        '</CardGrid>',
        ...(externalCards.length > 0
            ? [
                  '',
                  '## Standalone tools',
                  '',
                  'These repositories ship on their own cadence and are not published',
                  'from the framework monorepo. See [Scaffolding](/reference/scaffolding/),',
                  '[Agent Skills](/skills/), and [Capabilities](/capabilities/) for their site pages.',
                  '',
                  '<CardGrid>',
                  externalCards.join('\n'),
                  '</CardGrid>',
              ]
            : []),
        '',
        '> Generated API reference (TypeDoc) is published per package under',
        '> `packages/<name>/api/` in the framework repo.',
        '',
    ].join('\n');
    ensureDir(join(DOCS, 'reference'));
    writeFileSync(join(DOCS, 'reference', 'packages.mdx'), body, 'utf8');
    console.log('  synced packages');
}

function syncExamples() {
    const appsDir = join(REPO, 'apps');
    const dirs = readdirSync(appsDir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && /^\d{2}-/.test(e.name))
        .map((e) => e.name)
        .sort();
    const cards = [];
    for (const dir of dirs) {
        const readmePath = join(appsDir, dir, 'README.md');
        let title = dir;
        let desc = '';
        try {
            const raw = readFileSync(readmePath, 'utf8');
            const h1 = raw.match(/^#\s+(.+)$/m);
            if (h1) {
                title = h1[1].trim();
                // Drop the package/app-id prefix ("@ndigo/hello — Ndigo Hello"
                // -> "Ndigo Hello"); keep single-segment titles as-is.
                const parts = title.split(/\s*—\s*/);
                if (parts.length > 1) title = parts[parts.length - 1].trim();
            }
            const bq = raw.match(/^>\s*(.+)$/m);
            if (bq) desc = bq[1].trim();
            else {
                const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
                const idx = lines.findIndex((l) => l.startsWith('#'));
                if (idx >= 0 && lines[idx + 1]) desc = lines[idx + 1];
            }
        } catch { /* skip */ }
        // Strip Markdown (links, backticks, emphasis) so it does not leak
        // into the card description attribute.
        desc = desc
            .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
            .replace(/`([^`]+)`/g, '$1')
            .replace(/\*{1,3}([^*]+)\*{1,3}/g, '$1')
            .replace(/_{1,3}([^_]+)_{1,3}/g, '$1')
            .replace(/\s+/g, ' ')
            .trim();
        // Truncate at a sentence or word boundary, never mid-word.
        if (desc.length > 140) {
            const sentence = desc.match(/^(.{20,140}?[.!?])(?:\s|$)/);
            if (sentence) {
                desc = sentence[1];
            } else {
                const cut = desc.slice(0, 137);
                const lastSpace = cut.lastIndexOf(' ');
                desc = (lastSpace > 40 ? cut.slice(0, lastSpace) : cut).trim() + '…';
            }
        }
        const short = desc;
        const esc = (v) => v.replace(/"/g, '&quot;');
        cards.push(`\t<LinkCard title="${esc(title)}" href="https://github.com/ndigo/ndigo/tree/main/apps/${dir}" description="${esc(short)}" />`);
    }
    const body = [
        '---',
        'title: Examples',
        'description: Demo applications built with Ndigo.',
        '---',
        '',
        "import { LinkCard, CardGrid } from '@astrojs/starlight/components';",
        '',
        'These are runnable reference implementations, not tutorials. Start with',
        '[Get Started](/get-started/) if you are new, or read',
        '[Core Concepts & Mental Model](/guides/core-concepts/) for the model;',
        'then open the app that matches what you are building.',
        '',
        '<CardGrid>',
        cards.join('\n'),
        '</CardGrid>',
        '',
    ].join('\n');
    writeFileSync(join(DOCS, 'examples.mdx'), body, 'utf8');
    console.log('  synced examples');
}

// Remove legacy synced/ dump from Phase 1
try { rmSync(join(DOCS, 'synced'), { recursive: true, force: true }); } catch {}

ensureDir(join(DOCS, 'guides'));
ensureDir(join(DOCS, 'concepts'));
ensureDir(join(DOCS, 'reference'));
ensureDir(join(DOCS, 'reference', 'contributing'));

syncGuides();
syncConcepts();
syncReferenceTopLevel();
syncContributing();
syncTokens();
syncPackages();
syncExamples();

console.log(`Synced publishable content from ${REPO}`);
