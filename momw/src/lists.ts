import { DomUtils, parseDocument } from "htmlparser2";

const site = "https://modding-openmw.com";
const excluded = new Set([
    "morrowind-pbr",
    "one-day-morrowind-modernization",
    "one-day-modernization",
    "1day-modernization",
]);

export interface ModId {
    gameDomain: string;
    modId: number;
}

export interface ModLink extends ModId {
    title: string;
    url: string;
}

export function modKey(mod: ModId): string {
    return `${mod.gameDomain}/${mod.modId}`;
}

// /api/lists also exposes drafts. Only the public grid identifies published lists.
export function publishedLists(html: string): Map<string, string> {
    const page = parseDocument(html);
    const grids = DomUtils.findAll(node => node.attribs.id === "mod-list-grid", page.children);
    const titles = DomUtils.findAll(
        node => node.attribs.class?.split(/\s+/).includes("listtitle") ?? false,
        grids,
    );

    const lists = new Map<string, string>();
    for (const title of titles) {
        const link = DomUtils.findOne(node => node.name === "a", title.children);
        const slug = link?.attribs.href?.match(/^\/lists\/([a-z0-9-]+)\/?$/)?.[1];
        if (!link || !slug || excluded.has(slug) || slug.endsWith("-wip")) continue;

        const name = DomUtils.textContent(link).trim();
        if (!name) throw new Error(`Missing list name for ${slug}`);

        lists.set(slug, name);
    }

    if (!lists.size) throw new Error("MOMW returned no published lists");
    return lists;
}

export function modLink(link: unknown, title?: string | null): ModLink | undefined {
    if (typeof link !== "string" || !URL.canParse(link)) return;

    const url = new URL(link);
    if (url.protocol !== "https:" && url.protocol !== "http:") return;
    if (url.hostname !== "www.nexusmods.com" && url.hostname !== "nexusmods.com") return;
    if (url.username || url.password || url.port) return;

    const match = url.pathname.match(/^\/([a-z0-9_-]+)\/mods\/([1-9]\d*)\/?$/i);
    const gameDomain = match?.[1]?.toLowerCase();
    const modId = Number(match?.[2]);
    if (!gameDomain || !Number.isSafeInteger(modId)) return;

    return { gameDomain, modId, url: link, title: title?.trim() || `Nexus mod #${modId}` };
}

export function listMods(steps: unknown, list: string): Map<string, ModLink> {
    if (!Array.isArray(steps) || !steps.length) {
        throw new Error(`Empty or invalid mod list for ${list}`);
    }

    const mods = new Map<string, ModLink>();
    for (const step of steps) {
        if (!step || typeof step !== "object" || !("url" in step)) {
            throw new Error(`Invalid mod entry in ${list}`);
        }

        for (const link of [step.url, step.dl_url]) {
            const mod = modLink(link, step.name);
            if (mod) mods.set(modKey(mod), mod);
        }
    }

    return mods;
}

async function getPage(path: string) {
    const response = await fetch(site + path, {
        headers: { "User-Agent": "MOMW-Discord-Feed/1.0" },
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
    });

    if (!response.ok) throw new Error(`MOMW ${path} returned HTTP ${response.status}`);
    return response;
}

export async function catalog() {
    const page = await getPage("/lists/");
    const lists = publishedLists(await page.text());
    const mods = new Map<string, ModLink>();

    for (const [slug, name] of lists) {
        const response = await getPage(`/api/lists/${slug}`);
        const entries = listMods(await response.json(), name);

        for (const [key, mod] of entries) mods.set(key, mod);
    }

    if (!mods.size) throw new Error("MOMW returned no Nexus mods");
    return { lists, mods };
}
