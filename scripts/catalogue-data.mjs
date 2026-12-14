/**
 * Shared readers for the Skills and Capabilities catalogues.
 *
 * Both sections cross-link: a skill page lists the capabilities its package
 * ships, and a capability page lists the skill for its packages. The sources
 * live in separate repositories (`ndigo-skills` and the framework's CLI
 * assets), so each reader returns an empty list when its checkout is absent
 * and the generators degrade to pages without cross-links.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NDIGO_SKILLS } from './external-repos.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Framework checkout; override for CI or worktree testing. */
export const NDIGO = process.env.NDIGO_REPO || join(ROOT, '..', 'ndigo');

/** Authored capability manifests, the source of truth for the catalogue. */
export const CAPABILITY_CATALOG = join(NDIGO, 'packages', 'ndigo-cli', 'assets', 'capabilities');

/** Parses the simple `key: value` frontmatter used by SKILL.md files. */
export function parseFrontmatter(text) {
    const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
    if (!match) return {};
    const data = {};
    for (const line of match[1].split('\n')) {
        const field = /^([A-Za-z-]+):\s*(.*)$/.exec(line);
        if (!field) continue;
        data[field[1]] = field[2].replace(/^["']|["']$/g, '').trim();
    }
    return data;
}

/** Removes the frontmatter block from a SKILL.md document. */
export function stripFrontmatter(text) {
    return text.replace(/^---\n[\s\S]*?\n---\n/, '');
}

/** Reads every `<id>/SKILL.md`; empty when the ndigo-skills checkout is absent. */
export function readSkills() {
    if (!existsSync(NDIGO_SKILLS.dir)) return [];
    return readdirSync(NDIGO_SKILLS.dir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && existsSync(join(NDIGO_SKILLS.dir, entry.name, 'SKILL.md')))
        .map((entry) => {
            const source = readFileSync(join(NDIGO_SKILLS.dir, entry.name, 'SKILL.md'), 'utf8');
            return {
                id: entry.name,
                meta: parseFrontmatter(source),
                body: stripFrontmatter(source),
            };
        })
        .sort((left, right) => left.id.localeCompare(right.id));
}

/** Reads every authored capability manifest; empty when the catalog is absent. */
export function readCapabilities() {
    if (!existsSync(CAPABILITY_CATALOG)) return [];
    return readdirSync(CAPABILITY_CATALOG, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && existsSync(join(CAPABILITY_CATALOG, entry.name, 'capability.json')))
        .map((entry) => JSON.parse(readFileSync(join(CAPABILITY_CATALOG, entry.name, 'capability.json'), 'utf8')))
        .sort((left, right) => left.id.localeCompare(right.id));
}

/** Reads the declared check vocabulary keyed by check id. */
export function readChecks() {
    const file = join(CAPABILITY_CATALOG, 'checks.json');
    if (!existsSync(file)) return new Map();
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return new Map((parsed.checks ?? []).map((check) => [check.id, check]));
}

const TITLE_ACRONYMS = new Set(['a2ui', 'api', 'http', 'mcp', 'sse', 'ui']);

/** `http-api` -> `HTTP API`, `agent-model` -> `Agent model`. */
export function capabilityTitle(id) {
    return id
        .split('-')
        .map((word, index) => {
            if (TITLE_ACRONYMS.has(word)) return word.toUpperCase();
            return index === 0 ? `${word[0].toUpperCase()}${word.slice(1)}` : word;
        })
        .join(' ');
}

/** The skill ids that ship a capability's packages, plus any declared skill. */
export function capabilitySkillIds(capability, skills) {
    const packages = new Set(capability.packages ?? []);
    const ids = skills.filter((skill) => skill.meta.package && packages.has(skill.meta.package)).map((skill) => skill.id);
    if (capability.skill) ids.unshift(capability.skill);
    return [...new Set(ids)];
}

/** The capability ids shipped by a skill's package. */
export function skillCapabilityIds(skill, capabilities) {
    const pkg = skill.meta.package;
    if (!pkg) return [];
    return capabilities.filter((capability) => (capability.packages ?? []).includes(pkg)).map((capability) => capability.id);
}

/** `verified` -> `Verified`; a manifest without a status is cataloged. */
export function capabilityStatus(capability) {
    const labels = { verified: 'Verified', cataloged: 'Cataloged', 'proven-pattern': 'Proven pattern', gap: 'Gap' };
    return labels[capability.status] ?? 'Cataloged';
}

/** Prepends Starlight frontmatter to a generated Markdown body. */
export function injectFrontmatter(body, title, description) {
    return [
        '---',
        `title: ${JSON.stringify(title)}`,
        `description: ${JSON.stringify(description)}`,
        '---',
        '',
        body.trim(),
        '',
    ].join('\n');
}
