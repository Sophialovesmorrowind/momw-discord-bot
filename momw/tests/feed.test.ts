import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { announce } from "../src/feed.ts";
import { createPoll, pollSeconds } from "../src/poll.ts";
import { notices, readUpdates, sender, sourceLink, type FeedPost, type Notice, type Source } from "../src/source.ts";
import { Store } from "../src/store.ts";
import { interiors, membership } from "./fixtures.ts";

const channelId = "2000000000000000000";
const link = `https://discord.com/channels/1000000000000000000/${channelId}/3000000000000000000`;
const url = "https://www.nexusmods.com/morrowind/mods/52237?utm_source=discordbot&utm_medium=app&utm_content=subscribedgame";

function post(id: string, titleUrl = url): FeedPost {
    return {
        id,
        channelId,
        author: { id: "sender", bot: true },
        webhookId: "nexus",
        embeds: [{
            url: titleUrl,
            title: interiors.title,
            fields: [],
        }],
    };
}

function scenario(t: TestContext) {
    const store = new Store(":memory:");
    t.after(() => store.close());

    const history = [post("1")];
    const source: Source = {
        channelId,
        senderId: "webhook/nexus",
        read: async ({ after, limit }) => {
            const page = after ? history.filter(msg => BigInt(msg.id) > BigInt(after)) : history;
            return page.slice(-limit).reverse();
        },
    };

    const sent: Notice[] = [];
    const poll = {
        store,
        source,
        listed: membership(interiors),
        send: async (notice: Notice) => String(sent.push(notice)),
    };

    const requests: string[] = [];
    const status = { offline: false, listed: true };

    t.mock.method(globalThis, "fetch", async (input: string) => {
        requests.push(input);
        if (input === "https://modding-openmw.com/lists/") {
            if (status.offline) return new Response(null, { status: 503 });
            return new Response('<div id="mod-list-grid"><div class="listtitle"><a href="/lists/a/">List</a></div></div>');
        }

        assert.equal(input, "https://modding-openmw.com/api/lists/a");
        const active = status.listed ? url : url.replace("52237", "43210");
        return Response.json([{ url: active }]);
    });

    return { poll, history, sent, requests, status };
}

test("derive the sender from an example post and keep source and review channels separate", () => {
    const sample = sourceLink(link, "other");
    assert.equal(sample.channelId, channelId);
    assert.equal(sender(post("1")), "webhook/nexus");
    assert.equal(sender({ ...post("2"), webhookId: null }), "bot/sender");
    assert.throws(() => sourceLink(link, channelId), /separate/);
    assert.throws(() => sourceLink(url, "other"), /Discord message link/);
});

test("forward the exact link once per source message with no Nexus requests", async t => {
    const { poll, history, sent, requests } = scenario(t);
    assert.deepEqual(await announce(poll), { baseline: true, posted: 0 });

    const combined = post("2", url.replace("52237", "61301"));
    combined.embeds = [...combined.embeds, ...post("2").embeds, ...post("2").embeds];
    history.push(combined, post("3"));

    const update = await announce(poll);
    assert.equal(update.posted, 2);
    assert.deepEqual(sent, [
        { ...interiors, sourceMessageId: "2", url },
        { ...interiors, sourceMessageId: "3", url },
    ]);

    await announce(poll);
    assert.equal(sent.length, 2);
    assert.deepEqual(requests, []);
});

test("ignore other webhooks, members, off-list mods and unrelated games", async t => {
    const { poll, history, sent, requests } = scenario(t);
    await announce(poll);

    history.push(
        { ...post("2"), webhookId: "other" },
        { ...post("3"), webhookId: null, author: { id: "nexus", bot: false } },
        post("4", url.replace("52237", "61301")),
        post("5", url.replace("morrowind", "skyrim")),
    );
    await announce(poll);
    assert.equal(poll.store.snapshot()?.lastId, "5");
    assert.deepEqual(sent, []);
    assert.deepEqual(requests, []);
});

test("a mod subscription uses the mod page and ignores download and changelog fields", () => {
    const update = post("2");
    const fields = [
        { name: "Direct Download", value: `[Download](${url}&file_id=123)` },
        { name: "Changelog", value: `[other mod](${url.replace("52237", "99")})` },
    ];

    update.embeds = [{ title: "Example", url: null, fields }];
    assert.deepEqual(notices(update), []);

    fields.push({ name: "Nexus Mods", value: `[View Mod Page](${url})` });
    assert.deepEqual(notices(update), [{ ...interiors, title: "Example", url, sourceMessageId: "2" }]);
});

test("partial delivery retries only the outstanding link in a multi-mod post", async t => {
    const { poll, history, sent } = scenario(t);
    const other = { ...interiors, modId: 60000, url: url.replace("52237", "60000") };
    poll.listed = membership(interiors, other);
    await announce(poll);

    const combined = post("2");
    combined.embeds = [...combined.embeds, ...post("2", other.url).embeds];
    history.push(combined);

    const send = async (notice: Notice) => {
        if (notice.modId === other.modId) throw new Error("Discord unavailable");
        return poll.send(notice);
    };
    await assert.rejects(announce({ ...poll, send }), /Discord unavailable/);
    assert.equal(poll.store.snapshot()?.lastId, "1");

    await announce(poll);
    assert.deepEqual(sent.map(notice => notice.url), [url, other.url]);
    assert.equal(poll.store.snapshot()?.lastId, "2");
});

test("the hourly catalog removes departed mods and failed refreshes pause delivery", async t => {
    const { poll, history, requests, status, sent } = scenario(t);
    const tick = createPoll(poll.store, poll.source, poll.send);
    assert.equal(pollSeconds, 300);

    for (let time = 0; time < 3600; time += pollSeconds) await tick(time);
    assert.equal(requests.length, 2);

    history.push(post("2"));
    status.offline = true;
    await assert.rejects(tick(3600), /503/);
    assert.equal(poll.store.snapshot()?.lastId, "1");

    status.offline = false;
    status.listed = false;
    await tick(3900);
    assert.equal(requests.length, 5);
    assert.deepEqual(sent, []);
    assert.equal(poll.store.snapshot()?.lastId, "2");
});

test("a full Discord page checks the gap back to the saved snowflake without losing precision", async () => {
    const cursor = 1580000000000000000n;
    const backlog = Array.from({ length: 103 }, (_, i) => post(String(cursor + BigInt(i))));
    const source: Source = {
        channelId,
        senderId: "webhook/nexus",
        read: async ({ before, limit }) => {
            const page = before ? backlog.filter(msg => BigInt(msg.id) < BigInt(before)) : backlog;
            return page.slice(-limit).reverse();
        },
    };

    const { changes, newest } = await readUpdates(source, String(cursor));
    assert.equal(newest, String(cursor + 102n));
    assert.equal(changes.length, 102);
    assert.equal(changes[0]?.sourceMessageId, String(cursor + 1n));
});
