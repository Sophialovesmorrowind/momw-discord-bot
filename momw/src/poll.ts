import { announce, type Release } from "./feed.ts";
import { catalog, type ListedMod } from "./lists.ts";
import type { Source } from "./source.ts";
import type { Store } from "./store.ts";

export const pollSeconds = 5 * 60;
const refreshSeconds = 60 * 60;

export function createPoll(store: Store, source: Source, send: (release: Release) => Promise<string>) {
    let listed: Map<string, ListedMod> | undefined;
    let refreshAt = 0;

    return async (now: number) => {
        if (!listed || now >= refreshAt) {
            const { lists, mods } = await catalog();
            console.log(`${lists.size} published lists, ${mods.size} Nexus mods.`);

            // A failed refresh aborts this poll. Retry before using an expired list.
            listed = mods;
            refreshAt = now + refreshSeconds;
        }

        return announce({ store, listed, source, now, send });
    };
}
