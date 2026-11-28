/**
 * Client catalog asset pipeline (C1) - local only, no Medusa, no storefront.
 *
 *   npm run client-catalog -w @jemsutra/image-service -- plan  --source <photos> --vault <vault> [--config <file>]
 *   npm run client-catalog -w @jemsutra/image-service -- apply --source <photos> --vault <vault> [--config <file>] [--accept-source-changes]
 *   npm run client-catalog -w @jemsutra/image-service -- status   --vault <vault>
 *   npm run client-catalog -w @jemsutra/image-service -- rollback --vault <vault>
 *   npm run client-catalog -w @jemsutra/image-service -- activate vNNNN --vault <vault>
 *
 * Default config: <vault>/config/grouping.json. The source folder is only read. The vault must be
 * outside any Git repository. Exit status: 0 ok, 1 refused/problems, 2 usage.
 */
import path from "node:path";
import { activateVersion, currentVersion, listVersions, readManifest, rollback, runClientCatalog } from "../src/client-catalog/pipeline";

const args = process.argv.slice(2);
const cmd = args[0];
const opt = (k: string) => {
  const i = args.indexOf(k);
  return i > 0 ? args[i + 1] : undefined;
};
const usage = () => {
  console.error("Usage: client-catalog <plan|apply|status|rollback|activate vNNNN> --source <folder> --vault <folder> [--config <file>] [--accept-source-changes] [--json]");
  process.exit(2);
};
const vault = opt("--vault");
if (!cmd || !vault) usage();
const V = path.resolve(vault!);

if (cmd === "status") {
  const m = readManifest(V);
  console.log(`Versions: ${listVersions(V).join(", ") || "(none)"}\nActive: ${currentVersion(V) ?? "(none)"}${m ? ` - ${m.products.length} products, ${m.photos.length} photos` : ""}`);
  process.exit(0);
}
if (cmd === "rollback" || cmd === "activate") {
  try {
    const v = cmd === "rollback" ? rollback(V) : (activateVersion(V, args[1]!), args[1]!);
    console.log(`Active version is now ${v}.`);
    process.exit(0);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}
if (cmd !== "plan" && cmd !== "apply") usage();
const source = opt("--source");
if (!source) usage();
const config = opt("--config") ?? path.join(V, "config", "grouping.json");
const t0 = Date.now();
const r = await runClientCatalog({ source: source!, vault: V, config, mode: cmd as "plan" | "apply", acceptSourceChanges: args.includes("--accept-source-changes") });
if (args.includes("--json")) console.log(JSON.stringify(r, null, 2));
else {
  const icon = { error: "ERROR  ", warning: "WARNING", info: "INFO   " } as const;
  console.log(`Client catalog ${cmd === "plan" ? "PLAN (dry run - nothing written)" : "APPLY"}`);
  console.log(`Source: ${r.source.files} files, ${r.source.uniqueContents} unique contents, new ${r.source.newFiles.length}, changed ${r.source.changedFiles.length}, missing ${r.source.missingFiles.length}, unassigned ${r.source.unassigned.length}`);
  console.log(`Photos: ${r.photos.unique} unique contents, ${r.photos.inGalleries} in galleries, ${r.photos.samePhotoDuplicates} re-saved duplicates, ${r.photos.byteIdenticalCopies} byte-identical copies, ${r.photos.editedCopies} edited copies (kept separate)`);
  console.log(`Derivatives: ${r.derivatives.total} total (${cmd === "plan" ? "to generate" : "generated"} ${r.derivatives.generated}, reused ${r.derivatives.reused})${cmd === "apply" ? ` - webp ${r.derivatives.webp}, avif ${r.derivatives.avif}` : ""}`);
  if (cmd === "apply") console.log(`Originals: copied ${r.originals.copied}, already in vault ${r.originals.alreadyInVault}`);
  console.log(`Products: ${r.products}`);
  if (r.diff) console.log(`Changes vs active: +${r.diff.added.length} products, ${r.diff.titleChanged.length} titles, ${r.diff.galleryChanged.length} galleries, ${r.diff.statusChanged.length} statuses, ${r.diff.retired.length} retired, photos +${r.diff.photosAdded.length}/-${r.diff.photosRemoved.length}`);
  for (const i of r.issues.filter((x) => x.severity !== "info").slice(0, 40)) console.log(`  ${icon[i.severity]} ${i.field}: ${i.message}`);
  console.log(r.ok ? `RESULT: ok${r.unchanged ? " - no changes" : ""}${r.version ? ` - active version ${r.version}` : ""} (${((Date.now() - t0) / 1000).toFixed(1)}s)` : "RESULT: refused. Fix the errors above.");
}
process.exit(r.ok ? 0 : 1);
