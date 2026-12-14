#!/usr/bin/env node
/**
 * Syncs generated Ndigo API reference (TypeDoc markdown) into the site.
 *
 * Usage: node scripts/sync-api.mjs
 * Override source repo: NDIGO_REPO=/path/to/ndigo
 *
 * Expects `pnpm doc:api` to have run in the framework repo so that
 * `packages/<pkg>/api/` exists. In CI this is a build step.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, posix } from 'node:path';
import { slug as githubSlug } from 'github-slugger';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const REPO = process.env.NDIGO_REPO || join(ROOT, '..', 'ndigo');
// The design system lives in its own project (ndigo-ui, AD-131). Its API pages
// are read from that checkout when present, else from the framework checkout.
const UI_REPO = process.env.NDIGO_UI_REPO || join(ROOT, '..', 'ndigo-ui');
const PACKAGE_ROOTS = [
    join(REPO, 'packages'),
    ...(existsSync(join(UI_REPO, 'packages', 'ndigo-ui')) ? [join(UI_REPO, 'packages')] : []),
];
const DEST = join(ROOT, 'src', 'content', 'docs', 'reference', 'api');

/** Resolves a package directory in the first root that has it. */
function packageDir(name) {
    for (const root of PACKAGE_ROOTS) {
        if (existsSync(join(root, name))) return join(root, name);
    }
    return join(PACKAGE_ROOTS[0], name);
}

function walk(dir) {
    const out = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walk(full));
        else out.push(full);
    }
    return out;
}

/**
 * TypeDoc escapes the characters that would otherwise be Markdown syntax, so a
 * generic heading arrives as `AnnotationKey\<T\>` and a constant as
 * `DEFAULT\_ADVICE\_ORDER`. Those escapes are for a Markdown renderer that owns
 * the heading; here the heading text becomes a frontmatter `title`, where a
 * backslash is a literal character. Unescape it or every generic page title
 * ships as `Class: RingBuffer\<T\>`.
 */
