import { modKey, type ListedMod } from "./lists.ts";
import { publishedMods, uploads, type Mod, type Upload } from "./nexus.ts";
import { readUpdates, type Notice, type Source } from "./source.ts";
import type { Snapshot, Store } from "./store.ts";

export interface Release {
    mod: Mod;
    file: Upload;
    newMod: boolean;
}

export function fileKey({ mod, file }: Release): string {
    return `${modKey(mod)}/${file.fileId}`;
}

function matches(change: Notice, file: Upload, listedSince: number) {
    if (change.fileId !== undefined) return file.fileId === change.fileId;

    // The game feed usually carries only the latest upload's timestamp. One release
    // can contain several files, and another release may already exist at poll time.
    if (file.date === change.uploadTime) return true;
    return file.date <= change.postedAt && (change.newMod || file.date >= listedSince);
}

interface Poll {
    store: Store;
    listed: Map<string, ListedMod>;
    source: Source;
    now: number;
    send: (release: Release) => Promise<string>;
}

export async function announce({ store, listed, source, now, send }: Poll) {
    const origin = `${source.channelId}/${source.senderId}`;
    const saved = store.snapshot();
    const previous = saved?.source === origin ? saved : undefined;
    const listedSince: Snapshot["listedSince"] = {};

    for (const key of listed.keys()) {
        listedSince[key] = previous?.listedSince[key] ?? now;
    }

    if (!previous) {
        const [latest] = await source.read({ limit: 1 });
        if (!latest || latest.channelId !== source.channelId) {
            throw new Error("Cannot read the latest Nexus post. Check Read Message History.");
        }

        store.save({ source: origin, lastId: latest.id, listedSince });
        return { baseline: true, posted: 0 };
    }

    const { changes, newest } = await readUpdates(source, previous.lastId);
    const relevant = new Map<string, ListedMod>();

    for (const key of changes.keys()) {
        const mod = listed.get(key);
        if (mod) relevant.set(key, mod);
    }

    let posted = 0;
    for (const mod of await publishedMods(relevant)) {
        const key = modKey(mod);
        const notices = changes.get(key)!;
        const files = await uploads(mod);

        for (const file of files) {
            const notice = notices.find(change => matches(change, file, listedSince[key]!));
            if (!notice) continue;

            const release = { mod, file, newMod: notice.newMod };
            const id = fileKey(release);
            if (store.posted(id)) continue;

            const messageId = await send(release);
            store.record(id, messageId);
            posted++;
        }
    }

    // A failed lookup or send keeps the cursor behind the whole batch. Receipts
    // for successful posts suppress duplicates on the next attempt.
    store.save({ source: origin, lastId: newest, listedSince });
    return { baseline: false, posted };
}
