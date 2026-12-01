// The setting lane's own contrast code (backend/src/repair-setting-contrast.ts and
// repair-setting-look.ts), loaded for the scripts that build and check a made Sidekick
// (new-sidekick.mjs, sidekick-repair-ready-check.mjs; founder 2026-12-01, docs/SIDEKICK-REPAIR-READY.md
// section 2 "Colours that stay readable"). Reused, not copied: what the lane keeps readable is what
// the check holds a made Sidekick to.
//
// Plain node loads the .ts files by stripping their types (Node 22.18 and later). Where it cannot
// (an older node), `contrastTools` is null and `contrastUnavailable` says why; the scripts then skip
// the contrast part and say so, rather than failing every build.

async function loadContrastTools() {
  try {
    const look = await import("../src/repair-setting-look.ts");
    const contrast = await import("../src/repair-setting-contrast.ts");
    return {
      tools: {
        contrastRatio: look.contrastRatio,
        plainTextOn: look.plainTextOn,
        contrastPairs: contrast.contrastPairs,
        mainBackgroundKey: contrast.mainBackgroundKey,
      },
      problem: null,
    };
  } catch (error) {
    return { tools: null, problem: `the setting lane's contrast code did not load in this node (${process.version}): ${error.message}` };
  }
}

const loaded = await loadContrastTools();

export const contrastTools = loaded.tools;
export const contrastUnavailable = loaded.problem;

const WHITE = "#FFFFFF";
const TEXT_MINIMUM = 4.5;

// Text on a button of this colour: white (the iOS look) while it reads at 4.5:1, else whichever of
// black or white reads better (the lane's plainTextOn); white when the lane's code is not available
export function textColourOn(background) {
  if (contrastTools === null) {
    return WHITE;
  }
  if (contrastTools.contrastRatio(WHITE, background) >= TEXT_MINIMUM) {
    return WHITE;
  }
  return contrastTools.plainTextOn(background);
}
