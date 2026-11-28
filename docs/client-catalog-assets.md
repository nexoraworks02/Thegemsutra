# Client catalog assets (C1)

Local, repeatable processing of the real client product photos into a private asset vault and a
versioned catalog manifest. **No Medusa import, no storefront, no upload.** The photos, the vault,
the reviewed grouping config and every generated file stay outside this public repository.

Code: `services/image/src/client-catalog/` (`schema.ts`, `pipeline.ts`, tests) and
`services/image/scripts/client-catalog.ts`.

## Commands

```
npm run client-catalog -w @jemsutra/image-service -- plan     --source <photos> --vault <vault>
npm run client-catalog -w @jemsutra/image-service -- apply    --source <photos> --vault <vault> [--accept-source-changes]
npm run client-catalog -w @jemsutra/image-service -- status   --vault <vault>
npm run client-catalog -w @jemsutra/image-service -- rollback --vault <vault>
npm run client-catalog -w @jemsutra/image-service -- activate vNNNN --vault <vault>
```

`plan` is a dry run and writes nothing. `apply` writes only inside the vault. The config defaults to
`<vault>/config/grouping.json` (`--config <file>` to override). Add `--json` for the full report.

## Vault layout

```
<vault>/
  .thegemsutra-client-vault          marker; the pipeline refuses unmarked non-empty folders
  config/grouping.json               the human-reviewed grouping (edit this)
  config/history/vNNNN.json          exact config behind each manifest version
  originals/<aa>/<sha256>.<ext>      byte-for-byte copies of every source file (EXIF/ICC untouched)
  provenance.json                    original filename -> checksum, size, mtime, first seen, change history
  derivatives/<photoId>/w<W>-<hash10>.<webp|avif>
  manifests/vNNNN.json               immutable catalog versions
  current.json                       pointer to the active version
  reports/vNNNN.json                 run report behind each version
  medusa-map.json                    GS id -> Medusa id; empty until an approved import fills it
```

## Safety rules enforced by the pipeline

- The source folder is only read. Files are size-capped and fully decoded; damaged images that a
  product uses stop the run.
- The vault must not be inside the source folder or inside any Git repository.
- Previously recorded source files that change or disappear stop the run until reviewed
  (`--accept-source-changes` records the new checksum in the file's history).
- Duplicates: byte-identical copies are verified by checksum; "same photo re-saved" pairs are
  verified at full resolution block by block, so a local edit (a stone added, a charm moved) is
  refused as a duplicate. Edited copies are always kept as separate photos. Undeclared look-alikes
  are reported, never merged.
- Derivatives: sRGB, EXIF orientation applied, `fit: inside`, never enlarged, never cropped, no
  background removal, no generated imagery. Widths 400/800/1200/1600/2048 up to the source width,
  plus the source width itself. WebP (q82) and AVIF (q55); names include a content hash.
- An identical re-run writes nothing. Product IDs are permanent: a removed ID is refused; use
  `retired: true`.

## Status model

Four independent fields per product: `grouping` (visually-reviewed / needs-review), `identity` and
`specifications` (unconfirmed / client-confirmed), `publication` (not-approved / approved).
Any confirmed or approved value requires an evidence record (`by`, `date`, `reference`); approval
also requires confirmed identity and specifications. Titles and descriptions are tagged
`provisional` until specifications are confirmed, and `facts` (price, metal, stones...) can only be
recorded after that. Nothing provisional may be offered for real purchase.

## Typical updates

| Change | How |
|---|---|
| Final title / description | edit `grouping.json`, `plan`, `apply` (new version, derivatives reused) |
| Reorder a gallery | reorder `gallery` entries; first entry is the primary photo |
| Add photos | add files to the source folder and to a product's `gallery` |
| Correct a grouping | move gallery entries between products; retire emptied IDs |
| Undo | `rollback` or `activate vNNNN`; copy `config/history/vNNNN.json` back to keep editing from it |
