# urdf-editor
Dot Robots URDF editor: write and check a robot's URDF in the browser, with the robot in 3D
next to the code and its joints on sliders. Watching robots move from MQTT, with sensor
displays, is the [viewer](https://github.com/dot-robots/viewer), a separate tool.

![dot robots](public/logo.png)

## Features

**The editor**
- **Live editing:** the robot updates as you type, and errors and warnings are underlined.
  **Save** (or `Ctrl+S`) writes the file back to disk. If the file changes on disk, the editor
  reloads it, or asks first when you have unsaved edits.
- **Editor ↔ model:** put the cursor on a line and the 3D view outlines what you are
  editing: a `<visual>`, `<collision>` (shown even when collisions are hidden), `<inertial>`
  (centre-of-mass marker), `<link>`, `<joint>` (axis + limits drawn on top, and the part it
  moves), or a top-level `<material>` (every visual using it). Click anything in 3D to
  jump to its definition.
- **Several URDFs open:** pick one in the drop-down above the code; `×` closes it (the file
  stays on disk). The list is saved, so they open every time anyone opens the editor.
- **Full-colour 3D view** of any URDF: box / cylinder / sphere / capsule primitives and
  STL, Collada (`.dae`), OBJ and glTF meshes, with URDF materials, textures and Collada colours.

**Joints**
- **Manual control:** a slider and number box for every joint (mimic joints follow), or
  **drag the robot with the mouse**. Grabbing a link moves the nearest movable joint above it.
  Scrolling over a joint marker (or its frame axes) steps that joint instead of zooming.
- **Position & limit markers:** arcs for revolute joints, rings for continuous, tracks for
  prismatic. The hovered/dragged joint is drawn on top of the meshes.
- **Respect joint limits** checkbox. Out-of-range values turn red.

**View**: mesh opacity; show/hide links, joints, frames, limits, collision shapes, names and
the grid; marker size; **dark mode** (moon button or `D`, following the system setting
until you choose).

## Running it on the robot (Raspberry Pi)

The editor server is a single Python 3 file that only uses the standard library. It serves
the editor, keeps its list of open URDFs, and reads and saves URDFs and meshes by path.

```sh
# once, on any machine with Node 20+ (or on the Pi itself)
npm install
npm run build                            # -> dist/

# on the robot
python3 server/urdf_editor_server.py     # http://<robot>.local:8081
```

Options: `--port 8081`, `--config ~/.config/dot_urdf_editor/config.json` (the open URDFs),
`--web-root dist`, `--host 127.0.0.1` (this machine only), `--read-only` (no saving).

On a robot set up with [dot-robots/setup](https://github.com/dot-robots/setup), it's the **URDF
Editor** button on the robot's home page, `http://<robot>/urdf-editor/`: nginx passes that to the
server on 127.0.0.1:8083 (what [`server/dot-urdf-editor.service`](server/dot-urdf-editor.service)
runs), behind the robot's sign-in. The viewer at `/viewer/` is the page next to it: its **Edit
URDF** opens `../urdf-editor/?path=<the robot's URDF>`, plus `&joint=…` or `&link=…` for the part
that was double-clicked.

To start it at boot, use [`server/dot-urdf-editor.service`](server/dot-urdf-editor.service)
(instructions inside). To find meshes referenced with `package://`, the server looks in the
URDF's own package, its sibling packages, `ROS_PACKAGE_PATH` / `AMENT_PREFIX_PATH`, and any
folders listed in `"packagePaths"` in the config file. `.xacro` files are expanded when `xacro`
is installed (source your ROS setup before starting the server); they open read-only.

> There is no login. Only run the server on a network you trust. It only reads files that
> are URDFs (they must contain `<robot>`) and mesh/texture files in the packages they use,
> and it only writes URDFs that are open in the editor.

### Without the server

`npm run dev` (or any static copy of `dist/`) still works on its own. The list is kept in
the browser, and robots are opened from files instead of paths: **Download** saves your edits.
For development against the server, run the server on port 8081 and `npm run dev`
(port 5174); `/api` is proxied to it.

Other ways to open a URDF: **Open URDF → URDF + mesh files…** / **Robot package folder…**
(or drop files on the page), the examples in the same menu, `?urdf=https://…/robot.urdf`
and `?sample=dot_rover`.

## Controls

| Action | Mouse / key |
| --- | --- |
| Orbit | left-drag on the background (or anywhere in *Inspect only* mode, or Alt-drag) |
| Pan | right-drag |
| Zoom | scroll |
| Move a joint (*Manual control*) | left-drag a link or a joint marker |
| Step a joint (*Manual control*) | scroll over its joint marker or frame axes (2° a notch, Shift: 0.2°) |
| Jump to code | click a link, joint or frame |
| Clear the editor outline | click empty space |
| Fit the robot in view | **Fit** button or `F` |
| Dark / light mode | moon button or `D` |
| Save URDF to disk | **Save** or `Ctrl+S` |

## Layout

```
server/
  urdf_editor_server.py  serves dist/, the list of open URDFs, URDF/mesh access and saving
  dot-urdf-editor.service  systemd unit
src/
  main.js               starts the app: the shared objects, tabs, boot
  app/                  the app's shell
    backend.js            talks to the server (or keeps the list in the browser without it)
    settings.js           this browser's settings
    add-robots.js         opening URDFs: by path, files, folders, drag and drop, samples, ?path=, ?urdf=
    menus.js, theme.js, view-settings.js, toast.js, tooltip.js, files.js, dom.js
  model/
    index.js              the editor, its status and footer, the joints tab, saving
    editor.js             CodeMirror setup: URDF completion, linting, cursor → part
    joints.js             joint sliders
  styles/               theme.css (colours, light and dark), base.css, model.css
  scene/robots.js       the open URDFs: loading, saving, file watching
  urdf/parser.js        URDF → model + editor diagnostics (lenient: keeps rendering while you type)
  viewer/               the 3D scene: renderer, camera, picking, robots, markers, meshes
  samples/              bundled sample robots
```

The 3D scene, URDF parser and server started as copies of the viewer's; a fix in one may be
wanted in the other.

Theme: Dot Robots palette (`#FFFFFF`, `#E6E6E6`, `#C73737`, `#000000`) and the Manjari font,
from `docs/assets/branding`.
