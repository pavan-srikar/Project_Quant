import type { CustomPineIndicator } from "../types";
import { FX_EVO_DELTA_PROFILE_PART_1 } from "./fxEvoDeltaProfilePart1";
import { FX_EVO_DELTA_PROFILE_PART_2 } from "./fxEvoDeltaProfilePart2";
import { FX_EVO_DELTA_PROFILE_PART_3 } from "./fxEvoDeltaProfilePart3";

export const FX_EVO_DELTA_PROFILE_CODE = [
  FX_EVO_DELTA_PROFILE_PART_1,
  FX_EVO_DELTA_PROFILE_PART_2,
  FX_EVO_DELTA_PROFILE_PART_3,
].join("\n");

export const FX_EVO_DELTA_PROFILE_INDICATOR: CustomPineIndicator = {
  id: "pine_fxevo_delta_profile",
  name: "FX EVO Delta Profile",
  code: FX_EVO_DELTA_PROFILE_CODE,
  overlay: true,
  color: "#FBBD23",
  createdAt: 1700000000005,
};
