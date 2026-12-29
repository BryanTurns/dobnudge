# Design

## What it does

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

If it fails, the fallbacks are:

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
   - Fewer than 0.0001 accidental matches this good are expected per image,
     counting every pose tried. `significance.ts` explains the calculation.
   - The expected error at the worst corner is under 0.2° (one sigma).
   - No single star moves a corner by more than 0.3°.

The last two matter with few stars: the match can be certain while the corners
are still badly known. Passing the `previous` solution mostly removes that
problem, because the lens doesn't change between frames.

`node scripts/benchmark-solver.mjs` measures solve rate, accuracy and time on
synthetic images.

## Modules

| Folder | Job |
|---|---|
| `src/types.ts`, `src/geometry.ts` | Shared types and pixel/sky conversion |
| `src/camera/` | Live camera, frame stacking, star detection, test page |
| `src/solver/` | Star catalog, pattern matching, pose fit |
| `src/sky/` | Targets, comets, time and alt/az, push directions |
| `src/app/` | The interface that joins them |

`src/solver/` and `src/sky/` must not touch the DOM, so they can run in a worker,
in tests, and possibly in a native app.
