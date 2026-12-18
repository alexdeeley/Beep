# Deeley.org site audit

Generated 2026-12-18 by `audit/run.mjs` and `audit/report.mjs`. **Nothing on the site was changed by this audit.**

## How this was tested

- Every HTML file in the published site (`site/dist`, the exact files deployed) was opened in Chromium twice: an iPhone-sized touch profile (390×844) and a desktop profile (1280×800).
- Each page then got taps at five points, four drag/swipe gestures, a dozen key presses, mouse-wheel, and up to 14 button clicks; the viewport was then rotated.
- A tap on the Web Audio output measured whether **sound was actually produced** (not just whether an `AudioContext` exists). The browser was given a fake camera and microphone.
- Page errors, console errors, failed requests, blank screens and horizontal overflow were recorded.

**What this cannot tell you:** whether it feels right under a real thumb, whether it sounds good, behaviour in iPhone Safari specifically (this is Chromium), long-running memory use, or anything that needs a real camera, a video file or another person. Those pages are classed **E** rather than guessed at. A page is only called working if it visibly or audibly responded.

## Summary

| Class | Pages |
|---|---|
| A. Fully functional | 146 |
| B. Functional with minor issues | 44 |
| C. Partially functional | 7 |
| D. Broken | 0 |
| E. Cannot be verified | 12 |
| **Total** | **209** |

| Recommendation | Pages |
|---|---|
| KEEP | 121 |
| MERGE | 35 |
| IMPROVE | 30 |
| ARCHIVE | 9 |
| REMOVE | 9 |
| REPAIR | 5 |

### Issues across the site

| Flag | Pages | Meaning |
|---|---|---|
| `NO_REDUCED_MOTION` | 56 | Animates but never checks prefers-reduced-motion |
| `AUDIO_SILENT_IN_TEST` | 32 | AudioContext exists but no signal reached the output during the test (may need a specific action) |
| `NEEDS_DEVICE_OR_FILE` | 28 | Uses the camera, microphone or a file picker |
| `EXTERNAL_DEPS` | 18 | Loads files from another website (fonts, CDNs): breaks offline |
| `NO_BACK_LINK` | 15 | No way back to the directory from the page |
| `MOBILE_OVERFLOW` | 8 | Page scrolls sideways on a phone |
| `MISSING_RESOURCE` | 7 | A file the page requests returns 404 |
| `AUDIO_NOT_STARTED` | 6 | Page uses audio but no AudioContext was ever created in the test |
| `ROTATE_OVERFLOW` | 6 | Scrolls sideways after rotating |
| `JS_ERROR` | 5 | Uncaught JavaScript error |
| `CONSOLE_ERROR` | 3 | Errors logged to the console |
| `TIMEOUT` | 2 | Froze the test browser for over 90 s (heavy, or hung) |
| `NO_VIEWPORT_META` | 1 | No viewport meta tag (renders tiny on phones) |
| `BLANK_AFTER_RESIZE` | 1 | Screen goes blank after rotating |

## D. Broken (0)

## C. Partially functional (7)

### `AuroraDancePermission.html` — Aurora Dance
- Runs but throws JavaScript errors.
- Errors: `Cannot read properties of undefined (reading 'vx')`
- Recommendation: **MERGE** · fold into AuroraDanceSpotifyRhythm.html

### `classic/Composer.html` — Music Composer
- Runs but throws JavaScript errors.
- Errors: `Failed to execute 'arc' on 'CanvasRenderingContext2D': The radius provided (-16.6457) is negative.`
- Recommendation: **REPAIR** · Runs but throws JavaScript errors.

### `classic/HarshNoiseNoText.html` — Harsh Noise
- Runs but throws JavaScript errors.
- Errors: `Failed to execute 'setTargetAtTime' on 'AudioParam': 3 arguments required, but only 2 present.`
- Recommendation: **MERGE** · fold into classic/HarshNoiseWallPlayThenSeqThenPads.html

### `GenerativeArtStudioPolished.html` — Art Studio
- Runs but throws JavaScript errors.
- Errors: `Cannot read properties of undefined (reading '0')`
- Recommendation: **REPAIR** · Runs but throws JavaScript errors.

### `LightTapBulbs.html` — Tap Bulbs
- Goes blank when resized or rotated.
- Recommendation: **REPAIR** · Goes blank when resized or rotated.

