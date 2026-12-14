#!/usr/bin/env node
/**
 * Syncs the capability catalog into the /capabilities section.
 *
 * Usage: npm run sync:capabilities  (or: node scripts/sync-capabilities.mjs)
 * Override source repo: NDIGO_REPO=/path/to/ndigo
 *
 * Writes (gitignored):
 *   src/content/docs/capabilities/index.md   <- capability manifests
 *   src/content/docs/capabilities/<id>.md    <- <id>/capability.json
 *   src/data/capabilities-sidebar.mjs
 *
 * The manifests under the CLI's capability assets are the source of truth.
 * The Concepts page keeps the prose explanation; this section renders the
 * catalogue entry by entry, with the install/verify commands, variables,
 * wiring, checks, and the related guide and skill.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    CAPABILITY_CATALOG,
    capabilitySkillIds,
    capabilityStatus,
    capabilityTitle,
    injectFrontmatter,
    readCapabilities,
    readChecks,
    readSkills,
} from './catalogue-data.mjs';
import { GUIDES } from './guide-groups.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DOCS = join(ROOT, 'src', 'content', 'docs', 'capabilities');
const SIDEBAR = join(ROOT, 'src', 'data', 'capabilities-sidebar.mjs');

if (!existsSync(CAPABILITY_CATALOG)) {
    console.error(`Capability catalog not found at ${CAPABILITY_CATALOG}.`);
    console.error('Set NDIGO_REPO to the ndigo checkout and run the sync again.');
    process.exit(1);
}

const capabilities = readCapabilities();
if (capabilities.length === 0) {
    console.error(`No capability manifests in ${CAPABILITY_CATALOG}.`);
    process.exit(1);
}
const skills = readSkills();
const checks = readChecks();
const guideBySlug = new Map(GUIDES.map((guide) => [guide.slug, guide]));

/** Escapes a value for one Markdown table cell. */
function cell(value) {
    return String(value ?? '')
        .replace(/\|/g, '\\|')
        .replace(/\n/g, ' ');
}

/** Renders one capability page from its manifest. */
function capabilityPage(capability) {
    const title = capabilityTitle(capability.id);
    const status = capabilityStatus(capability);
    const lines = [
        '---',
        `title: ${JSON.stringify(title)}`,
        `description: ${JSON.stringify(capability.summary ?? '')}`,
        '---',
        '',
        `**Capability** \`${capability.id}\` · **${status}**`,
        '',
        capability.summary ?? '',
        '',
        '## Install and verify',
        '',
        '```bash',
        `ndigo add ${capability.id}`,
        `ndigo verify --capability ${capability.id}`,
        '```',
    ];

    if (capability.entry?.length) {
        lines.push('', '## Entry points', '', ...capability.entry.map((entry) => `- \`${entry}\``));
    }
    if (capability.packages?.length) {
        lines.push('', '## Packages', '', ...capability.packages.map((pkg) => `- \`${pkg}\``));
    }
    if (capability.variables?.length) {
        lines.push('', '## Variables', '', '| Variable | Description |', '| :--- | :--- |');
        for (const variable of capability.variables) {
            lines.push(`| \`${variable.name}\` | ${cell(variable.description)} |`);
        }
    }

    const wiring = (capability.ops ?? []).filter((op) => op.op === 'writeFile' || op.op === 'editJson');
    if (wiring.length > 0) {
        lines.push('', '## Wiring', '', '| Operation | Target |', '| :--- | :--- |');
        for (const op of wiring) {
            lines.push(
                op.op === 'writeFile'
                    ? `| Write file | \`${op.path}\` |`
                    : `| Edit JSON | \`${op.path}\` (\`${op.pointer}\`) |`
            );
        }
    }

    if (capability.checks?.length) {
        lines.push('', '## Checks', '', '| Check | What it proves |', '| :--- | :--- |');
        for (const check of capability.checks) {
            const summary = checks.get(check.split(':')[0])?.summary ?? '';
            lines.push(`| \`${check}\` | ${cell(summary)} |`);
        }
    }

    const related = [];
    const guide = guideBySlug.get(capability.guide);
    if (guide) related.push(`- [${guide.title}](/guides/${guide.slug}/)`);
    for (const skillId of capabilitySkillIds(capability, skills)) {
        related.push(`- [\`${skillId}\` skill](/skills/${skillId}/)`);
    }
    if (related.length > 0) {
        lines.push('', '## Related', '', ...related);
    }

    lines.push(
        '',
        '## Source',
        '',
        `This page is generated from the CLI capability manifest \`${capability.id}/capability.json\`.`
    );
    return lines.join('\n') + '\n';
}

/** Renders the catalogue overview. */
function indexPage() {
    const rows = capabilities.map((capability) => {
        const packages = (capability.packages ?? []).map((pkg) => `\`${pkg}\``).join(', ') || '—';
        return `| [${capabilityTitle(capability.id)}](/capabilities/${capability.id}/) | ${cell(capability.summary)} | ${packages} | ${capabilityStatus(capability)} |`;
    });
    const body = [
        'A capability is an installable user-facing outcome, not a package. It names',
        'the goal, the API you call, the wiring `ndigo add` performs, and the check',
        '`ndigo verify` runs. See [Application Capabilities](/concepts/capabilities/)',
        'for the status vocabulary and the concept behind the catalogue.',
        '',
        '```bash',
        'ndigo add <capability>',
        'ndigo verify --capability <capability>',
        'ndigo capabilities --json   # the catalog as machine-readable data',
        '```',
        '',
        '## Catalog',
        '',
        '| Capability | Outcome | Packages | Status |',
        '| :--- | :--- | :--- | :--- |',
        ...rows,
        '',
        '## Source',
        '',
        'This page is generated from the CLI capability manifests in the Ndigo framework.',
        '',
    ].join('\n');
    return injectFrontmatter(body, 'Capabilities', 'The installable, verifiable units of Ndigo application behavior.');
}

rmSync(DOCS, { recursive: true, force: true });
mkdirSync(DOCS, { recursive: true });
writeFileSync(join(DOCS, 'index.md'), indexPage(), 'utf8');
for (const capability of capabilities) {
    writeFileSync(join(DOCS, `${capability.id}.md`), capabilityPage(capability), 'utf8');
}

const sidebar = [
    { label: 'Overview', slug: 'capabilities' },
    ...capabilities.map((capability) => ({
        label: capabilityTitle(capability.id),
        slug: `capabilities/${capability.id}`,
    })),
];
mkdirSync(join(ROOT, 'src', 'data'), { recursive: true });
writeFileSync(
    SIDEBAR,
    `// Generated by sync-capabilities.mjs — do not edit by hand.\nexport const CAPABILITIES_SIDEBAR = ${JSON.stringify(sidebar, null, 4)};\n`,
    'utf8'
);
console.log(`  synced capabilities (${capabilities.length} capabilities)`);
