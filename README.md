# The Pilot

*A wilderness bush-flying sandbox by **Bad Ideas Works**.*

You own a battered little taildragger. Deliver supplies to remote settlements,
fly passengers with opinions, land in ridiculous places, camp under the wing
and keep the thing held together with money you mostly don't have.

**Play:** https://badsadcode.github.io/ThePilot/ (once GitHub Pages is enabled, see below)

## How to play

1. Press **J** at Mosquito Creek to open the job board and load some cargo or a passenger.
2. Hold **R** for full throttle. At about 45 knots, ease back with **S**.
3. Follow the orange arrow (top left) to the destination. **M** shows the big map.
4. Line up with the strip, throttle back (**F**), drop flaps (**X**) and flare just above the ground.
5. Stop, press **J** and get paid. Passengers tip for smooth landings.

| Key | Action |
| --- | --- |
| W / S | Nose down / nose up |
| A / D | Roll left / right (hold to keep turning) |
| Q / E | Rudder, and tailwheel steering on the ground |
| R / F | Throttle up / down |
| Space | Wheel brakes (parking brake is automatic when stopped at idle) |
| X | Flaps 0 → 1 → 2 |
| J | Strip services: jobs, fuel, repairs, camping |
| C | Camera: chase / cockpit / orbit (drag the mouse to look around) |
| H | Flight assist on / off |
| I | Invert pitch keys |
| M | Big map |
| Esc / P | Pause, options, tow back to the last strip |

### Your co-pilot

The plane came with a dog. Nobody can explain this. His name is **Rivet** (rename him in the pause menu).

- Rides in the right seat. Howls at butter landings, flinches at hard ones.
- Hops out when you park and sniffs around while you sort out cargo.
- Open the throttle and he runs back and jumps in. **The plane does not leave without him.**
- Sleeps by the campfire when you camp.
- Weighs 25 kg, contributes nothing. Employee of the Month, every day.

He's a husky from [BadZoo](https://github.com/badsadcode/BadZoo) (`assets/dog.glb`, the recipe
is next to it), rigged and animated, 1240 triangles of good boy.

### Things worth knowing

- **Flight assist** (on by default) auto-trims, levels the wings when you let go,
  limits bank to about 45° and fades out back-pressure near the stall. Turn it off with **H** if you want the raw plane.
- **Weight matters.** Cargo, passengers and fuel all add mass. Overloaded planes need more runway and climb like a sofa.
- **Wind** changes daily. Windsocks point downwind, so land *into* the wind.
- **Sloped strips** (Ridge Camp, Copper Notch): land uphill, take off downhill.
- **Ground effect** gives you a cushion in the last few metres. Use it.
- **The engine wears out.** Below about 45% it coughs; very low and it smokes. Repair at the home hangar,
  or carry repair kits for a field fix while camping.
- **Night** is dark but moonlit. The landing light comes on by itself. Cabins glow.
- Hit water, trees or the ground with something that isn't a wheel and you'll pay for it.

## The valley

| Strip | Length | Notes |
| --- | --- | --- |
| Mosquito Creek | 520 m | Home. Fuel, hangar repairs, repair kits. |
| Elk Lake | 340 m | Lakeside grass strip, fuel. |
| Ridge Camp | 240 m | 5° uphill mountain shelf. No fuel. |
| Hermit's Gravel Bar | 190 m | Short river bar. No fuel. |
| Copper Notch Mine | 290 m | 3° slope, expensive fuel, heavy cargo. |

## Running it locally

There's no build step. It's plain ES modules plus Three.js from a CDN.

```bash
npm install      # only needed for the tests
npm run serve    # then open http://localhost:8080
npm test         # flight-model sanity tests (node, no browser)
```

`tools/` has two debug scripts that print a flight trace (takeoff, turn, approach and flare).
They're handy when tuning the flight model.

## Code map

Studio motto #001: *Code shall remain understandable to whichever AI inherits this mess.*

| File | What it does |
| --- | --- |
| `src/main.js` | Entry point, game states, the main loop, menus |
| `src/flight.js` | Flight model: forces, assists, landing gear contacts, damage |
| `src/terrain.js` | Heightfield (same triangles for physics and rendering) |
| `src/world.js` | Terrain mesh, water, forest, strips, cabins, windsocks |
| `src/planeModel.js` | The plane's looks, built from primitives |
| `src/dog.js` | The co-pilot: seat, roaming, reactions, campfire naps |
| `src/campfire.js` | Campfire and tent for overnight stops |
| `src/career.js` | Money, jobs, passengers, fuel, repairs, camping, saving |
| `src/hud.js` | Instruments, status bars, minimap |
| `src/sky.js` | Day/night, sun/moon, stars, fog |
| `src/cameraRig.js` | Chase / cockpit / orbit cameras |
| `src/input.js` | Keyboard to smooth control axes |
| `src/audio.js` | Procedural engine, wind and stall-horn sounds |
| `src/noise.js` | Deterministic noise and random numbers |

## Deploying

`.github/workflows/pages.yml` runs the tests and publishes to GitHub Pages on every push to `main`.
Pages needs to be switched on once: **Settings → Pages → Source: GitHub Actions**.
