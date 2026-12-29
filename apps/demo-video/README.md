# Starpod launch film

The one minute film of a Starpod site and of Starpod Studio, and the images for
its launch, made from real recordings of both.

## Make it

1. Build the site from the repository root with `pnpm install` and
   `pnpm exec astro build`, then serve it with
   `node apps/demo-video/capture/serve.mjs "" 4410`.
2. In `apps/starpod.dev`, start Studio on its fakes and an empty database:
   `pnpm db:migrate`, then
   `FAKE_SITE_URL=http://localhost:4410 pnpm exec astro dev --port 4420`.
   Studio adds a number to an address that is taken, so move `.data` away
   before you record it a second time.
3. Here, run `pnpm install --ignore-workspace`, then record the clips:
   `SITE=http://localhost:4410 STUDIO=http://localhost:4420 pnpm capture [clip ...]`.
   It uses Google Chrome, which plays the episodes' video. Give each clip its
   own process to run up to three at once.
4. `pnpm sound` writes the soundtrack, and `pnpm film` renders the film with it
   to `out/film-1440p.mp4`. Both need `ffmpeg` on your `PATH`.
5. `pnpm stills` renders the images to `out/`. Name some to render only those:
   `pnpm stills og icon`.
6. `pnpm capture screens` takes the straight screenshots, dark and light, into
   `out/screens/`. Use these where a site asks for screenshots.
7. `pnpm cuts` makes the 1080p film, the 17 second teaser, two short clips, the
   landing page's copies, the small icons, and the screenshot sets for Astro's
   theme page and BetaList.

## The landing page's feature tour

With the site served as in step 1, `SITE=http://localhost:4410 pnpm tour`
records the short clips on starpod.studio's landing page, their first frames,
the three theme pictures and the picture behind the live demo. It writes them
to `apps/starpod.dev/src/assets/landing/`. Name some to record only those:
`SITE=http://localhost:4410 pnpm tour people quote themes`. Run it again
whenever the site's look changes.

Phones play a closer view of each clip, since a whole desktop page is too small
to read there. `capture/narrow.mjs` holds the part of each recording they show,
and `pnpm tour` cuts it. `node capture/narrow.mjs [clip ...]` cuts it again from
the clips already there.

`capture/tour.mjs` holds what each clip does. The words beside it are
`features` in `apps/starpod.dev/src/lib/product.ts`.

## Look at the film

`pnpm look` puts two frames of each second on one sheet, `out/look.jpg`, in a
few seconds. `pnpm look Film 10 24 32` looks closer, at 10 frames a second from
0:24 to 0:32. `pnpm studio` opens the film in Remotion.

## How it works

- `capture/recorder.mjs` slows the page's own clock while it records, so a clip
  has many more frames than a screen recording could catch. `clip.json` holds
  the time of each frame and of every click.
- `capture/pages.mjs` opens the site for both recorders.
- `src/Film.tsx` is the edit: a list of shots, each a clip, the pace it plays
  at, and the camera's poses over it. Cuts sit on a grid of half seconds, the
  music's beat.
- `src/camera.tsx` is the camera: a slight lean, focus, light and the cursor. It
  moves on one smooth curve through a shot's poses, with a little sway.
- `film.mjs` draws four pictures for every frame and blends them, which gives
  motion blur.
- `sound/score.mjs` synthesizes the music and the interface sounds, so there is
  no license to clear. The voices are the hosts', from the episode on screen.
  When a cut moves in `src/Film.tsx`, move its sound here.
- `src/Root.tsx` lists the images, and `src/site.ts` holds the address they
  show.
