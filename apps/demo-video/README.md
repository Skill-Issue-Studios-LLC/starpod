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
