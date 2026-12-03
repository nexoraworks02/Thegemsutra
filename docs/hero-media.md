# Homepage hero media (campaign film and posters)

The homepage hero (`apps/storefront/src/components/home/VideoHero.tsx`) plays a silent campaign
film behind HTML copy. The film and posters are **AI-generated campaign imagery**: the jewelry is
illustrative and is never presented as a product for sale. The page shows "Campaign film · jewelry
shown is illustrative".

The media files are **never committed** to this public repository (`apps/storefront/public/media/`
is git-ignored).

## Files

All files sit in one folder and keep these exact names. Names are versioned: if a file changes, it
gets a new name (`-v3`, …) and `HERO_FILES` in `apps/storefront/src/lib/hero-media.ts` is updated in
the same change.

| File | Used for | Spec |
|---|---|---|
| `thegemsutra-hero-desktop-v2.mp4` | film, viewports ≥ 1024 px | 1280×720, H.264 High, 24 fps, 13.92 s, silent, faststart, ~2.9 MB, seamless loop |
| `hero-desktop-v2.webp` | poster, ≥ 1024 px | 1280×720, exact first frame of the desktop film |
| `thegemsutra-hero-mobile-v2.mp4` | film, < 1024 px | 720×1280 (9:16), H.264 High, 24 fps, 12.54 s, silent, faststart, ~1.9 MB, seamless loop |
| `hero-mobile.webp` | poster, < 1024 px (higher-density screens) | 720×1280 = first frame of the mobile film |
| `hero-mobile-480.webp` | poster, < 1024 px (small / low-density screens) | 480×853, same frame |

The browser downloads **one** poster (`<picture>` + `srcset`) and, after the page has loaded,
**one** film: the one that matches the viewport. No film is loaded with `prefers-reduced-motion`
or Save-Data until the visitor presses Play. Both films open on their poster frame, so nothing
jumps when the film fades in over the poster.

Source of truth for the files: the user's local `THEGEMSUTRA-WEBSITE-HERO-PACK-v2` folder (edit
notes in its README). The original AI clips and the first pack are kept unchanged.

## Local development

Copy the five files into `apps/storefront/public/media/hero/`. Leave `NEXT_PUBLIC_HERO_MEDIA_BASE`
unset. If any file is missing, the hero renders the same copy on a burgundy stage, with no media
and no broken image.

## Production: `NEXT_PUBLIC_HERO_MEDIA_BASE`

Set it to the https folder URL that serves the files, without a trailing slash, e.g.
`https://media.example.com/hero`. It is read at build time (`NEXT_PUBLIC_`), so it must be
set before `next build`. Values that are not `https://` (or a same-origin path like `/media/hero`),
or that contain credentials, a query or a fragment, are ignored, and the local path is used instead.

Requirements for the media host (check each before launch):

1. **Stable HTTPS URLs**: a dedicated host such as `media.<domain>`, valid TLS, no redirects,
   no signed or expiring URLs. Never the protected client-review deployment.
2. **MIME types**: `.mp4` → `Content-Type: video/mp4`; `.webp` → `Content-Type: image/webp`.
3. **Byte ranges**: `Accept-Ranges: bytes`, with `206 Partial Content` for `Range` requests. Safari
   and iOS will not play MP4 without range support.
4. **Caching** (file names are versioned): `Cache-Control: public, max-age=31536000, immutable` on
   all five files, served from a CDN close to Pakistan, with compression off for `.mp4` and `.webp`
   (they are already compressed).
5. **CORS**: not needed today. `<video>` and `<img>` are used without `crossorigin` and no pixels
   are read by script. If `crossorigin` is ever added, the host must send
   `Access-Control-Allow-Origin: https://<store origin>`.
6. **Content-Security-Policy**: if the store adds a CSP, include the media host in `img-src` and
   `media-src`.
7. **Fallback**:
   - If the poster fails to load, it is hidden, the burgundy stage and copy remain, and the film is
     not attempted.
   - If the film fails or autoplay is refused, the poster stays.
   - The local check for missing files runs only for the same-origin path, so verify the five URLs
     after every media change (`curl -I`, and one `curl -r 0-99` per film → `206`).
8. **Privacy**: only these five public campaign files go on the host. No client photographs,
   vault files or manifests.

Do not buy hosting or upload media without approval.
