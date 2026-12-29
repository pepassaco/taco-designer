# Taco designer

Design a kneepad ("taco") for sprint canoe (C1) and mill it on a CNC. Runs in the browser, on phones, tablets and computers.

![The designer comparing a design with an uploaded scan](docs/compare.png)

1. **Shape.** Upload a 3D model of your kneepad (STL, OBJ, 3MF, PLY or GLB). The tool works out which way up it is and its units, and sets ten parameters to match it. Then change what you want; **Reset** goes back to your kneepad. You can also start from the built-in shape.
2. **Engrave.** Add text and images (SVG, DXF, PNG or JPG) to the flat top, each with its own depth. On the kneepad itself, drag to move, use the round handle to turn and the corners to resize (or two fingers on a phone). They snap to the centre lines, the middle of each flat side, other engravings and 45° turns; hold Alt to move freely. There are 20 fonts.
3. **Export.** Download the STL, or save the design to continue later.

![Engravings on the flat top](docs/engrave.png)

Files are read in the visitor's browser and never sent to the server.

## Tips for a good scan

- Crop away the table and anything else around the kneepad.
- Include the flat top of the foam block if you can: depths are measured from it.
- Cracks and dents are mostly ignored by the fit. **Compare** shows them as small, strong patches.
- If the result looks wrong, check **File units** or press **Turn 90°**.

On the scan in `examples/`, the typical (median) difference between the fitted design and the scan is 0.7 mm, and 95% of the seat is within 3.1 mm, crack included. The suction seal has not been simulated: mill a test piece in cheap foam before the final one.

## Develop

Needs Node 22 or newer.

```
npm ci
npm run dev     # builds and serves http://localhost:8080
npm test
```

| Path | Contents |
|---|---|
| `web/src/model.js` | Shape formula, mesh and STL |
| `web/src/fit.js` | Orientation and automatic fit |
| `web/src/engrave.js` | Text and image outlines, pockets |
| `web/src/snap.js` | Guides for placing engravings |
| `web/src/importers.js` | File readers |
| `web/src/main.js` | Interface |
| `kneepad_step.py` | STEP export |
| `deploy/nginx.conf` | Web server inside the container |

### STEP export

Many CAM programs prefer STEP. Press **Save design** in the page, then:

```
pip install -r requirements.txt
python kneepad_step.py kneepad.json
```

The shape formula exists in both `web/src/model.js` and `kneepad_step.py`. Change both together.

## Deploy

The site is static, so the container is only nginx with files: there is no Python or gunicorn to run. It listens on port 8080 as an unprivileged user.

To try it alone: `docker build -t kneepad . && docker run --rm -p 8080:8080 kneepad`

### kpdesigner.quko.es

The container joins `shared_web_network`, and the Quko-Cloud nginx sends `kpdesigner.quko.es` to `kneepad-app:8080` (see `nginx/appseed-app.conf` in that repository). In this order:

1. **DNS.** Add `kpdesigner` with the same A and AAAA records as `cloud.quko.es`.
2. **Container.** On the server:
   ```
   git clone https://github.com/pepassaco/taco-designer.git
   cd taco-designer
   docker compose up -d --build
   ```
   The clone needs git 2.29 or newer, because this repository uses SHA-256 object names.
3. **Front nginx.** Update Quko-Cloud on the server, then test and reload:
   ```
   docker exec nginx nginx -t && docker exec nginx nginx -s reload
   ```
4. **Certificate.** The shared certificate lists its names one by one, so `kpdesigner.quko.es` has to be added. Look up how it is issued now with `certbot certificates` and `/etc/letsencrypt/renewal/<name>.conf`, then ask for it again with the same name, server and method, listing **every** existing domain plus the new one:
   ```
   certbot certonly --cert-name <name> --expand <same --server and method as now> \
     -d cloud.quko.es -d app.quko.es -d dev.quko.es -d device.quko.es -d pose.quko.es \
     -d kpdesigner.quko.es
   ```
   Then run the matching deploy script in Quko-Cloud (`zerossl-deploy.sh` or `le-deploy.sh`), which copies the certificate and reloads nginx. Kosoku devices depend on this certificate, so keep the same issuer.

To update later: `git pull && docker compose up -d --build`.

## License

[MIT](LICENSE). The fonts in `web/fonts` are under the SIL Open Font License, except Permanent Marker (Apache 2.0). The page includes [three.js](https://threejs.org), [opentype.js](https://opentype.js.org), [dxf](https://github.com/skymakerolof/dxf) and [cdt2d](https://github.com/mikolalysenko/cdt2d) (MIT), and [Clipper](https://sourceforge.net/projects/jsclipper/) (Boost).