### `MajormetalSavesTheUniverseDBSplash.html` — Major Metal
- Runs but a file it needs is missing.
- Missing: 404 http://127.0.0.1:41149/DB771B05-0847-44E2-86C3-C0D06B90FBA1.png
- Recommendation: **REPAIR** · Runs but a file it needs is missing.

### `NeonBladeXenowave.html` — Neon Blade
- Runs but throws JavaScript errors.
- Errors: `Cannot read properties of undefined (reading 'facing')`; `Cannot read properties of undefined (reading 'onLadder')`
- Recommendation: **REPAIR** · Runs but throws JavaScript errors.

## B. Functional with minor issues (44)

| Page | Name | Category | Flags | Recommendation |
|---|---|---|---|---|
| `ArkanoidHighContrast.html` | Arkanoid HC | Games | MOBILE_OVERFLOW | **IMPROVE** · MOBILE_OVERFLOW |
| `AudioDestructionLab.html` | Audio Destruction Lab | Utilities | AUDIO_SILENT_IN_TEST NEEDS_DEVICE_OR_FILE | **IMPROVE** · AUDIO_SILENT_IN_TEST |
| `AudioExtractorStudio.html` | Audio Extractor Studio | Utilities | AUDIO_NOT_STARTED NEEDS_DEVICE_OR_FILE | **IMPROVE** · AUDIO_NOT_STARTED |
| `AuroraDanceSpotifyRhythm.html` | Aurora Rhythm | Art | AUDIO_SILENT_IN_TEST NEEDS_DEVICE_OR_FILE | **IMPROVE** · AUDIO_SILENT_IN_TEST |
| `BlackjackLadder.html` | Blackjack Ladder | Games | AUDIO_SILENT_IN_TEST | **IMPROVE** · AUDIO_SILENT_IN_TEST |
| `Classic.html` | Classic Collection — Deeley.org | Not listed in apps.json | ROTATE_OVERFLOW | **IMPROVE** · ROTATE_OVERFLOW |
| `classic/AetherClassicalAmbientComposer.html` | Aether Composer | Music Tools | CONSOLE_ERROR | **IMPROVE** · CONSOLE_ERROR |
| `classic/EmsSynthi100.html` | Synthi 100 | Music Tools | MOBILE_OVERFLOW ROTATE_OVERFLOW | **IMPROVE** · MOBILE_OVERFLOW, ROTATE_OVERFLOW |
| `classic/GlitchAcidWorkstation.html` | Acid Glitch | Music Tools | MOBILE_OVERFLOW ROTATE_OVERFLOW | **IMPROVE** · MOBILE_OVERFLOW, ROTATE_OVERFLOW |
| `classic/HzLab.html` | Hz Lab | Music Tools | AUDIO_SILENT_IN_TEST | **MERGE** · fold into classic/HzLab03RealPlanetOrbits.html |
| `classic/Mini909BassSequencer.html` | 909 Bass | Music Tools | MOBILE_OVERFLOW ROTATE_OVERFLOW | **MERGE** · fold into classic/Mini909BassNotext.html |
| `classic/Oscillate.html` | Pure Oscillator | Music Tools | AUDIO_SILENT_IN_TEST NEEDS_DEVICE_OR_FILE | **IMPROVE** · AUDIO_SILENT_IN_TEST |
| `classic/OscillatePersistent.html` | Persistent Oscillator | Music Tools | AUDIO_SILENT_IN_TEST NEEDS_DEVICE_OR_FILE | **MERGE** · fold into classic/Oscillate.html |
| `classic/PandaDrum.html` | Panda Drum | Music Tools | AUDIO_SILENT_IN_TEST | **IMPROVE** · AUDIO_SILENT_IN_TEST |
| `classic/SpinTextlessFixed.html` | Audio Spin | Music Tools | AUDIO_SILENT_IN_TEST NEEDS_DEVICE_OR_FILE | **IMPROVE** · AUDIO_SILENT_IN_TEST |
| `classic/YakBox3000.html` | Voice Mutator | Music Tools | AUDIO_SILENT_IN_TEST NEEDS_DEVICE_OR_FILE | **IMPROVE** · AUDIO_SILENT_IN_TEST |
| `DrumMachine.html` | DRUM MACHINE | Not listed in apps.json | NO_VIEWPORT_META | **ARCHIVE** · Published but not listed in apps.json, so nobody can find it from the directory. |
| `InfiniteTicTacToe.html` | Tic Tac | Games | AUDIO_SILENT_IN_TEST | **IMPROVE** · AUDIO_SILENT_IN_TEST |
| `MaisieEatsEverything.html` | Maisie Eats Everything | Maisie's Arcade | AUDIO_SILENT_IN_TEST | **MERGE** · fold into MaisieEatsEverything3.html |
| `MaisieEatsEverything2.html` | Maisie Eats Everything 2 | Maisie's Arcade | AUDIO_SILENT_IN_TEST | **MERGE** · fold into MaisieEatsEverything3.html |
| `MaisieEatsEverything3.html` | Maisie Eats Everything 3 | Maisie's Arcade | AUDIO_SILENT_IN_TEST | **IMPROVE** · AUDIO_SILENT_IN_TEST |
| `MaisieEmojiGuess.html` | Maisie's Magical Emoji Guess! | Maisie's Arcade | AUDIO_NOT_STARTED | **IMPROVE** · AUDIO_NOT_STARTED |
| `MaisieMagicDraw.html` | Magic Draw | Maisie's Arcade | AUDIO_SILENT_IN_TEST | **IMPROVE** · AUDIO_SILENT_IN_TEST |
| `MaisiesKittyCatAdventure.html` | Maisie's Kitty Cat Adventure | Maisie's Arcade | AUDIO_SILENT_IN_TEST | **IMPROVE** · AUDIO_SILENT_IN_TEST |
| `MaisiesUnicornMazeFixed.html` | 🦄 Maisie's Unicorn Maze! | Maisie's Arcade | AUDIO_SILENT_IN_TEST | **IMPROVE** · AUDIO_SILENT_IN_TEST |
| `MaizeysMagicSpellAcademy.html` | Maisie's Spell Academy | Maisie's Arcade | AUDIO_SILENT_IN_TEST | **IMPROVE** · AUDIO_SILENT_IN_TEST |
| `Moviemoji.html` | Movie Emoji | Games | AUDIO_SILENT_IN_TEST | **IMPROVE** · AUDIO_SILENT_IN_TEST |
| `OneHandMotoIos.html` | Moto Fix | Games | AUDIO_NOT_STARTED | **MERGE** · fold into OneHandMotoAutojump.html |
| `OscillateScrollBars.html` | Neon Waveform | Art | AUDIO_SILENT_IN_TEST NEEDS_DEVICE_OR_FILE | **MERGE** · fold into classic/Oscillate.html |
| `PurrGrid.html` | PurrGrid | Games | AUDIO_NOT_STARTED | **IMPROVE** · AUDIO_NOT_STARTED |
| `Sequence11.html` | Ricochet Sequence | Games | AUDIO_SILENT_IN_TEST | **MERGE** · fold into Sequence13.html |
| `ShapeShooter.html` | Shape Shooter | Games | AUDIO_SILENT_IN_TEST | **MERGE** · fold into ChunkyShapeShooter.html |
| `SpaceShooterV4.html` | Space Blast | Games | AUDIO_NOT_STARTED | **IMPROVE** · AUDIO_NOT_STARTED |
| `Spiral.html` | Endless Spiral | Art | AUDIO_SILENT_IN_TEST | **MERGE** · fold into HypnoticSpiralsRobust.html |
| `SpiralFanSpinner.html` | Fan Spinner | Art | AUDIO_SILENT_IN_TEST | **MERGE** · fold into HypnoticSpiralsRobust.html |
| `SwipeDriftText.html` | Drift Text | Art | MOBILE_OVERFLOW ROTATE_OVERFLOW | **IMPROVE** · MOBILE_OVERFLOW, ROTATE_OVERFLOW |
| `TimeMicroscope.html` | Time Microscope | Music Tools | AUDIO_SILENT_IN_TEST NEEDS_DEVICE_OR_FILE | **IMPROVE** · AUDIO_SILENT_IN_TEST |
| `UltraDynamicStrike.html` | Dynamic Strike | Games | MOBILE_OVERFLOW ROTATE_OVERFLOW | **MERGE** · fold into UltraContrastStrike.html |
| `UnicornAirHockey.html` | Unicorn Hockey | Maisie's Arcade | AUDIO_SILENT_IN_TEST | **MERGE** · fold into UnicornAirHockeyV2.html |
| `UnicornAirHockeyV2.html` | Hockey Rematch | Maisie's Arcade | AUDIO_SILENT_IN_TEST | **IMPROVE** · AUDIO_SILENT_IN_TEST |
| `VertiFallDrawWalls.html` | Draw Walls | Games | AUDIO_SILENT_IN_TEST | **IMPROVE** · AUDIO_SILENT_IN_TEST |
| `VocalSynth.html` | Vocal Synth | Maisie's Arcade | AUDIO_SILENT_IN_TEST NEEDS_DEVICE_OR_FILE | **IMPROVE** · AUDIO_SILENT_IN_TEST |
| `VoxLab.html` | VoxLab | Music Tools | AUDIO_SILENT_IN_TEST NEEDS_DEVICE_OR_FILE | **IMPROVE** · AUDIO_SILENT_IN_TEST |
| `WordChain.html` | Word Chain | Games | AUDIO_SILENT_IN_TEST | **IMPROVE** · AUDIO_SILENT_IN_TEST |

