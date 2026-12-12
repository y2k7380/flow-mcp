#!/usr/bin/env node
// 0-credit live diagnostic script meant for the user's own macOS Terminal.
// Inspects Chrome Flow login/session state, local character consistency profiles,
// feature projects under ~/flow-mcp-out/, and Flow cast when signed into a project.

import { LocalCore, OUTPUT_ROOT } from "../dist/core.js";

async function main() {
  const core = new LocalCore();

  const [features, profiles, status] = await Promise.all([
    core.feature_status({}),
    core.character_profile({ action: "list" }),
    core.status({ detailed: true }),
  ]);

  let flowCharacters = [];
  if (status?.flow?.signedIn && status?.flow?.inProject) {
    flowCharacters = await core.characters().catch(() => []);
  }

  let audit = null;
  if (features.features?.some((f) => f.project === "NeonHorizon_FlowReady")) {
    audit = await core.character_audit({ project: "NeonHorizon_FlowReady" }).catch(() => null);
  }

  console.log(
    JSON.stringify(
      {
        output_root: OUTPUT_ROOT,
        flow_session: status.flow,
        local_profiles: profiles.profiles.map((p) => ({
          name: p.name,
          voice: p.voice,
          kokoro_voice: p.kokoro_voice,
          anchors: p.never_change?.length ?? 0,
        })),
        flow_project_characters: flowCharacters.map((c) => c.name),
        feature_projects: features.features,
        neon_horizon_audit: audit,
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
