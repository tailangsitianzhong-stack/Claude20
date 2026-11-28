import oresJson from "../data/ores.json";
import type { Ore } from "./types";

export * from "./types";
export * from "./analyze";
export * from "./mining";

export const ORES = oresJson as Ore[];