function unescapeHeading(text) {
    return text.replace(/\\([<>*_|`[\]\\])/g, '$1');
}

function titleFor(filePath, content) {
    const m = content.match(/^#\s+(.+)$/m);
    if (m) return unescapeHeading(m[1].trim());
    return filePath.split('/').pop().replace(/\.md$/, '');
}

/**
 * Removes TypeDoc's own H1 from a page body.
 *
 * The heading is already the page `title` in frontmatter, which Starlight
 * renders as `h1#_top` in the display face. Leaving the Markdown heading in
 * place renders the same text twice — once in Michroma, once in Inter — on
 * every generated API page.
 */
function stripLeadingHeading(markdown) {
    const m = markdown.match(/^#\s+(.+)$/m);
    if (!m) return markdown;
    return markdown
        .replace(m[0], '')
        .replace(/^\n+/, '')
        .replace(/\n{3,}/g, '\n\n');
}

/**
 * Returns the first `## Example` section of a generated page, heading included,
 * or `null` when the page has none.
 */
function firstExampleSection(markdown) {
    const start = markdown.search(/^## Example\b/m);
    if (start === -1) return null;
    const rest = markdown.slice(start);
    const next = rest.slice(1).search(/^## /m);
    const section = next === -1 ? rest : rest.slice(0, next + 1);
    return section.trim();
}

function injectFrontmatter(content, title) {
    if (content.startsWith('---\n')) return content;
    return `---\ntitle: ${JSON.stringify(title)}\n---\n\n${content}`;
}

// Clean destination.
rmSync(DEST, { recursive: true, force: true });
mkdirSync(DEST, { recursive: true });

// If no API docs have been generated yet, generate them (requires a framework build).
const hasApi = PACKAGE_ROOTS.some((root) => readdirSync(root).some((dir) => existsSync(join(root, dir, 'api'))));
if (!hasApi) {
    console.log('  no API docs found — running pnpm doc:api in framework repo...');
    const { spawnSync } = await import('node:child_process');
    const r = spawnSync('pnpm', ['doc:api'], { cwd: REPO, stdio: 'inherit', shell: true });
    if (r.status !== 0) {
        console.error('  doc:api failed; skipping API sync.');
        process.exit(0);
    }
}

const packages = [...new Set(PACKAGE_ROOTS.flatMap((root) => readdirSync(root)))]
    .filter((dir) => existsSync(join(packageDir(dir), 'api')))
    .sort();

for (const dir of packages) {
    const srcApi = join(packageDir(dir), 'api');
    const destApi = join(DEST, dir);
    mkdirSync(destApi, { recursive: true });

    const manifest = JSON.parse(readFileSync(join(packageDir(dir), 'package.json'), 'utf8'));

    /**
     * Rewrites TypeDoc's relative `.md` links to root-relative site routes.
     * Astro routes are case-sensitive and lower-case, so every segment is
     * slugged; the `index` module is published as `exports` because its
     * directory name collides with Astro/Starlight's index handling.
     */
    const rewriteLinks = (markdown, relDir) =>
        markdown.replace(/\]\(([^)]+\.md)(#[^)]*)?\)/g, (m, linkPath, hash) => {
            const h = hash || '';
            const resolved = posix.normalize(posix.join(relDir, linkPath));
            const parts = resolved.split('/').filter(Boolean);
            const isIndexModule = parts[0] === 'index' && parts.length > 1;
            if (isIndexModule) parts[0] = 'exports';
            const slugPath = parts
                .map((seg) => {
                    const isMd = seg.toLowerCase().endsWith('.md');
                    const name = isMd ? seg.slice(0, -3) : seg;
                    return githubSlug(name);
                })
                .join('/');
            let route = slugPath;
            if (route === 'index') route = '';
            else if (route.endsWith('/index')) route = route.slice(0, -6);
            if (route !== '' && !route.endsWith('/')) route += '/';
            return `](/reference/api/${dir}/${route}${h})`;
        });

    for (const file of walk(srcApi)) {
        // Skip the package root README; we generated a module index instead.
        if (file.split('/').pop() === 'README.md' && dirname(file) === srcApi) {
            continue;
        }
        const relSrc = posix.relative(srcApi, file);
        // TypeDoc's "index" module is the package's flat export list. Its directory
        // name collides with Astro/Starlight's index handling (a file at
        // <pkg>/index/index.md is served as <pkg>/), so publish it under "exports".
        const relParts = relSrc.split('/').filter(Boolean);
        if (relParts[0] === 'index') relParts[0] = 'exports';
        const rel = relParts.join('/');
        const destFile = join(destApi, ...relParts);
        mkdirSync(dirname(destFile), { recursive: true });
        let raw = readFileSync(file, 'utf8');
        const relFile = relSrc;
        const relDir = posix.dirname(relFile);
        // TypeDoc links to README.md; Astro serves directory indexes as index.md.
        raw = raw.replace(/README\.md/g, 'index.md');
        // Prefer "Exports" over TypeDoc's "Re-exports" in module indexes.
        raw = raw.replace(/Re-exports/g, 'Exports');
        // Rename the colliding "index" module so its heading matches its route.
        if (relSrc.startsWith('index/') && file.split('/').pop() === 'README.md') {
            raw = raw.replace(/^#\s+index\s*$/m, '# Exports');
        }
        // Add a back link to the package index on module root pages.
        if (file.split('/').pop() === 'README.md') {
            raw = `[← ${manifest.name}](/reference/api/${dir}/)\n\n${raw}`;
        }
        raw = rewriteLinks(raw, relDir);
        const title = titleFor(file, raw);
        // The title now lives in frontmatter, so the body must not repeat it.
        raw = stripLeadingHeading(raw);
        const base = destFile.split('/').pop();
        const lowerBase = base.toLowerCase().replace('readme.md', 'index.md');
        const finalDest = destFile.slice(0, -base.length) + lowerBase;
        mkdirSync(dirname(finalDest), { recursive: true });
        writeFileSync(finalDest, injectFrontmatter(raw, title), 'utf8');
    }

    // Remove any root README.md that was copied despite the skip condition.
    for (const f of walk(destApi)) {
        if (f.endsWith('/README.md') && dirname(f) === destApi) rmSync(f, { force: true });
    }
    // Generate a module-level index instead of copying TypeDoc's flat root index.
    // Written after the loop so it overwrites any copied root README.md.
    // Nested modules (CLI commands, oxlint rules) are listed by their full
    // directory path, matching the routes the copy loop writes.
    const modules = walk(srcApi)
        .filter((file) => {
            if (file.split('/').pop() !== 'README.md') return false;
            const rel = posix.relative(srcApi, file);
            return rel !== 'README.md' && rel.split('/')[0] !== 'index';
        })
        .map((file) => posix.dirname(posix.relative(srcApi, file)))
        .sort();
    // TypeDoc's index module is mostly a flat echo of the module pages. Link it
    // only when it also documents symbols of its own — classes, interfaces, or
    // functions declared in the entry file — otherwise the module list already
    // covers every symbol and the second table of contents is noise.
    const indexModule = join(srcApi, 'index');
    const hasOwnExports =
        existsSync(indexModule) &&
        walk(indexModule).some((file) => file.endsWith('.md') && file !== join(indexModule, 'README.md'));
    /** Per-segment slug: nested modules keep their directory path on the site. */
    const moduleRoute = (mod) => mod.split('/').map((seg) => githubSlug(seg)).join('/');
    const moduleLines = [
        '---',
        `title: ${JSON.stringify(manifest.name)}`,
        '---',
        '',
        `[← API reference](/reference/api/)`,
        '',
        // No body H1: the frontmatter title renders it (see stripLeadingHeading).
        manifest.description ? `${manifest.description}` : '',
        '',
    ];
    // The package's cross-module example lives in `src/index.ts`. Surface it on
    // the landing page so the entry point opens with a runnable flow instead of
    // only a module list. `exports/index.md` is the link-rewritten copy, so the
    // extracted links are already site routes.
    const entryPage = join(destApi, 'exports', 'index.md');
    const entryExample = existsSync(entryPage) ? firstExampleSection(readFileSync(entryPage, 'utf8')) : null;
    if (entryExample) moduleLines.push(entryExample, '');
    if (modules.length > 0) {
        if (hasOwnExports) {
            moduleLines.push(
                `Browse by module below, or see the [flat A–Z export list](/reference/api/${dir}/exports/).`,
                ''
            );
        }
        moduleLines.push('## Modules', '');
        for (const mod of modules) {
            const modReadme = join(srcApi, ...mod.split('/'), 'README.md');
            const modTitle = titleFor(modReadme, readFileSync(modReadme, 'utf8'));
            moduleLines.push(`- [${modTitle}](/reference/api/${dir}/${moduleRoute(mod)}/)`);
        }
    } else if (existsSync(join(srcApi, 'README.md'))) {
        // Single-module package: the entry file is the only module, so TypeDoc
        // writes its classes/interfaces/functions at the api root and the root
        // README carries the only list of them. Use its sections as the body.
        const rootReadme = readFileSync(join(srcApi, 'README.md'), 'utf8');
        const sectionsAt = rootReadme.indexOf('\n## ');
        if (sectionsAt !== -1) moduleLines.push(rewriteLinks(rootReadme.slice(sectionsAt + 1), '.').trimEnd());
    }
    moduleLines.push('');
    writeFileSync(join(destApi, 'index.md'), moduleLines.join('\n'), 'utf8');
}

// Package layers (mirrors the Core Concepts guide).
const LAYERS = [
    { name: 'Foundation', dirs: ['ndigo-core', 'ndigo-util', 'ndigo-factory', 'ndigo-context', 'ndigo-boot'] },
    { name: 'Web', dirs: ['ndigo-router', 'ndigo-dispatcher', 'ndigo-view', 'ndigo-view-ejs', 'ndigo-view-webcomponent', 'ndigo-view-toon', 'ndigo-http', 'ndigo-openapi'] },
    { name: 'Platforms', dirs: ['ndigo-platform-node', 'ndigo-platform-web'] },
    { name: 'Data', dirs: ['ndigo-orm', 'ndigo-orm-drizzle', 'ndigo-cache', 'ndigo-redis'] },
    { name: 'Security', dirs: ['ndigo-auth-core', 'ndigo-auth-server', 'ndigo-auth-client', 'ndigo-rate-limit'] },
    { name: 'Async', dirs: ['ndigo-scheduler', 'ndigo-jobs', 'ndigo-locks', 'ndigo-cluster', 'ndigo-socket'] },
    { name: 'Cross-cutting', dirs: ['ndigo-log', 'ndigo-telemetry', 'ndigo-telemetry-node', 'ndigo-telemetry-web', 'ndigo-management', 'ndigo-proxy', 'ndigo-resilience', 'ndigo-flags', 'ndigo-flags-openfeature', 'ndigo-content', 'ndigo-content-i18next', 'ndigo-mcp', 'ndigo-inspect'] },
    { name: 'Browser', dirs: ['ndigo-signals', 'ndigo-host', 'ndigo-dom'] },
    { name: 'UI', dirs: ['ndigo-ui', 'ndigo-ui-web'] },
    { name: 'Tooling', dirs: ['ndigo-cli', 'ndigo-oxlint-plugin', 'ndigo-test', 'ndigo-ai', 'ndigo-ai-sdk'] },
];

// Generate index.
const indexLines = [
    '---',
    'title: "API reference"',
    'description: "Generated API reference for every Ndigo package."',
    'sidebar:',
    '  label: API reference',
    '  order: 99',
    '---',
    '',
    'Generated API reference for every Ndigo package. Pick a package to browse its modules, classes, functions, and types.',
    '',
];
const byDir = new Map(packages.map((dir) => [dir, dir]));
for (const layer of LAYERS) {
    const layerDirs = layer.dirs.filter((dir) => byDir.has(dir));
    if (layerDirs.length === 0) continue;
    indexLines.push(`## ${layer.name}`, '');
    for (const dir of layerDirs) {
        const manifest = JSON.parse(readFileSync(join(packageDir(dir), 'package.json'), 'utf8'));
        indexLines.push(`- [${manifest.name}](/reference/api/${dir}/) — ${manifest.description ?? ''}`);
    }
    indexLines.push('');
}
// Any package not listed in a layer.
const listed = new Set(LAYERS.flatMap((l) => l.dirs));
const unlisted = packages.filter((dir) => !listed.has(dir));
if (unlisted.length) {
    indexLines.push('## Other', '');
    for (const dir of unlisted) {
        const manifest = JSON.parse(readFileSync(join(packageDir(dir), 'package.json'), 'utf8'));
        indexLines.push(`- [${manifest.name}](/reference/api/${dir}/) — ${manifest.description ?? ''}`);
    }
    indexLines.push('');
}
writeFileSync(join(DEST, 'index.md'), indexLines.join('\n'), 'utf8');

console.log(`  synced API reference: ${packages.length} packages -> src/content/docs/reference/api`);