import { modKey, modLink, type ModLink } from "./lists.ts";

interface FeedEmbed {
    url: string | null;
    title: string | null;
    fields: readonly { name: string; value: string }[];
}

export interface FeedPost {
    id: string;
    channelId: string;
    webhookId: string | null;
    author: { id: string; bot: boolean };
    embeds: readonly FeedEmbed[];
}

export interface Notice extends ModLink {
    sourceMessageId: string;
}

export function noticeKey(notice: Notice): string {
    return `discord/${notice.sourceMessageId}/${modKey(notice)}`;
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

// Only use the title link or the official mod page field. Changelogs can link unrelated mods.
export function notices(post: FeedPost): Notice[] {
    const matches = new Map<string, Notice>();
    for (const embed of post.embeds) {
        const page = embed.fields.find(field => field.name === "Nexus Mods");
        const target = page?.value.match(/\]\((https?:\/\/[^\s)]+)\)/)?.[1];
        const mod = modLink(embed.url, embed.title) ?? modLink(target, embed.title);
        if (!mod) continue;

        const key = modKey(mod);
        if (!matches.has(key)) matches.set(key, { ...mod, sourceMessageId: post.id });
    }

    return [...matches.values()];
}

export interface Source {
    channelId: string;
    senderId: string;
    read: ReadPage;
}

export async function readUpdates(source: Source, lastId: string) {
    const changes: Notice[] = [];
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

            changes.push(...notices(post));
        }

        if (page.length < 100 || BigInt(oldest) <= BigInt(lastId)) break;
        if (before && BigInt(oldest) >= BigInt(before)) throw new Error("Discord history did not advance");
        before = oldest;
    }

    // Discord serves history newest first. Keep each source message's embed order.
    changes.sort((a, b) => {
        const left = BigInt(a.sourceMessageId);
        const right = BigInt(b.sourceMessageId);
        return left < right ? -1 : left > right ? 1 : 0;
    });

    return { changes, newest };
}
