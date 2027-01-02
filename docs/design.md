# Design

## Two modes

- **Push-to** guides a telescope. The phone is clamped to the tube and finds its
  direction from photos of the stars.
- **Sky view** needs no telescope. The phone is held up by hand, finds its
  direction from its motion sensors, and names what is there.

They share the catalogs and coordinates. Sky view doesn't use the camera, so it
works whatever the camera test below shows.

## What push-to does

A phone is clamped to a Dobsonian's tube with its rear camera facing the sky.
Dobnudge photographs the stars, works out where the camera points (plate
solving), and tells you which way to push the scope to reach a target.

It is push-to, not go-to: there are no motors.

## Decisions

- **The camera looks at the sky, not through the eyepiece.** A phone's main
  camera sees roughly 65° × 50° with many usable stars. Through a 30 mm
  eyepiece at 40x it would see about 1.3°.
- **Web app first.** A native iOS app would control the camera better, but needs
  a Mac or a cloud build. The solver and catalog should carry over to one.
- **No app switching during use.** Going back and forth to the Camera app would
  bump the phone out of alignment.
- **Everything works offline** after the first load. Only comet elements need
  occasional updates.
- **Photos stay on the phone.** Nothing is uploaded.

## The main risk

Safari doesn't dependably let a page set exposure or focus, so single live
frames may show only the brightest stars. The first thing to find out is whether
adding up many live frames reveals enough stars to solve. The camera test page
exists to answer that on a real phone under a real sky.

**Result, 2 January 2027:** it works on an iPhone at 2160 × 3840. Two seconds of
frames solved with no hint, matching 17 stars. One frame solved once the lens was
known. All were within 1.5′ of the 64-second answer. This is one phone under one sky.

If it fails elsewhere, the fallbacks are:

1. The photo picker (`<input type="file" capture>`), which opens the camera from
   the page. It still means touching the phone.
2. A native app.

## Calibration

The telescope's aim always falls on the same pixel of the camera image, as long
as the phone doesn't move on the tube.

1. Center a known star in the eyepiece and tell the app which it is.
2. The app solves a frame, then stores the pixel where that star falls
   (`skyToPixel`).
3. From then on, `pixelToSky` at that pixel gives the telescope's aim.

A calibration is only valid for the same camera, zoom, resolution and
orientation. A live frame and a Camera app photo need separate calibrations.

## Live guidance

`live.html` joins two sources, because each fails where the other works:

- **The stars** give the true direction, but only while the scope rests. `FixFinder`
  adds up 1 s of video and solves it. If that fails it goes on to 2, 3 and 4 s, then
  starts over.
- **The motion sensors** follow a push smoothly, but drift. `Tracker` turns the last
  star fix by the rotation measured since. Only differences are used, so the compass
  and the arbitrary zero of `alpha` don't matter. The next fix replaces it all.

While the sensors report movement, frames are dropped, because the stars are smeared.
Without motion access everything still works, but the arrows only update at rest.

There is one arrow for each axis of a Dobsonian. "On target" means within 0.3°, and
only appears once the stars confirm it.

The alignment is kept for 12 hours, in case Safari reloads the page. It is wrong if
the phone was moved on the tube since, so the page says when it was made.

To find out at the telescope: how far the sensors drift during a push, how fast 4K
frames are solved on the phone, and what it does to heat and battery.

## Accuracy budget

A 30 mm eyepiece on a 1200 mm scope shows about 1.3°, so a target is in view if
the total error is under about 0.6°. At full photo resolution a pixel is about
1 arcminute. In a 1080p live frame it is about 2.

## Star solver

`solveStars` gets detected stars and finds the camera's rotation, focal length
and distortion with no idea where it points.

1. Take two bright detections. For each plausible focal length, find every pair
   of catalog stars the same angle apart. Each fixes a trial pose.
2. Look up where the other detections land on a map of the sky, and keep the
   poses where several land near a star.
3. Fit rotation, focal length and distortion to those, tightening the tolerance.
4. Accept only if all of these hold:
   - Fewer than one in a million accidental matches this good are expected per
     image, counting every pose tried. `significance.ts` explains the calculation.
   - The expected error at the worst corner is under 0.2° (one sigma).
   - No single star moves a corner by more than 0.3°.

The last two matter with few stars: the match can be certain while the corners
are still badly known. Passing the `previous` solution mostly removes that
problem, because the lens doesn't change between frames.

