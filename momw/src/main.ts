import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import {
    ChannelType, Client, Events, GatewayIntentBits, PermissionFlagsBits,
    type NewsChannel, type TextChannel,
} from "discord.js";
import { catalog } from "./lists.ts";
import { controls, message } from "./message.ts";
import { publishedMods, uploads } from "./nexus.ts";
import { createPoll, pollSeconds } from "./poll.ts";
import { reviewFile } from "./reviews.ts";
import { notices, sender, sourceLink, type Source } from "./source.ts";
import { Store } from "./store.ts";

function report(context: string, error: unknown) {
    const detail = error instanceof Error ? error.message : "Unexpected error";
    const token = process.env.DISCORD_TOKEN;
    console.error(context, token ? detail.replaceAll(token, "[redacted]") : detail);
}

async function preview() {
    const { lists, mods: listed } = await catalog();
    console.log(`${lists.size} published lists, ${listed.size} Nexus mods.`);

    const sampleMods = new Map([...listed].slice(0, 5));
    const mods = await publishedMods(sampleMods);

    for (const mod of mods) {
        const file = (await uploads(mod)).at(-1);
        if (!file) continue;

        const sample = message({ mod, file, newMod: false }, "preview");
        console.log(JSON.stringify({ embeds: sample.embeds, components: sample.components }, null, 2));
        return;
    }

    throw new Error("The sample mods have no files to preview");
}

async function openSource(client: Client<true>, destination: string, guildId: string): Promise<Source> {
    const link = sourceLink(process.env.NEXUS_SOURCE_MESSAGE_URL?.trim() ?? "", destination);
    if (link.guildId !== guildId) throw new Error("Choose source and review channels on the same server");

    const channel = await client.channels.fetch(link.channelId);
    if (channel?.type !== ChannelType.GuildText && channel?.type !== ChannelType.GuildAnnouncement) {
        throw new Error("Choose a server text channel for the Nexus feed");
    }

    const { ViewChannel, ReadMessageHistory } = PermissionFlagsBits;
    if (channel.guildId !== guildId || !channel.permissionsFor(client.user)?.has([ViewChannel, ReadMessageHistory])) {
        throw new Error("The bot needs View Channel and Read Message History in the Nexus channel");
    }

    const sample = await channel.messages.fetch({ message: link.messageId, cache: false, force: true });
    const senderId = sender(sample);
    if (!senderId || sample.author.id === client.user.id || !notices(sample).length) {
        throw new Error("Use a mod update from the Nexus bot and enable Message Content Intent");
    }

    console.log(`Confirmed the Nexus feed in #${channel.name}.`);
    return {
        channelId: channel.id,
        senderId,
        async read(options) {
            const page = await channel.messages.fetch({ ...options, cache: false });
            return [...page.values()];
        },
    };
}

async function runFeed(client: Client<true>, channel: TextChannel | NewsChannel, source: Source) {
    const channelId = channel.id;
    mkdirSync("data", { recursive: true, mode: 0o700 });
    const store = new Store(`data/${channelId}.sqlite`);
    const botId = client.user.id;
    let activeEdits = 0;

    client.on(Events.InteractionCreate, async click => {
        if (!click.isButton()) return;

        activeEdits++;
        try {
            await reviewFile(store, channelId, botId, click);
        } catch (error) {
            report("Could not display a review. Saved edits will retry.", error);
        } finally {
            activeEdits--;
        }
    });

    const poll = createPoll(store, source, async release => {
        const posted = await channel.send(message(release, channelId));
        return posted.id;
    });

    while (true) {
        const start = Date.now();

        // Recover an edit interrupted by a disconnect or process restart.
        for (const review of store.pending()) {
            if (activeEdits) break;

            try {
                await channel.messages.edit(review.messageId, controls(review));
                store.synced(review);
            } catch (error) {
                report(`Could not update message ${review.messageId}.`, error);
            }
        }

        try {
            const { baseline, posted } = await poll(Math.floor(start / 1000));
            if (baseline) console.log("Initial scan complete. No posts sent.");
            else if (posted) console.log(`Posted ${posted} files.`);
        } catch (error) {
            report("Feed poll failed. The next poll will retry.", error);
        }

        const nextPoll = start + pollSeconds * 1000;
        await delay(Math.max(0, nextPoll - Date.now()));
    }
}

async function connect(checkOnly: boolean) {
    const token = process.env.DISCORD_TOKEN?.trim();
    const channelId = process.env.DISCORD_CHANNEL_ID?.trim();
    if (!token || !channelId || !/^\d{17,20}$/.test(channelId)) {
        throw new Error("Set DISCORD_TOKEN and a numeric DISCORD_CHANNEL_ID in momw/.env");
    }

    // Fetch the chosen channel over REST without subscribing to server-wide message events.
    const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.MessageContent] });
    client.on(Events.Error, error => report("Discord connection error.", error));

    try {
        await Promise.all([once(client, Events.ClientReady), client.login(token)]);
        if (!client.isReady()) throw new Error("Discord disconnected during startup");

        const channel = await client.channels.fetch(channelId);
        if (channel?.type !== ChannelType.GuildText && channel?.type !== ChannelType.GuildAnnouncement) {
            throw new Error("Choose a Discord server text or announcement channel");
        }

        const { ViewChannel, SendMessages, EmbedLinks } = PermissionFlagsBits;
        if (!channel.permissionsFor(client.user)?.has([ViewChannel, SendMessages, EmbedLinks])) {
            throw new Error("The bot needs View Channel, Send Messages and Embed Links in that channel");
        }

        console.log(`${client.user.username} can post to #${channel.name}.`);
        const source = await openSource(client, channelId, channel.guildId);
        if (checkOnly) return;

        await runFeed(client, channel, source);
    } finally {
        await client.destroy();
    }
}

try {
    const args = process.argv.slice(2);
    if (!args.length) await connect(false);
    else if (args.length === 1 && args[0] === "--check-discord") await connect(true);
    else if (args.length === 1 && args[0] === "--preview") await preview();
    else throw new Error("Expected --preview, --check-discord or no arguments");
} catch (error) {
    report("MOMW feed startup failed.", error);
    process.exitCode = 1;
}