## E. Cannot be verified (12)

| Page | Name | Category | Flags | Recommendation |
|---|---|---|---|---|
| `ArtsyV3.html` | Seeded Painter | Art |  | **KEEP** · Could not be verified automatically: needs a manual check. |
| `blackjack/public/index.html` | Blackjack | Worker front-end (not linked) | MISSING_RESOURCE | **REMOVE (from the published site only)** · Worker front-end copied into the static site. Not linked, not functional here; the live app is on its own domain. Keep in the repo. |
| `braille-blitz/public/index.html` | Braille Blitz | Worker front-end (not linked) |  | **REMOVE (from the published site only)** · Worker front-end copied into the static site. Not linked, not functional here; the live app is on its own domain. Keep in the repo. |
| `drop-wall/public/index.html` | THE DROP WALL | Worker front-end (not linked) | AUDIO_SILENT_IN_TEST | **REMOVE (from the published site only)** · Worker front-end copied into the static site. Not linked, not functional here; the live app is on its own domain. Keep in the repo. |
| `newsy/public/index.html` | NEWSY | Worker front-end (not linked) | MISSING_RESOURCE | **REMOVE (from the published site only)** · Worker front-end copied into the static site. Not linked, not functional here; the live app is on its own domain. Keep in the repo. |
| `play/public/index.html` | Play | Worker front-end (not linked) | MISSING_RESOURCE | **REMOVE (from the published site only)** · Worker front-end copied into the static site. Not linked, not functional here; the live app is on its own domain. Keep in the repo. |
| `ranker/client/index.html` | Ranker | Worker front-end (not linked) | MISSING_RESOURCE | **REMOVE (from the published site only)** · Worker front-end copied into the static site. Not linked, not functional here; the live app is on its own domain. Keep in the repo. |
| `roll/public/index.html` | Roll | Worker front-end (not linked) | MISSING_RESOURCE | **REMOVE (from the published site only)** · Worker front-end copied into the static site. Not linked, not functional here; the live app is on its own domain. Keep in the repo. |
| `the-wall/src/client/index.html` | &#9675; | Worker front-end (not linked) | CONSOLE_ERROR | **REMOVE (from the published site only)** · Worker front-end copied into the static site. Not linked, not functional here; the live app is on its own domain. Keep in the repo. |
| `TheFieldThatRemembersElegant.html` | Field Memory | Art | TIMEOUT | **MERGE** · fold into TheFieldThatRemembersYou.html |
| `todo/client/index.html` | To-do | Worker front-end (not linked) | MISSING_RESOURCE | **REMOVE (from the published site only)** · Worker front-end copied into the static site. Not linked, not functional here; the live app is on its own domain. Keep in the repo. |
| `VortexPatternLab.html` | Vortex Lab | Art | AUDIO_NOT_STARTED TIMEOUT NEEDS_DEVICE_OR_FILE | **KEEP** · Could not be verified automatically: needs a manual check. Primary of the "Vortex" family. |

