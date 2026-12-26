// Sets how the macOS build is signed, before electron-builder runs (CI only;
// the change to package.json isn't committed).
//
// - With an Apple Developer ID certificate (CSC_LINK secret): signed with it,
//   hardened runtime on, and notarised when APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD
//   and APPLE_TEAM_ID are set too. Opens with no warning.
// - Without: ad-hoc signed ("-"). Apple silicon Macs refuse to run an app with
//   no valid signature at all and call it "damaged"; an ad-hoc signed one opens
//   after the person allows it once (System Settings → Privacy & Security →
//   Open Anyway). Ad-hoc signing can't use the hardened runtime: its library
//   check would reject Electron's own frameworks.
import { readFileSync, writeFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const mac = (pkg.build.mac ||= {});
if (process.env.CSC_LINK) {
  mac.hardenedRuntime = true;
  if (process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID) mac.notarize = true;
  console.log(`macOS: Developer ID signing${mac.notarize ? " and notarisation" : " (no notarisation: Apple ID secrets missing)"}`);
} else {
  mac.identity = "-";
  mac.hardenedRuntime = false;
  console.log("macOS: ad-hoc signing (no Developer ID certificate)");
}
writeFileSync("package.json", `${JSON.stringify(pkg, null, 2)}\n`);
