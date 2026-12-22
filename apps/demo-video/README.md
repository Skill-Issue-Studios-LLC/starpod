# Starpod demo video

A 68 second product video of a Starpod site, made from real recordings.

1. Run a Starpod site, for example `pnpm exec astro dev --port 4341 --ignore-lock`
   from the repository root, after its own `pnpm install`.
2. `pnpm install --ignore-workspace` here, then
   `node capture/capture.mjs [scene ...]` records each scene from the site into
   `public/captures` as an mp4, with a JSON log of every pointer move and
   click. `BASE` sets the site's URL. It records with Google Chrome, which
   plays the episodes' H.264 video, and needs `ffmpeg` and `ffprobe` on your
   `PATH`.
3. `pnpm render` writes `out/starpod-demo.mp4`; `pnpm studio` opens the
   composition to tune camera poses and timing.

The camera in `src/Demo.tsx` is a list of poses per scene, keyed to the clip's
own seconds, so a pose can be aimed at the click times in the scene's JSON.

## Launch images

`pnpm stills` renders the share image, the Product Hunt gallery and thumbnail,
and a square post image from the same recordings to `out/`. Name some to render
only those: `node stills.mjs og square`. The gallery's headlines and moments
are in `src/Root.tsx`.

`src/site.ts` holds the address that the film and the square image show.

This cuts a 16 second teaser of the transcript scenes from the film:

```bash
ffmpeg -ss 13.1 -to 29.2 -i out/starpod-demo.mp4 -c:v libx264 -crf 20 -pix_fmt yuv420p -movflags +faststart -an out/teaser.mp4
```
