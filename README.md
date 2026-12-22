# Taco designer

Parametric kneepad ("taco") for sprint canoe (C1), ready for CNC milling in foam.

The default shape is a clean copy of a real, 3D-scanned kneepad, with the crack in the old pad removed. Ten numbers describe the seat, so it is easy to adjust and mill a new one.

![The designer, with the pad cut in half to show the two levels](docs/cut.png)

## Use it

Download the repository and open `kneepad.html` in a browser. There is nothing to install and it works offline.

- Move the sliders or type values in mm. **Reset to my current kneepad** goes back to the copy of the scanned pad.
- **Compare with scan** colours the seat by its distance to the original scan.
- **Cut in half** shows the profile through the knee.
- **Download STL for CNC** exports the design on screen.
- **Save parameters** and **Load parameters** keep designs as small `.json` files.

## Export STEP

Many CAM programs work better with STEP than with STL. `kneepad_current.step` is the default pad. For your own design, save the parameters from the page and run:

```
pip install -r requirements.txt
python kneepad_step.py kneepad.json
```

This writes `kneepad.step` next to the `.json` file. Without an argument, the script regenerates `kneepad_current.step`.

## The shape

The seat has two levels. The knee passes a wide outer cup and settles into a deeper inner cup. The lip between them is meant to seal around the knee and give the suction effect. A channel for the shin runs out of the back.

| Parameter | Default (mm) | Meaning |
|---|---|---|
| `cupWidth` | 88 | Inner cup, side to side |
| `cupDepth` | 64 | Top of the block to the lowest point |
| `outerWidth` | 106 | Outer cup width at the top |
| `outerDepth` | 33 | Depth of the outer cup and shin channel |
| `kneePos` | 102 | Shin edge of the block to the cup centre |
| `frontReach` | 74.5 | Cup centre to the front rim |
| `shinWidth` | 86 | Channel width at the shin edge |
| `shinLip` | 22.5 | Softness of the lip on the shin side |
| `kneeOffset` | -3.5 | Cup position left (-) or right (+) |
| `shinOffset` | 3 | Channel position left (-) or right (+) |
| `blockWidth`, `blockLength`, `blockHeight` | 205, 225, 100 | Foam block |

Walls are never steeper than 75°, so there are no undercuts and a 3-axis machine can mill the seat from above.

## Accuracy

![Difference between the default design and the scan](docs/compare.png)

Leaving out the cracked area, the typical (median) difference between the default design and the scan is 0.7 mm, and 95% of the seat is within 2.2 mm. The largest mismatch is on the left, where the shin meets the knee: the design is up to 6.7 mm wider there.

The scan itself is not very precise, and the suction seal has not been simulated or tested. Check a dimension against a real pad and mill a test piece in cheap foam before cutting the final one. If you glue in a liner, make the cup larger to allow for its thickness.

## Files

| File | Contents |
|---|---|
| `kneepad.html` | The designer, with three.js and the scan data built in |
| `kneepad_step.py` | STEP export |
| `kneepad_current.step` | Default pad as a CAD solid |
| `3D_scan.3mf` | Original scan |

The shape formula exists in both `kneepad.html` (`surface`) and `kneepad_step.py` (`surface`). Change both together.

## License

[MIT](LICENSE). `kneepad.html` includes [three.js](https://threejs.org), also under the MIT license, © Three.js Authors.
