import { modKey, nexusId, type ModId } from "./lists.ts";

interface FeedEmbed {
    url: string | null;
    author: { name: string } | null;
    timestamp: string | null;
    fields: readonly { name: string; value: string }[];
}

export interface FeedPost {
    id: string;
    channelId: string;
    webhookId: string | null;
    author: { id: string; bot: boolean };
    createdTimestamp: number;
    embeds: readonly FeedEmbed[];
}

export interface Notice extends ModId {
    fileId?: number;
    newMod: boolean;
    uploadTime?: number;
    postedAt: number;
}

export type ReadPage = (options: { limit: number; after?: string; before?: string }) => Promise<FeedPost[]>;

export function sourceLink(raw: string, destination: string) {
    const link = raw.match(/^https:\/\/(?:www\.)?discord\.com\/channels\/(\d{17,20})\/(\d{17,20})\/(\d{17,20})\/?$/);
    if (!link) throw new Error("Set NEXUS_SOURCE_MESSAGE_URL to a Discord message link from the Nexus bot");

    const [, guildId, channelId, messageId] = link;
    if (channelId === destination) throw new Error("Choose separate feed and review channels");

    return { guildId: guildId!, channelId: channelId!, messageId: messageId! };
}

export function sender(post: FeedPost) {
    if (post.webhookId) return `webhook/${post.webhookId}`;
    if (post.author.bot) return `bot/${post.author.id}`;
}

// Game subscriptions put the mod URL on the title. Individual subscriptions use fields.
// Never parse a description or changelog, which can mention arbitrary other mods.
function notice(embed: FeedEmbed, postedAt: number): Notice | undefined {
    const links = [embed.url];
    for (const field of embed.fields) {
        if (field.name !== "Direct Download" && field.name !== "Nexus Mods") continue;
        const target = field.value.match(/\]\((https?:\/\/[^\s)]+)\)/)?.[1];
        if (target) links.push(target);
    }

    for (const link of links) {
        const mod = nexusId(link);
        if (!mod || !link) continue;

        const params = new URL(link).searchParams;
        const id = params.get("file_id");
        if (id !== null && (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)))) continue;

        const timestamp = Date.parse(embed.timestamp ?? "");
        return {
            ...mod,
            fileId: id ? Number(id) : undefined,
            newMod: embed.author?.name.startsWith("New Mod Upload") ?? false,
            uploadTime: Number.isFinite(timestamp) ? Math.floor(timestamp / 1000) : undefined,
            postedAt,
        };
    }
}

export function notices(post: FeedPost): Notice[] {
    const postedAt = Math.floor(post.createdTimestamp / 1000);
    const matches: Notice[] = [];

    for (const embed of post.embeds) {
        const match = notice(embed, postedAt);
        if (match) matches.push(match);
    }

    return matches;
}

export interface Source {
    channelId: string;
    senderId: string;
    read: ReadPage;
}

export async function readUpdates(source: Source, lastId: string) {
    const changes = new Map<string, Notice[]>();
    let newest = lastId;
    let before: string | undefined;

    // If Discord fills a page, walk backwards to the saved cursor before advancing it.
    while (true) {
        const page = await source.read(before ? { before, limit: 100 } : { after: lastId, limit: 100 });
        if (!page.length) break;

        let oldest = page[0]!.id;
        for (const post of page) {
            if (post.channelId !== source.channelId) throw new Error("Discord returned a different channel");

            if (BigInt(post.id) < BigInt(oldest)) oldest = post.id;
            if (BigInt(post.id) <= BigInt(lastId)) continue;
            if (BigInt(post.id) > BigInt(newest)) newest = post.id;
            if (sender(post) !== source.senderId) continue;

            for (const change of notices(post)) {
                const key = modKey(change);
                const group = changes.get(key) ?? [];
                group.push(change);
                changes.set(key, group);
            }
        }

        if (page.length < 100 || BigInt(oldest) <= BigInt(lastId)) break;
        if (before && BigInt(oldest) >= BigInt(before)) throw new Error("Discord history did not advance");
        before = oldest;
    }

    return { changes, newest };
}
