import { request } from "./http.ts";
import { modKey, type ListedMod } from "./lists.ts";

const endpoint = "https://api.nexusmods.com/v2/graphql";
const pageSize = 50;
const activeCategories = new Set(["MAIN", "UPDATE", "OPTIONAL", "MISCELLANEOUS"]);

// These use the same public queries as packages/nexus-api/src/queries/v2-*.
const modsQuery = `
    query MomwMods($ids: [CompositeDomainWithIdInput!]!, $count: Int!) {
        legacyModsByDomain(ids: $ids, count: $count, offset: 0) {
            nodes { gameId game { domainName } modId name status }
        }
    }`;

const filesQuery = `
    query MomwFiles($gameId: ID!, $modId: ID!) {
        modFiles(gameId: $gameId, modId: $modId) {
            game { domainName } modId fileId name version date category
        }
    }`;

interface Identity {
    game: { domainName: string };
    modId: number;
    name: string;
}

interface ModNode extends Identity {
    gameId: number;
    status: string;
}

export interface Mod extends ListedMod {
    gameId: number;
    name: string;
}

export interface Upload {
    fileId: number;
    name: string;
    version: string;
    date: number;
    category: string;
}

async function query<T>(document: string, variables: object): Promise<T> {
    const response = await request(endpoint, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Application-Name": "MOMW Discord Feed",
            "Application-Version": "1.0.0",
        },
        body: JSON.stringify({ query: document, variables }),
    });

    const { data, errors } = await response.json();
    if (errors?.length || !data) {
        throw new Error(`Nexus query failed: ${errors?.[0]?.message ?? "missing data"}`);
    }

    return data;
}

function matchMods(nodes: ModNode[], membership: Map<string, ListedMod>): Mod[] {
    const mods = new Map<string, Mod>();
    for (const node of nodes) {
        const key = modKey({ gameDomain: node.game.domainName, modId: node.modId });
        const match = membership.get(key);
        if (!match || node.status !== "published") continue;

        if (!Number.isSafeInteger(node.gameId) || !node.name) {
            throw new Error(`Invalid Nexus mod details for ${key}`);
        }

        mods.set(key, { ...match, name: node.name, gameId: node.gameId });
    }

    return [...mods.values()];
}

export async function publishedMods(membership: Map<string, ListedMod>): Promise<Mod[]> {
    const listed = [...membership.values()];
    const nodes: ModNode[] = [];

    for (let start = 0; start < listed.length; start += pageSize) {
        const batch = listed.slice(start, start + pageSize);
        const ids = batch.map(({ gameDomain, modId }) => ({ gameDomain, modId }));
        const data = await query<{ legacyModsByDomain: { nodes: ModNode[] } }>(
            modsQuery, { ids, count: ids.length },
        );

        nodes.push(...data.legacyModsByDomain.nodes);
    }

    return matchMods(nodes, membership);
}

export async function uploads(mod: Mod): Promise<Upload[]> {
    const { gameId, modId } = mod;
    const { modFiles } = await query<{ modFiles: (Upload & Identity)[] }>(
        filesQuery, { gameId, modId },
    );

    const active: Upload[] = [];
    for (const file of modFiles) {
        if (file.game.domainName !== mod.gameDomain || file.modId !== modId) {
            throw new Error(`Nexus returned a file for the wrong mod at ${modKey(mod)}`);
        }

        if (!activeCategories.has(file.category)) continue;
        if (!Number.isSafeInteger(file.fileId) || file.fileId <= 0 ||
            !Number.isSafeInteger(file.date) || !file.name || typeof file.version !== "string") {
            throw new Error(`Invalid Nexus file details for ${modKey(mod)}`);
        }

        active.push(file);
    }

    return active.sort((a, b) => a.date - b.date || a.fileId - b.fileId);
}
