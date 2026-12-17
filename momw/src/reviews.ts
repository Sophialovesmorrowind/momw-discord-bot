import { MessageFlags, type ButtonInteraction } from "discord.js";
import { controls, reviewPrefix } from "./message.ts";
import type { Store } from "./store.ts";

type Click = Pick<ButtonInteraction, "customId" | "channelId" | "guildId"> & {
    user: { id: string; bot: boolean };
    message: { id: string; author: { id: string } };
    update: (options: ReturnType<typeof controls>) => Promise<unknown>;
    reply: (options: { content: string; flags: MessageFlags.Ephemeral }) => Promise<unknown>;
};

export async function reviewPost(store: Store, channelId: string, botId: string, click: Click) {
    if (!click.guildId || click.channelId !== channelId || click.user.bot) return;
    if (click.message.author.id !== botId || !click.customId.startsWith(reviewPrefix)) return;

    const version = click.customId.slice(reviewPrefix.length);
    if (!/^\d{1,10}$/.test(version)) return;

    const review = store.toggle(click.message.id, Number(version), click.user.id);
    if (!review) {
        await click.reply({
            content: "This review has changed or is unavailable. Use the current button on the post.",
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    // The edit only replaces the controls and the reviewer line. The linked title stays intact.
    await click.update(controls(review));
    store.synced(review);
}
