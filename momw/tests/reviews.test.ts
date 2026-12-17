import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ButtonStyle, MessageFlags } from "discord.js";
import { fileKey } from "../src/feed.ts";
import { controls, message, reviewPrefix } from "../src/message.ts";
import { reviewFile } from "../src/reviews.ts";
import { Store } from "../src/store.ts";
import { interiors, main, optional } from "./fixtures.ts";

const release = { mod: interiors, file: main, newMod: false };
const key = fileKey(release);
const channel = "channel";
const bot = "bot";

function checkbox(post: ReturnType<typeof controls>) {
    assert.equal(post.components.length, 1);

    const buttons = post.components[0]!.toJSON().components;
    assert.equal(buttons.length, 1);

    const [button] = buttons;
    assert.ok(button && "custom_id" in button && "label" in button);
    return button;
}

function interaction(revision = 0, userId = "1001", messageId = "original") {
    const edits: ReturnType<typeof controls>[] = [];
    const replies: MessageFlags[] = [];
    const click = {
        channelId: channel,
        guildId: "maintainers",
        customId: reviewPrefix + revision,
        user: { id: userId, bot: false },
        message: { id: messageId, author: { id: bot } },
        update: async (edit: ReturnType<typeof controls>) => edits.push(edit),
        reply: async ({ flags }: { flags: MessageFlags }) => replies.push(flags),
    };

    return { click, edits, replies };
}

test("the title links to one file, with one checkbox and no extra link button", () => {
    const post = message(release, channel);
    const embed = post.embeds[0]!;
    assert.equal(embed.url, "https://www.nexusmods.com/morrowind/mods/52237?tab=files&file_id=1000075882");
    assert.equal(embed.fields.at(-1)?.value, interiors.lists.join(" • "));
    assert.equal(checkbox(post).label, "☐ Mark as checked");
    assert.equal(checkbox(post).style, ButtonStyle.Primary);
    assert.equal(post.enforceNonce, true);
    assert.equal(post.nonce, message(release, channel).nonce);
    assert.notEqual(post.nonce, message({ ...release, file: optional }, channel).nonce);
    assert.notEqual(post.nonce, message(release, "other").nonce);
});

test("upstream titles cannot add external links or ping people", () => {
    const mod = { ...interiors, name: "[click](https://example.com/evil) @everyone <@12>" };
    const file = { ...optional, name: "discord.gg/bad " + "x".repeat(600) };
    const post = message({ ...release, mod, file }, channel);

    assert.doesNotMatch(JSON.stringify(post.embeds), /example\.com|@everyone|<@12>|discord\.gg/);
    assert.ok(post.embeds[0]!.fields[0]!.value.length <= 500);
    assert.deepEqual(post.allowedMentions.parse, []);
});

test("any member can review, concurrent clicks cannot undo a check, and files stay independent", async t => {
    const store = new Store(":memory:");
    t.after(() => store.close());
    store.record(key, "original");
    store.record(fileKey({ ...release, file: optional }), "second");

    const first = interaction();
    const collision = interaction(0, "1002");
    await Promise.all([
        reviewFile(store, channel, bot, first.click),
        reviewFile(store, channel, bot, collision.click),
    ]);

    const edit = first.edits[0]!;
    assert.equal(edit.content, "Checked by <@1001>");
    assert.equal(checkbox(edit).style, ButtonStyle.Success);
    assert.equal(checkbox(edit).label, "☑ Checked · Reopen");
    assert.equal(checkbox(edit).custom_id, reviewPrefix + 1);
    assert.deepEqual(edit.allowedMentions.parse, []);
    assert.equal("embeds" in edit, false);
    assert.deepEqual(collision.replies, [MessageFlags.Ephemeral]);
    assert.equal(collision.edits.length, 0);

    const other = interaction(0, "1003", "second");
    await reviewFile(store, channel, bot, other.click);
    assert.equal(other.edits[0]?.content, "Checked by <@1003>");
    assert.deepEqual(store.pending(), []);
});

test("a failed edit is recoverable after restart and another member can reopen it", async t => {
    const dir = mkdtempSync(join(tmpdir(), "momw-review-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, "feed.sqlite");

    const initial = new Store(path);
    initial.record(key, "original");
    const { click } = interaction();
    click.update = async () => { throw new Error("disconnected"); };
    await assert.rejects(reviewFile(initial, channel, bot, click), /disconnected/);
    initial.close();

    const restarted = new Store(path);
    assert.equal(restarted.posted(key), true);
    const [saved] = restarted.pending();
    assert.ok(saved);
    assert.equal(controls(saved).content, "Checked by <@1001>");
    assert.equal(saved.revision, 1);
    restarted.synced(saved);
    restarted.close();

    const recovered = new Store(path);
    t.after(() => recovered.close());
    const reopen = interaction(1, "1002");
    await reviewFile(recovered, channel, bot, reopen.click);
    assert.equal(reopen.edits[0]?.content, "");
    assert.equal(checkbox(reopen.edits[0]!).label, "☐ Mark as checked");

    const stale = interaction(0);
    await reviewFile(recovered, channel, bot, stale.click);
    assert.deepEqual(stale.replies, [MessageFlags.Ephemeral]);
});

test("ignore bots, copied buttons, other channels and unknown posts", async t => {
    const store = new Store(":memory:");
    t.after(() => store.close());
    store.record(key, "original");

    const { click, edits } = interaction();
    await reviewFile(store, "another channel", bot, click);
    await reviewFile(store, channel, "other bot", click);
    await reviewFile(store, channel, bot, { ...click, guildId: null });
    await reviewFile(store, channel, bot, { ...click, user: { id: "1001", bot: true } });
    await reviewFile(store, channel, bot, { ...click, customId: "unrelated:0" });
    await reviewFile(store, channel, bot, { ...click, message: { id: "unknown", author: { id: bot } } });
    assert.equal(edits.length, 0);

    await reviewFile(store, channel, bot, click);
    assert.equal(edits.length, 1);
});
