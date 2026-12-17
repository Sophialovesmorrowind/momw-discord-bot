import assert from "node:assert/strict";
import test from "node:test";
import { catalog, listMods, nexusId, publishedLists } from "../src/lists.ts";
import { publishedMods, uploads } from "../src/nexus.ts";
import { interiors, main, membership, optional } from "./fixtures.ts";

const grid = `
    <a href="/lists/draft/">Unlisted</a>
    <div id="mod-list-grid">
        <div class="listtitle"><a href="/lists/first/">First</a></div>
        <div class="listtitle"><a href="/lists/second/">Director&#x27;s Cut</a></div>
        <div class="listtitle"><a href="/lists/morrowind-pbr/">PBR</a></div>
        <div class="listtitle"><a href="/lists/test-wip/">WIP</a></div>
        <div class="listtitle"><a href="/lists/one-day-modernization/">Old</a></div>
        <div class="listtitle"><a href="/lists/one-day-morrowind-modernization/">Retired</a></div>
        <div class="listtitle"><a href="https://elsewhere.invalid/lists/test/">Offsite</a></div>
    </div>
    <div id="mod-list-grid">
        <div class="listtitle"><a href="/mods/game/">Original game</a></div>
    </div>`;

const url = "https://www.nexusmods.com/morrowind/mods/52237";
const step = {
    url,
    dl_url: "",
    on_lists: ["test-wip", "morrowind-pbr"],
    download_info: [{ nexus_file_id: 1000075882, direct_download: null }],
};

test("the public grid determines membership and merges repeated mods across lists", async t => {
    const requested: string[] = [];
    t.mock.method(globalThis, "fetch", async (address: string) => {
        const path = new URL(address).pathname;
        requested.push(path);
        if (path === "/lists/") return new Response(grid);

        return Response.json([step, step]);
    });

    const { mods, lists } = await catalog();
    assert.deepEqual(requested, ["/lists/", "/api/lists/first", "/api/lists/second"]);
    assert.equal(lists.size, 2);
    assert.deepEqual([...mods.values()], [{
        gameDomain: "morrowind",
        modId: 52237,
        lists: ["First", "Director's Cut"],
    }]);
});

test("a broken page or a failed list never yields a partial catalog", async t => {
    assert.throws(() => publishedLists("<html>Maintenance</html>"), /no published lists/);
    assert.throws(() => listMods([], "Missing"), /Empty/);
    assert.throws(() => listMods([{}], "Malformed"), /Invalid/);

    t.mock.method(globalThis, "fetch", async (address: string) => {
        if (address.endsWith("/lists/")) return new Response(grid);
        if (address.endsWith("/second")) return new Response(null, { status: 503 });
        return Response.json([step]);
    });

    await assert.rejects(catalog(), /503/);
});

test("only explicit Nexus mod URLs contribute IDs, never file IDs, text or lookalike domains", () => {
    assert.deepEqual(nexusId("http://nexusmods.com/Morrowind/mods/52237/?tab=files#x"),
        { gameDomain: "morrowind", modId: 52237 });

    for (const bad of [
        "https://www.nexusmods.com.fake.example/morrowind/mods/52237",
        "https://www.nexusmods.com@fake.example/morrowind/mods/52237",
        "https://fake.example@www.nexusmods.com/morrowind/mods/52237",
        "https://www.nexusmods.com/morrowind/mods/0",
        url + "oops", url + "/files/50", "file:///morrowind/mods/52237", null,
    ]) {
        assert.equal(nexusId(bad), undefined);
    }

    const mods = listMods([
        { ...step, url: "https://example.org", description: url },
        { ...step, url: null, dl_url: url + "?file_id=77" },
        { ...step, url: "", download_info: [{ direct_download: url.replace("morrowind", "skyrim") }] },
    ], "First");
    assert.deepEqual([...mods.keys()], ["morrowind/52237", "skyrim/52237"]);
});

test("Nexus lookups request at most 50 mods and exclude hidden and unrelated results", async t => {
    const listed = membership(...Array.from({ length: 51 }, (_, i) => ({ ...interiors, modId: i + 1 })));
    const sizes: number[] = [];

    t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
        const { ids, count } = JSON.parse(String(init.body)).variables;
        assert.equal(count, ids.length);
        sizes.push(count);

        const nodes = ids.map(({ modId }: { modId: number }) => ({
            modId,
            gameId: 100,
            game: { domainName: "morrowind" },
            name: "Listed mod",
            status: modId === 3 ? "hidden" : "published",
            updatedAt: "2026-01-01T01:00:00Z",
        }));
        nodes.push({ ...nodes[0], modId: 97 }, { ...nodes[0], game: { domainName: "skyrim" } });

        return Response.json({ data: { legacyModsByDomain: { nodes } } });
    });

    const mods = await publishedMods(listed);
    assert.deepEqual(sizes, [50, 1]);
    assert.equal(mods.length, 50);
    assert.ok(mods.every(mod => mod.modId !== 3 && mod.modId <= 51 && mod.gameDomain === "morrowind"));
});

test("file queries keep active uploads in date order and reject mismatched IDs or partial GraphQL results", async t => {
    const identity = { game: { domainName: "morrowind" }, modId: interiors.modId };
    const retired = ["OLD_VERSION", "REMOVED", "ARCHIVED"].map(category => ({ ...main, category }));
    const modFiles = [main, ...retired, optional].map(file => ({ ...file, ...identity }));

    const responses = [
        { data: { modFiles } },
        { data: { modFiles: [{ ...identity, ...main, modId: 99 }] } },
        { data: { modFiles: [] }, errors: [{ message: "partial failure" }] },
    ];
    t.mock.method(globalThis, "fetch", async () => Response.json(responses.shift()));

    const files = await uploads(interiors);
    assert.deepEqual(files.map(file => file.fileId), [optional.fileId, main.fileId]);
    await assert.rejects(uploads(interiors), /wrong mod/);
    await assert.rejects(uploads(interiors), /partial failure/);
});
