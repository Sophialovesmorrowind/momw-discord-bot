import { createHash } from "node:crypto";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, escapeMarkdown } from "discord.js";
import { fileKey, type Release } from "./feed.ts";
import type { Review } from "./store.ts";

export const reviewPrefix = "momw:review:";

function display(text: string, limit: number): string {
    const plain = text
        .replace(/\b(?:[a-z]+:\/\/|www\.|discord\.gg\/)\S+/gi, "")
        .replace(/[\s\u0000-\u001f\u202a-\u202e\u2066-\u2069]+/g, " ")
        .replace(/[<>@]/g, "")
        .trim();

    return escapeMarkdown(plain).slice(0, limit) || "Unknown";
}

function nexusUrl(key: string): string {
    const parts = key.match(/^([a-z0-9_-]+)\/([1-9]\d*)\/([1-9]\d*)$/);
    if (!parts) throw new Error("Invalid Nexus file identity");

    const [, game, mod, file] = parts;
    return `https://www.nexusmods.com/${game}/mods/${mod}?tab=files&file_id=${file}`;
}

export function controls(review: Omit<Review, "messageId">) {
    const checked = review.reviewer !== null;
    const checkbox = new ButtonBuilder()
        .setCustomId(`${reviewPrefix}${review.revision}`)
        .setStyle(checked ? ButtonStyle.Success : ButtonStyle.Primary)
        .setLabel(checked ? "☑ Checked · Reopen" : "☐ Mark as checked");

    return {
        content: checked ? `Checked by <@${review.reviewer}>` : "",
        allowedMentions: { parse: [] },
        components: [new ActionRowBuilder<ButtonBuilder>().addComponents(checkbox)],
    };
}

export function message(release: Release, channelId: string) {
    const { mod, file, newMod } = release;
    const key = fileKey(release);
    const nonce = createHash("sha256").update(`${channelId}/${key}`).digest("hex").slice(0, 24);

    return {
        ...controls({ reviewer: null, revision: 0 }),
        nonce,
        enforceNonce: true,
        embeds: [{
            author: { name: newMod ? "New mod" : "File update" },
            color: newMod ? 0x378472 : 0xb58247,
            title: display(mod.name, 256),
            url: nexusUrl(key),
            fields: [
                { name: "File", value: display(file.name, 500) },
                { name: "Version", value: display(file.version, 100), inline: true },
                { name: "Category", value: display(file.category.toLowerCase(), 40), inline: true },
                { name: "Used by", value: display(mod.lists.join(" • "), 1024) },
            ],
            footer: { text: `Nexus file ${file.fileId}` },
            timestamp: new Date(file.date * 1000).toISOString(),
        }],
    };
}