`node scripts/benchmark-solver.mjs` measures solve rate, accuracy and time on
synthetic images.

`src/push-to.test.ts` runs the whole of push-to on a simulated Dobsonian:
calibrate on a star, solve, push as told but not exactly, solve again.

### Real photos

Ten openly licensed photos with exposures of 0.17 to 3 s all solve, shrunk to
1920 pixels to match live video. They include an iPhone 16 Pro and 17 Pro Max.
In eight, the center is within 5 arcminutes of Astrometry.net's solver. It found no
reliable answer for the other two, but there the brightest star is where the solution
puts Arcturus and Polaris. The eight are regression tests in
`src/solver/fixtures/photos.json`.

- Cropped and zoomed photos need the `zoom` option. Ultra-wide (0.5x) lenses
  aren't supported.
- Darkened to imitate a live video frame, with noise of 2 brightness steps, four
  photos still solved with 15 to 60 times less light. Past that the solver gave no
  answer rather than a wrong one.
- Phone photos are cleaned up by the camera app, and Safari's video may not be.
  Only the camera test on a phone can settle that.

`node scripts/solve-photos.mjs photo.jpg` tries any photo.

## Working offline

`npm run build` writes `sw.js`, a service worker listing every file in the build
with its hash. The first visit saves them all, and later visits use the saved copy.

- **Updates** download in the background and show the next time a page is opened.
  The start page reloads by itself. The previous version is kept, so an open page
  can still load its own scripts.
- **All or nothing.** A version is only used once every file has arrived and matches
  its hash. A proxy that rewrites the pages would therefore stop the app being saved.
- **The start page checks the saved files** before it says "Ready for offline use".
  A Home Screen app may have its own storage, so it needs one visit of its own.

The icon's source is `docs/icon.svg`.

## Sky view

**Search.** Following the phone, an arrow around the ring points to the object
until it is in the middle. Moved by hand, the view goes straight there.

**Direction.** The gyro and gravity give a smooth direction with an arbitrary
north. The compass finds the real north, and the user can correct it.

- Safari's `webkitCompassHeading` is relative to magnetic north
  ([WebKit source](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/platform/ios/WebCoreMotionManager.mm)),
  so the World Magnetic Model turns it into true north.
- `alpha` starts at an arbitrary angle, and may start at another one after the
  page was hidden. Everything learned from it is dropped then.
- The heading is reported to turn around by 180° when the camera points more than
  about 45° up ([measurements](https://github.com/AR-js-org/locar.js/pull/39)).
  Apple doesn't document this. So the compass only counts while the screen faces
  up, and the gyro carries the direction when the phone is raised.
- Rotations are matrices and quaternions throughout, so nothing special happens
  at the zenith.

**Alignment.** The user covers a known star with the phone, taps Mark and picks
its name, or drags the drawn sky. Only stars near the altitude the phone reports
are offered, because gravity is trustworthy when the compass isn't. The
correction is a turn about the vertical plus at most 12° of tilt.
`Pointing.alignSolution` takes a plate solve the same way, which is how the star
solver could correct the compass later.

**Accuracy.** These are estimates until it is tried on a phone.

| | Typical error |
|---|---|
| Compass, before aligning | 5 to 20°, more near steel, cars or magnets |
| Altitude, from gravity | about 1° |
| After aligning by hand | 2 to 3°, limited by sighting along the phone |
| Gyro drift after aligning | unknown |

This is good enough to name bright stars and constellations, not to aim a
telescope. The page says "approximate" until it is aligned.

## Modules

| Folder | Job |
|---|---|
| `src/types.ts`, `src/geometry.ts` | Shared types and pixel/sky conversion |
| `src/camera/` | Live camera, frame stacking, star detection, test page |
| `src/solver/` | Star catalog, pattern matching, pose fit |
| `src/sky/` | Targets, comets, time and alt/az, push directions |
| `src/skyview/` | Sky view: motion sensors, alignment, the drawn sky, `sky.html` |
| `src/live/` | Live guidance: repeated solving, motion tracking, arrows, `live.html` |
| `src/offline/` | Start page, service worker |

`src/solver/` and `src/sky/` must not touch the DOM, so they can run in a worker,
in tests, and possibly in a native app. In `src/skyview/`, only `main.ts` and
`draw.ts` do. In `src/live/`, only `main.ts` does.
