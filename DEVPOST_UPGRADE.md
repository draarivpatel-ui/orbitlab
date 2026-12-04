# OrbitLab submission upgrade

## Inspiration

Orbital mechanics becomes tangible when a judge can move a spacecraft, see its velocity change, and ask whether a computed transfer actually arrives. We wanted mission design to fit into a browser tab while keeping the equations and numerical evidence inspectable.

## What it does

OrbitLab offers five immediate missions: a geostationary transfer, Sun synchronous observation, Molniya apogee dwell, a Mars launch window, and a bi-elliptic maneuver tradeoff. It connects trajectory plots, maneuver budgets, staging, conserved energy, tables and reference orbit exports. The transfer grid has an arrow-key inspector and an arrival check that propagates the selected departure independently.

The first screen carries a one-sentence problem statement and a three-step quick tour. The tour loads the Mars launch window, inspects the best Lambert cell and runs the independent arrival check, reporting each live result in a bar that stays pinned while the page scrolls.

A second section, the transfer and propulsion laboratory, compares Hohmann and finite-apsis bi-elliptic transfers head to head across five presets (LEO to GEO, LEO to ISS, LEO to lunar, Earth to Mars, and a deep ratio-15 case). It prices plane changes and Tsiolkovsky propellant fractions, draws the normalized delta-v curves with the 11.94 crossover marker, exports checksummed mission audits, bookmarks comparator state in a strict URL hash, and runs its physics self-tests inside the page.

## How we built it

A shared JavaScript computation kernel solves Kepler's equation, rotates classical elements into state vectors, brackets universal-variable Lambert flight times, and integrates two-body or Earth J2 motion. Adaptive Dormand-Prince RK45 uses separate position and velocity error scales. Responsive SVG charts expose the actual values used in the plots. GitHub Pages serves the same files directly, with no external assets or runtime dependencies.

## Challenges

A solver can report a small residual while still producing a misleading application. We corrected an eccentric-anomaly velocity factor, tiny-anomaly cancellation, retrograde equatorial reconstruction, and a Lambert bracket that could skip short-flight solutions. We also replaced the J2 energy check with the conserved full potential, excluded unsolved grid cells from optimization, corrected physical axis labels, and repaired ephemeris metadata and gravitational-center handling.

## Accomplishments

- Five one-click scenarios backed by live numerical checks.
- Independent arrival verification for the selected Lambert transfer.
- Earth J2 applicability and Sun synchronous inclination shown directly.
- A visible fuel-versus-time tradeoff for the three-burn maneuver.
- Keyboard controls, accessible tables, two themes and animation cleanup.
- Reference exports whose center, epoch and coordinate frame follow the inspected orbit.

## Verification numbers

The command `node --test --test-reporter=spec` passes 401 tests, including 136 transfer-lab engine checks and 80 shipped-script DOM runtime tests. All shipped JavaScript and fixture files pass `node --check`. A dependency-free CDP script drives headless Chromium at 1440x900 and 390x844: zero console errors, zero page exceptions, zero external requests and zero horizontal overflow at both sizes, with the in-page self-test battery passing 12 of 12 in the live browser. The screenshots in `docs/` and the 1200x630 social preview were captured from that interface in a headless Chromium session.

The four 30x26 numerical windows converge in all 3,120 cells. The selected Mars optimum costs 6,713.970956 m/s and misses its independently propagated arrival by 2.592943 m, or 1.13732e-11 relative to the arrival radius. The LEO/GEO optimum misses by 0.005337 m. Default conserved energy drift remains below 9e-10 across all five reference showcases. The Sun synchronous solution is 98.207969664 degrees, with 0.9856 degrees/day secular nodal drift.

At a radius ratio of 15 and intermediate radius ratio of 50, the bi-elliptic maneuver saves 44.549707 m/s, or 1.083402%, while taking 872,050.061 seconds versus 62,832.086 seconds for Hohmann. That cost is presented as a design tradeoff.

## What's next

Add ephemerides for actual departure dates, finite-thrust propagation, richer central-body models and validation in external mission tools. Current launch windows use circular ephemerides; exported reference scripts and OEM files have structural tests but have not been executed in those external tools. Browser layout is supported by responsive styles, DOM contract tests and a headless Chromium overflow audit at desktop and mobile widths; the rendered screenshots in `docs/` come from that same headless run.
