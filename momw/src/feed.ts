import { modKey, type ModLink } from "./lists.ts";
import { noticeKey, readUpdates, type Notice, type Source } from "./source.ts";
import type { Store } from "./store.ts";

interface Poll {
    store: Store;
    listed: Map<string, ModLink>;
    source: Source;
    send: (notice: Notice) => Promise<string>;
}

export async function announce({ store, listed, source, send }: Poll) {
    const origin = `${source.channelId}/${source.senderId}`;
    const saved = store.snapshot();

    if (saved?.source !== origin) {
        const [latest] = await source.read({ limit: 1 });
        if (!latest || latest.channelId !== source.channelId) {
            throw new Error("Cannot read the latest Nexus post. Check Read Message History.");
        }

        store.save({ source: origin, lastId: latest.id });
        return { baseline: true, posted: 0 };
    }

    const { changes, newest } = await readUpdates(source, saved.lastId);
    let posted = 0;

    for (const notice of changes) {
        if (!listed.has(modKey(notice))) continue;

        const key = noticeKey(notice);
        if (store.posted(key)) continue;

        const messageId = await send(notice);
        store.record(key, messageId);
        posted++;
    }

    // Only advance past a batch after all sends succeed. Saved receipts cover partial retries.
    store.save({ source: origin, lastId: newest });
    return { baseline: false, posted };
}
