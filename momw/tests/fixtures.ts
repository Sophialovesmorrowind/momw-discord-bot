import { modKey, type ModLink } from "../src/lists.ts";

export const interiors: ModLink = {
    title: "Morrowind Interiors Project (OpenMW)",
    gameDomain: "morrowind",
    modId: 52237,
    url: "https://www.nexusmods.com/morrowind/mods/52237",
};

export function membership(...mods: ModLink[]) {
    return new Map(mods.map(mod => [modKey(mod), mod]));
}
