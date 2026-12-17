import { createHash } from "node:crypto";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, escapeMarkdown } from "discord.js";
import { noticeKey, type Notice } from "./source.ts";
import type { Review } from "./store.ts";

export const reviewPrefix = "momw:review:";

function displayTitle(text: string): string {
    const plain = text
        .replace(/\b(?:[a-z]+:\/\/|www\.|discord\.gg\/)\S+/gi, "")
        .replace(/[\s\u0000-\u001f\u202a-\u202e\u2066-\u2069]+/g, " ")
        .replace(/[<>@]/g, "")
        .trim();

    return escapeMarkdown(plain).slice(0, 256) || "View mod on Nexus";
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

export function message(notice: Notice, channelId: string) {
    const key = noticeKey(notice);
    const nonce = createHash("sha256").update(`${channelId}/${key}`).digest("hex").slice(0, 24);

    return {
        ...controls({ reviewer: null, revision: 0 }),
        nonce,
        enforceNonce: true,
        embeds: [{ title: displayTitle(notice.title), url: notice.url }],
    };
}