## A. Fully functional (146)

These loaded, responded to input and showed no errors. Full list in `inventory.csv`.

## Directory and structure findings

**The same page listed twice**

- `VocalSynth.html` is listed as "Vocal Synth" in Music Tools and "Vocal Synth" in Maisie's Arcade.

**Published but not listed in the directory**

- `DrumLooper.html` (class A)
- `DrumMachine.html` (class B)
- `Instrument.html` (class A)
- `InstrumentsAcid303.html` (class A)
- `InstrumentsDrumMachine.html` (class A)
- `InstrumentsWorkspace.html` (class A)
- `SpinnerDrop.html` (class A)
- `TiltPipeQuest.html` (class A)
- `symphonic-noise/index.html` (class A)

**Worker app source is published as static files**

The static site build copies 9 Worker front-ends (blackjack, braille-blitz, drop-wall, newsy, play, ranker, roll, the-wall, todo) and their `src/` JavaScript and CSS to deeley.org. They are not linked and cannot work there (their server lives on its own domain), but they are publicly downloadable. Recommendation: exclude them from the site build (they stay in the repo).

**Very large pages (over 500 KB)**

- `UnicornRainbowBlast.html` 5.8 MB
- `SpiderKingdomJungleTriangle.html` 2.3 MB
- `ClimbToxic.html` 2.0 MB
- `Climb.html` 2.0 MB
- `PrismBreaker.html` 0.5 MB

