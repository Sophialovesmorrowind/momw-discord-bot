import assert from "node:assert/strict";
import test from "node:test";
import { catalog, listMods, modLink, publishedLists } from "../src/lists.ts";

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
        url,
        title: "Nexus mod #52237",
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
    const link = "http://nexusmods.com/Morrowind/mods/52237/?tab=files#x";
    assert.deepEqual(modLink(link, "Example"), {
        gameDomain: "morrowind", modId: 52237, title: "Example", url: link,
    });

    for (const bad of [
        "https://www.nexusmods.com.fake.example/morrowind/mods/52237",
        "https://www.nexusmods.com@fake.example/morrowind/mods/52237",
        "https://fake.example@www.nexusmods.com/morrowind/mods/52237",
        "https://www.nexusmods.com/morrowind/mods/0",
        url + "oops", url + "/files/50", "file:///morrowind/mods/52237", null,
    ]) {
        assert.equal(modLink(bad), undefined);
    }

    const mods = listMods([
        { ...step, url: "https://example.org", description: url },
        { ...step, url: null, dl_url: url + "?file_id=77" },
        { ...step, url: url.replace("morrowind", "skyrim") },
        { ...step, url: "", download_info: [{ direct_download: url.replace("52237", "25") }] },
    ], "First");
    assert.deepEqual([...mods.keys()], ["morrowind/52237", "skyrim/52237"]);
});
