import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { announce, type Release } from "../src/feed.ts";
import { createPoll, pollSeconds } from "../src/poll.ts";
import { notices, readUpdates, sender, sourceLink, type FeedPost, type Source } from "../src/source.ts";
import { Store } from "../src/store.ts";
import { interiors, main, membership, optional } from "./fixtures.ts";

const channelId = "2000000000000000000";
const link = `https://discord.com/channels/1000000000000000000/${channelId}/3000000000000000000`;
const url = "https://www.nexusmods.com/morrowind/mods/52237?utm_source=discordbot&utm_medium=app&utm_content=subscribedgame";

function post(id: string, titleUrl = url): FeedPost {
    return {
        id,
        channelId,
        author: { id: "sender", bot: true },
        webhookId: "nexus",
        createdTimestamp: 210_000,
        embeds: [{
            url: titleUrl,
            author: { name: "Mod Updated (Morrowind)" },
            timestamp: new Date(main.date * 1000).toISOString(),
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

    const sent: Release[] = [];
    const poll = {
        store,
        source,
        listed: membership(interiors),
        now: 100,
        send: async (release: Release) => String(sent.push(release)),
    };

    const requests = { site: 0, mods: 0, files: 0 };
    const status = { offline: false, failLookup: false, listed: true, hidden: false };
    const identity = { game: { domainName: "morrowind" }, modId: interiors.modId };

    t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
        if (input === "https://modding-openmw.com/lists/") {
            requests.site++;
            if (status.offline) return new Response(null, { status: 503 });
            return new Response('<div id="mod-list-grid"><div class="listtitle"><a href="/lists/a/">List</a></div></div>');
        }

        if (input.endsWith("/api/lists/a")) {
            const active = status.listed ? url : url.replace("52237", "43210");
            return Response.json([{ url: active, download_info: [] }]);
        }

        assert.equal(input, "https://api.nexusmods.com/v2/graphql");
        const { query, variables } = JSON.parse(String(init.body));
        if (query.includes("legacyModsByDomain")) {
            requests.mods++;
            assert.deepEqual(variables.ids, [{ gameDomain: interiors.gameDomain, modId: interiors.modId }]);
            if (status.failLookup) return new Response(null, { status: 502 });

            const nodes = [{ ...interiors, ...identity, status: status.hidden ? "hidden" : "published" }];
            return Response.json({ data: { legacyModsByDomain: { nodes } } });
        }

        requests.files++;
        const old = { ...main, fileId: 3, date: 40 };
        const future = { ...main, fileId: 4, date: 250 };
        const modFiles = [old, main, optional, future].map(file => ({ ...file, ...identity }));
        return Response.json({ data: { modFiles } });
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

test("a mixed post filters every embed and merges shared lists without old or future files", async t => {
    const { poll, history, sent, requests } = scenario(t);
    assert.deepEqual(await announce(poll), { baseline: true, posted: 0 });
    assert.equal(requests.mods, 0);

    const combined = post("2", url.replace("52237", "61301"));
    combined.embeds = [...combined.embeds, ...post("2").embeds, ...post("2").embeds];
    history.push(combined, post("3"));

    const update = await announce(poll);
    assert.equal(update.posted, 2);
    assert.deepEqual(sent.map(release => release.file.fileId), [optional.fileId, main.fileId]);
    assert.deepEqual(sent[0]?.mod.lists, interiors.lists);
    assert.deepEqual(requests, { site: 0, mods: 1, files: 1 });

    await announce(poll);
    assert.equal(requests.mods, 1, "idle polls never query Nexus");
    history.push(post("4"));
    await announce(poll);
    assert.equal(sent.length, 2, "repeated source notices cannot repeat a file");
});

test("ignore other webhooks, members, off-list mods, unrelated games and hidden mods", async t => {
    const { poll, history, sent, requests, status } = scenario(t);
    await announce(poll);

    history.push(
        { ...post("2"), webhookId: "other" },
        { ...post("3"), webhookId: null, author: { id: "nexus", bot: false } },
        post("4", url.replace("52237", "61301")),
        post("5", url.replace("morrowind", "skyrim")),
    );
    await announce(poll);
    assert.equal(requests.mods, 0);
    assert.equal(poll.store.snapshot()?.lastId, "5");

    history.push(post("6"));
    status.hidden = true;
    await announce(poll);
    assert.equal(requests.files, 0);
    assert.deepEqual(sent, []);
});

test("a direct file link selects just that file", async t => {
    const { poll, history, sent } = scenario(t);
    await announce(poll);

    const update = post("2");
    const embed = update.embeds[0]!;
    const direct = `[Download](${url}&file_id=${optional.fileId})`;
    update.embeds = [{ ...embed, url: null, fields: [{ name: "Direct Download", value: direct }] }];
    assert.equal(notices(update)[0]?.fileId, optional.fileId);

    history.push(update);
    await announce(poll);
    assert.deepEqual(sent.map(release => release.file.fileId), [optional.fileId]);
});

test("new uploads include the initial active files and carry a new mod label", async t => {
    const { poll, history, sent } = scenario(t);
    await announce(poll);

    const upload = post("2");
    upload.embeds = [{ ...upload.embeds[0]!, author: { name: "New Mod Upload (Morrowind)" } }];
    history.push(upload);
    await announce(poll);

    assert.deepEqual(sent.map(release => release.file.fileId), [3, optional.fileId, main.fileId]);
    assert.ok(sent.every(release => release.newMod));
});

test("failed lookups and partial Discord delivery preserve the cursor and retry outstanding files", async t => {
    const { poll, history, sent, status } = scenario(t);
    await announce(poll);
    history.push(post("2"));

    status.failLookup = true;
    await assert.rejects(announce(poll), /502/);
    assert.equal(poll.store.snapshot()?.lastId, "1");
    status.failLookup = false;

    const send = async (release: Release) => {
        if (release.file.fileId === main.fileId) throw new Error("Discord unavailable");
        return poll.send(release);
    };
    await assert.rejects(announce({ ...poll, send }), /Discord unavailable/);
    assert.equal(poll.store.snapshot()?.lastId, "1");

    await announce(poll);
    assert.deepEqual(sent.map(release => release.file.fileId), [optional.fileId, main.fileId]);
    assert.equal(poll.store.snapshot()?.lastId, "2");
});

test("the hourly catalog removes departed mods and failed refreshes pause delivery", async t => {
    const { poll, history, requests, status, sent } = scenario(t);
    const tick = createPoll(poll.store, poll.source, poll.send);
    assert.equal(pollSeconds, 300);

    for (let time = 0; time < 3600; time += pollSeconds) await tick(time);
    assert.deepEqual(requests, { site: 1, mods: 0, files: 0 });

    history.push(post("2"));
    status.offline = true;
    await assert.rejects(tick(3600), /503/);
    assert.equal(poll.store.snapshot()?.lastId, "1");

    status.offline = false;
    status.listed = false;
    await tick(3900);
    assert.equal(requests.site, 3);
    assert.equal(requests.mods, 0);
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
    assert.equal(changes.get("morrowind/52237")?.length, 102);
});
