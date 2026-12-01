import type { CustomPineIndicator } from "../types";
import { LE_BREAKER_PART_1 } from "./leBreakerPart1";
import { LE_BREAKER_PART_2 } from "./leBreakerPart2";
import { LE_BREAKER_PART_3 } from "./leBreakerPart3";
import { LE_BREAKER_PART_4 } from "./leBreakerPart4";
import { LE_BREAKER_PART_5 } from "./leBreakerPart5";

export const LE_BREAKER_CODE = [
  LE_BREAKER_PART_1,
  LE_BREAKER_PART_2,
  LE_BREAKER_PART_3,
  LE_BREAKER_PART_4,
  LE_BREAKER_PART_5,
].join("\n");

export const LE_BREAKER_INDICATOR: CustomPineIndicator = {
  id: "pine_le_breaker",
  name: "LE Breaker v1.9.2",
  code: LE_BREAKER_CODE,
  overlay: true,
  color: "#1FA85A",
  createdAt: 1700000000006,
};
