#!/usr/bin/env node
/**
 * Syncs the standalone repositories into Reference and Skills pages.
 *
 * Usage: npm run sync:external  (or: node scripts/sync-external.mjs)
 * Override sources:
 *   CREATE_NDIGO_APP_REPO=/path/to/create-ndigo-app
 *   NDIGO_SKILLS_REPO=/path/to/ndigo-skills
 *
 * Writes (gitignored):
 *   src/content/docs/reference/scaffolding.md  <- create-ndigo-app/README.md
 *   src/content/docs/skills/index.md           <- ndigo-skills/README.md
 *   src/content/docs/skills/<id>.md            <- <id>/SKILL.md
 *   src/data/skills-sidebar.mjs
 *
 * Both repositories are canonical. This script only normalizes their README
 * content for the site; it fails when a checkout is missing so the sidebar
 * never links to a page that was not generated.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    capabilityTitle,
    injectFrontmatter,
    readCapabilities,
    readSkills,
    skillCapabilityIds,
} from './catalogue-data.mjs';
import { CREATE_NDIGO_APP, NDIGO_SKILLS } from './external-repos.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEST = join(ROOT, 'src', 'content', 'docs', 'reference');
const DOCS_SKILLS = join(ROOT, 'src', 'content', 'docs', 'skills');
const DATA = join(ROOT, 'src', 'data');

let failed = false;

function fail(message) {
    console.error(`  ERROR ${message}`);
    failed = true;
}

function readRepoFile(repo, rel) {
    const path = join(repo.dir, rel);
    if (!existsSync(path)) {
        fail(`${repo.id} is missing ${rel} (expected at ${repo.dir})`);
        return null;
    }
    return readFileSync(path, 'utf8');
}

/** Removes the centered logo block both READMEs open with. */
function stripLeadingLogo(text) {
    return text.replace(/^<p align="center">[\s\S]*?<\/p>\s*/i, '');
}

