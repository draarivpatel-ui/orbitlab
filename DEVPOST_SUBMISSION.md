# OrbitLab Devpost Submission

**Live demo:** [https://aariv.xyz/orbitlab/](https://aariv.xyz/orbitlab/)

**Video demo:** [Watch the YouTube walkthrough](https://youtu.be/yNMFFqbQHEk)

## Inspiration

Orbital mechanics is often presented as either a simplified animation or a black-box professional tool. We wanted a middle ground: a browser workbench where a judge can choose a mission, inspect the transfer geometry, and check whether the numbers support the picture.

## What it does

OrbitLab is a static, offline astrodynamics console. It includes five one-click mission showcases: a geostationary transfer, a Sun synchronous orbit, a Molniya ellipse, a Mars launch window, and a bi-elliptic maneuver comparison. Each view connects plots, maneuver budgets, tables, solver telemetry, and reference orbit exports.

A three-step quick tour on the first screen walks from the Mars launch window to an independently verified arrival, with each live result shown in a bar that stays pinned while the page scrolls.

The Lambert porkchop grids can be inspected with keyboard control. A selected cell can be verified by propagating the departure with an independent adaptive RK45 integrator and measuring the arrival miss. A transfer and propulsion laboratory compares Hohmann and finite-apsis bi-elliptic transfers, prices plane changes, applies the Tsiolkovsky rocket equation, exports checksummed audits, and runs physics self-tests inside the page.

## How we built it

The project is dependency-free JavaScript, HTML, CSS, and SVG. A shared computation kernel solves Kepler's equation, converts orbital elements and state vectors, brackets universal-variable Lambert solutions, and integrates two-body or Earth J2 motion. Adaptive Dormand-Prince integration uses separate position and velocity error scales. The same files run directly as a static site, with no runtime network requests.

Verification is part of the product rather than an afterthought. The Node test suite checks analytic identities and numerical tolerances, DOM contract tests exercise the shipped page scripts, and a headless Chromium audit checks console errors, overflow, external requests, and mobile interaction targets.

## Challenges

Small numerical mistakes can look convincing in a plot. We had to correct an eccentric-anomaly velocity factor, preserve precision near the parabolic limit, handle retrograde equatorial reconstruction, and keep Lambert short-flight solutions inside the bracket. Earth J2 also required the energy check to use the full potential rather than treating a physical change in Kepler energy as integrator error.

The interface presented a second challenge: dense orbital data had to remain inspectable without hiding uncertainty. Unsolved grid cells are masked rather than optimized, tables mirror the charts, keyboard inspection is available, and exported frames, centers, epochs, and units are labeled explicitly.

## Accomplishments

- All 3,120 cells in the documented four 30 by 26 launch grids converge.
- The documented Mars grid optimum is 6,713.970956 m/s, with a 2.592943 m independently propagated arrival miss.
- The documented LEO to GEO optimum arrival miss is 0.005337 m.
- Default conserved energy drift is documented below 9e-10 relative across the five reference showcases.
- The Sun synchronous inclination calculation reproduces 98.207969664 degrees at 705 km.
- The transfer laboratory exposes the fuel-versus-time tradeoff instead of presenting the lower-cost three-burn case as free.

## What we learned

A correct equation is not enough. Solver guards, independent reconstruction, physical units, coordinate frames, and honest failure states all have to agree before a result is trustworthy. We also learned that verification copy is most useful when it states what was checked and what remains outside the model.

## What's next

Next steps are real ephemerides for departure dates, finite-thrust propagation, richer perturbation models, and validation of the GMAT and OEM exports in external mission tools. The current structural export tests are strong, but external-tool execution remains future work.

## Assistance disclosure

Automated coding assistants helped draft and refine portions of the project's interface code and documentation, including the quick tour and this submission copy. The maintainer reviewed, edited, and tested the final work.
