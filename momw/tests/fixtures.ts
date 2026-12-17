import { modKey, type ListedMod } from "../src/lists.ts";
import type { Mod, Upload } from "../src/nexus.ts";

export const interiors: Mod = {
    name: "Morrowind Interiors Project (OpenMW)",
    gameDomain: "morrowind",
    gameId: 100,
    modId: 52237,
    lists: [
        "I Heart Vanilla",
        "I Heart Vanilla: Director's Cut",
        "Just Good Morrowind",
        "Just Beautiful Morrowind",
    ],
};

export const main: Upload = {
    fileId: 1000075882,
    name: "Morrowind Interiors Project",
    version: "0.7.7",
    category: "MAIN",
    date: 200,
};

export const optional: Upload = {
    ...main,
    fileId: 1000058392,
    name: "Morrowind Interiors Project - Anthology Solstheim",
    category: "OPTIONAL",
    date: 180,
};

export function membership(...mods: ListedMod[]) {
    return new Map(mods.map(mod => [modKey(mod), mod]));
}