function stripFirstH1(text) {
    return text.replace(/^#\s+[^\n]*\n+/, '');
}

/**
 * Rewrites relative README links. Known site pages win; everything else points
 * at the standalone repository so the generated page never has dead links.
 */
function rewriteLinks(text, repo, siteLinks = {}) {
    return text.replace(/\]\(([^)\s]+)\)/g, (match, href) => {
        if (/^(?:https?:|mailto:|#|\/)/i.test(href)) return match;
        const [path, hash] = href.split('#');
        if (siteLinks[path]) return `](${siteLinks[path]}${hash ? `#${hash}` : ''})`;
        const base = href.endsWith('/') ? 'tree' : 'blob';
        return `](${repo.repo}/${base}/main/${href})`;
    });
}

/** Replaces one level-two section, keeping the surrounding document. */
function replaceSection(markdown, heading, replacement) {
    const start = markdown.indexOf(heading);
    if (start === -1) return markdown;
    const rest = markdown.slice(start + heading.length);
    const next = rest.search(/^##\s/m);
    const end = next === -1 ? markdown.length : start + heading.length + next;
    return `${markdown.slice(0, start)}${replacement.trimEnd()}\n\n${markdown.slice(end)}`;
}

/** Removes one level-two section and its body. */
function removeSection(markdown, heading) {
    const start = markdown.indexOf(heading);
    if (start === -1) return markdown;
    const rest = markdown.slice(start + heading.length);
    const next = rest.search(/^##\s/m);
    const end = next === -1 ? markdown.length : start + heading.length + next;
    return `${markdown.slice(0, start)}${markdown.slice(end)}`;
}

/** The first level-one heading, used as the page title. */
function firstH1(text) {
    const match = /^#\s+(.+)$/m.exec(text);
    return match ? match[1].trim() : null;
}

/** Renders one skill page from its SKILL.md, with cross-links to capabilities. */
function skillPage(skill, capabilities) {
    const title = firstH1(skill.body) ?? skill.id;
    const body = skill.body.replace(/^\s*#\s+[^\n]*\n+/, '').trimStart();
    const meta = [`**Skill** \`${skill.id}\``];
    if (skill.meta.compatibility) meta.push(`Compatibility \`${skill.meta.compatibility}\``);
    if (skill.meta.package) meta.push(`Ships with \`${skill.meta.package}\``);

    const related = skillCapabilityIds(skill, capabilities);
    const lines = [
        '---',
        `title: ${JSON.stringify(title)}`,
        `description: ${JSON.stringify(skill.meta.description || '')}`,
        '---',
        '',
        meta.join(' · '),
        '',
        body.trimEnd(),
    ];
    if (related.length > 0) {
        lines.push(
            '',
            '## Related capabilities',
            '',
            ...related.map((id) => `- [${capabilityTitle(id)}](/capabilities/${id}/)`)
        );
    }
    lines.push(
        '',
        '## Source',
        '',
        `This page is generated from [\`${skill.id}/SKILL.md\`](${NDIGO_SKILLS.repo}/blob/main/${skill.id}/SKILL.md).`
    );
    return lines.join('\n') + '\n';
}

function syncScaffolding() {
    const readme = readRepoFile(CREATE_NDIGO_APP, 'README.md');
    if (readme === null) return;

    let body = stripFirstH1(stripLeadingLogo(readme));
    const start = body.indexOf('## Installation');
    if (start !== -1) body = body.slice(start);
    // Maintainer-facing sections and the stale generated-API note stay in the
    // repository; the site page covers installation, usage, and the
    // design-system pointer.
    const cut = body.search(/^## (?:API|Development|Maintaining|Contributing|License)\s/m);
    if (cut !== -1) body = body.slice(0, cut);
    body = rewriteLinks(body, CREATE_NDIGO_APP, {
        '../../docs/guides/91-application-conventions.md': '/reference/contributing/application-conventions/',
    });

    body = body.trimEnd();
    body += [
        '',
        '',
        '## Source',
        '',
        `This page is generated from the [\`create-ndigo-app\` README](${CREATE_NDIGO_APP.repo}#readme).`,
        `For development and release history, see the [repository](${CREATE_NDIGO_APP.repo}).`,
        '',
    ].join('\n');

    writeFileSync(join(DEST, 'scaffolding.md'), injectFrontmatter(body, 'Scaffolding', CREATE_NDIGO_APP.description), 'utf8');
    console.log('  synced scaffolding');
}

function syncSkills() {
    const readme = readRepoFile(NDIGO_SKILLS, 'README.md');
    if (readme === null) return;

    const skills = readSkills();
    const capabilities = readCapabilities();

    let body = stripFirstH1(stripLeadingLogo(readme));
    // Maintainer-facing sections stay in the repository; the site covers usage.
    body = removeSection(body, '## Working on a skill');
    body = removeSection(body, '## Syncing into the monorepo');
    const table = [
        '## Skills',
        '',
        "The table is generated from each skill's frontmatter.",
        '',
        '| Skill | What it does | Ships with |',
        '| :--- | :--- | :--- |',
        ...skills.map((skill) => {
            const description = (skill.meta.description || '').replace(/\|/g, '\\|');
            const pkg = skill.meta.package ? `\`${skill.meta.package}\`` : '—';
            return `| [\`${skill.id}\`](/skills/${skill.id}/) | ${description} | ${pkg} |`;
        }),
    ].join('\n');
    body = replaceSection(body, '## Skills', table);
    body = rewriteLinks(body, NDIGO_SKILLS);

    body = body.trimEnd();
    body += [
        '',
        '',
        '## Source',
        '',
        `This page is generated from the [\`ndigo-skills\` README](${NDIGO_SKILLS.repo}#readme) and each skill's frontmatter.`,
        `Browse every skill in the [repository](${NDIGO_SKILLS.repo}).`,
        '',
    ].join('\n');

    rmSync(DOCS_SKILLS, { recursive: true, force: true });
    mkdirSync(DOCS_SKILLS, { recursive: true });
    writeFileSync(join(DOCS_SKILLS, 'index.md'), injectFrontmatter(body, 'Agent Skills', NDIGO_SKILLS.description), 'utf8');
    for (const skill of skills) {
        writeFileSync(join(DOCS_SKILLS, `${skill.id}.md`), skillPage(skill, capabilities), 'utf8');
    }

    // The single Reference page is retired; remove a stale copy from old syncs.
    rmSync(join(DEST, 'skills.md'), { force: true });

    const sidebar = [
        '// Generated by sync-external.mjs — do not edit by hand.',
        `export const SKILLS_SIDEBAR = ${JSON.stringify(
            [
                { label: 'Overview', slug: 'skills' },
                ...skills.map((skill) => ({ label: skill.id, slug: `skills/${skill.id}` })),
            ],
            null,
            4
        )};`,
        '',
    ].join('\n');
    mkdirSync(DATA, { recursive: true });
    writeFileSync(join(DATA, 'skills-sidebar.mjs'), sidebar, 'utf8');
    console.log(`  synced agent skills (${skills.length} skills)`);
}

mkdirSync(DEST, { recursive: true });
syncScaffolding();
syncSkills();

if (failed) {
    console.error('External repository sync failed; check the paths above.');
    process.exit(1);
}

console.log('Synced standalone repositories into site pages');