Large files are mostly embedded images or audio. They load slowly on mobile data; moving the assets out of the HTML would help.

**Pages that depend on other websites**

- https://fonts.googleapis.com: 14 pages
- https://fonts.gstatic.com: 9 pages
- https://hits.sh: 2 pages
- https://alexdeeley.substack.com: 1 page
- https://www.instagram.com: 1 page
- https://cdnjs.cloudflare.com: 1 page
- https://cdn.tailwindcss.com: 1 page
- https://github.com: 1 page
- https://cdn.jsdelivr.net: 1 page
- https://www.openstreetmap.org: 1 page
- https://openmaptiles.org: 1 page
- https://openfreemap.org: 1 page
- https://registry.opendata.aws: 1 page
- https://nominatim.org: 1 page
- https://maplibre.org: 1 page

If any of these hosts is down, those pages degrade or break. Self-hosting the font and library files removes the dependency and keeps pages working offline.

**Consistency**

- 4 of the 188 listed pages have no button back to the directory.
- 56 animated pages never check the reduced-motion setting.
- Pages with no viewport meta tag: `DrumMachine.html`.

- Pages whose source mentions flashing or strobing: `About.html`, `AuroraDanceSpotifyRhythm.html`, `BombCascade.html`, `Hiveword.html`, `Sequence11.html`, `ShapeCascade.html`, `ShapesMatch3.html`, `VortexPatternLab.html`, `WordChain.html`, `WordTower.html`, `drop-wall/public/index.html`, `index.html`. The home page has a site-wide warning; individual pages do not.

## Families of near-duplicates (MERGE candidates)

Nothing has been merged. For each family the suggestion is which page to keep as the main one; the others can fold into it as modes or be archived (kept recoverable, URL redirected).

