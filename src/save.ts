import * as core from "@actions/core";
import {
  getInputAsBoolean,
  saveCache,
} from "./utils";

process.on("uncaughtException", (e) => core.info("warning: " + e.message));

const restoreOnly = getInputAsBoolean("restore-only");
// `save` is this fork's older name for the same switch; either one turns saving off.
const saveDisabled = core.getInput("save") === "false";

if (restoreOnly || saveDisabled) {
  core.info("Cache save is disabled");
} else {
  saveCache(false);
}