- **Snake** — keep `SnakeManyPickupsSkullV6.html`; fold in: `SnakeCircleEnemy.html`, `SnakeWormio.html`, `SnakeOneHandV3.html`. Four snake games from the same family; fold the others in as modes (one-hand, circle enemy, worm).
- **Space shooters** — keep `SpaceShooterV4.html`; fold in: `SpaceShooter.html`. V4 supersedes the original. Repair its audio first.
- **Shape shooters** — keep `ChunkyShapeShooter.html`; fold in: `ShapeShooter.html`. 
- **HyperBowling** — keep `HyperBowlingChain.html`; fold in: `HyperBowling.html`. Chain is the extended version.
- **Ultra strike** — keep `UltraContrastStrike.html`; fold in: `UltraDynamicStrike.html`. Same game; contrast variant suits the accessibility goal.
- **Maisie Eats Everything** — keep `MaisieEatsEverything3.html`; fold in: `MaisieEatsEverything.html`, `MaisieEatsEverything2.html`. Three generations of one game.
- **Unicorn Air Hockey** — keep `UnicornAirHockeyV2.html`; fold in: `UnicornAirHockey.html`. AirHockey2pColorfulGoals is a related two-player build; consider folding it in as a mode.
- **OpArt** — keep `OpArtStudio3.html`; fold in: `OpArtMaker2.html`, `OpArt.html`, `classic/OpArtToy.html`. Studio3 is the latest of the line.
- **Pattern DNA** — keep `PatternDnaInfinite.html`; fold in: `PatternDnaGrowingConveyor.html`. 
- **Infinite Quadrants** — keep `InfiniteQuadrantsStableGrayscalePatternsHidpi.html`; fold in: `InfiniteQuadrantsPureBwLogic.html`. 
- **Aurora Dance** — keep `AuroraDanceSpotifyRhythm.html`; fold in: `AuroraDancePermission.html`. The Permission version throws errors continuously.
- **The Field That Remembers** — keep `TheFieldThatRemembersYou.html`; fold in: `TheFieldThatRemembersElegant.html`. Elegant froze the test browser.
- **Sequence** — keep `Sequence13.html`; fold in: `Sequence11.html`. 
- **One Hand Moto** — keep `OneHandMotoAutojump.html`; fold in: `OneHandMotoIos.html`. Autojump is the verified one. It is listed under Art but is a game.
- **Peggle** — keep `PeggleMinimalForge.html`; fold in: `PeggleNoirMinimal.html`. Noir could survive as a theme option.
- **Spirals** — keep `HypnoticSpiralsRobust.html`; fold in: `Spiral.html`, `SpiralFanSpinner.html`, `SpiralSeedArt.html`. 
- **Smooth wave** — keep `SmoothWaveField.html`; fold in: `SmoothV2.html`. 
- **Checkerboards** — keep `CheckerboardChain.html`; fold in: `CheckerMorphs.html`. 
- **Vortex** — keep `VortexPatternLab.html`; fold in: `VortexField.html`. 
- **Oscillate** — keep `classic/Oscillate.html`; fold in: `OscillateScrollBars.html`, `classic/OscillatePersistent.html`. One page is listed under Art, two under Music Tools.
- **Harsh noise** — keep `classic/HarshNoiseWallPlayThenSeqThenPads.html`; fold in: `classic/HNW9.html`, `classic/HarshNoiseNoText.html`, `classic/HarshNoiseWall9SquaresSequencerFix.html`. NoiseWall and MerzbowMachine are different enough to stay.
- **8-step drum machine** — keep `classic/DrumMachine8stepBlastSpeedPitch.html`; fold in: `classic/DrumMachine8stepBlastSpeed.html`. The Pitch version is a superset.
- **Cr70** — keep `classic/Cr70PolyFunk2.html`; fold in: `classic/Cr70PolyFunk.html`. 
- **Mini909** — keep `classic/Mini909BassNotext.html`; fold in: `classic/Mini909BassSequencer.html`. The Sequencer version scrolls sideways on a phone.
- **HzLab** — keep `classic/HzLab03RealPlanetOrbits.html`; fold in: `classic/HzLab.html`. 

## The four pages named in the outside review

- `SmoothWaveField.html` — class **A**: Loads, responds to input, no errors.
- `HighContrastKaleidoscope.html` — class **A**: Loads, responds to input, no errors.
- `OrbitalDots.html` — class **A**: Loads, responds to input, no errors.
- `SwipeStretchLines.html` — class **A**: Loads, responds to input, no errors.

## Suggested next steps (nothing below has been done)

1. **Stop publishing Worker app source** (9 folders) by excluding them from the site build. Safe: they stay in the repo and the real apps are on their own domains.
2. **Repair** the pages listed under class C (a handful of one-line fixes: a missing argument, a negative canvas radius, a missing image, an unguarded `undefined`).
3. **Directory data**: remove the double listing of Vocal Synth; move games filed under Art (One Hand Moto, Peggle Noir) to Games; decide on the unlisted pages.
4. **Check on a real iPhone** the class E pages and the AUDIO_SILENT ones: the test cannot press the one button that starts their sound.
5. **Merge families** (section above) only after you have picked the keepers. Old URLs would redirect, and the old pages would be archived, not deleted.
6. Then the homepage redesign, project statuses (Finished / Experiment / Needs repair) and a recently-created section. The statuses can come straight from this audit's classes.
7. Turn `audit/run.mjs` into a CI smoke test so the classes stay current.
