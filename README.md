# urdf-editor
Dot Robots URDF editor: write and check a robot's URDF in the browser, with the robot in 3D
next to the code and its joints on sliders. Watching robots move from MQTT, with sensor
displays, is the [viewer](https://github.com/dot-robots/viewer), a separate tool.

## Features

**The editor**
- **Live editing:** the robot updates as you type, and errors and warnings are underlined.
  **Save** (or `Ctrl+S`) writes the file back to disk. **Save as…**
  (`Ctrl+Shift+S`) saves under another name and leaves the original, or the example, as it was;
  it never replaces a file. If the file changes on disk, the editor
  reloads it, or asks first when you have unsaved edits.
- **Editor ↔ model:** put the cursor on a line and the 3D view outlines what you are
  editing: a `<visual>`, `<collision>` (shown even when collisions are hidden), `<inertial>`
  (centre-of-mass marker), `<link>`, `<joint>` (axis + limits drawn on top, and the part it
  moves), or a top-level `<material>` (every visual using it). Click anything in 3D to
  jump to its definition.
- **Several URDFs open:** pick one in the drop-down above the code; `×` closes it (the file
  stays on disk). The list is saved, so they open every time anyone opens the editor.
- **Full-colour 3D view** of any URDF: box / cylinder / sphere / capsule primitives and
  STL, Collada (`.dae`), OBJ, glTF, PLY and 3MF meshes, with URDF materials, textures and the meshes' own colours.

**Joints**
- **Manual control:** a slider and number box for every joint (mimic joints follow), or
  **drag the robot with the mouse**. Grabbing a link moves the nearest movable joint above it.
  Scrolling over a joint marker (or its frame axes) steps that joint instead of zooming.
- **Position & limit markers:** arcs for revolute joints, rings for continuous, tracks for
  prismatic. The hovered/dragged joint is drawn on top of the meshes.
- **Respect joint limits** checkbox. Out-of-range values turn red.
- **Safety controller:** soft limits are amber on the 3D marker and the slider, with the gains below it.
  **View → Safety limits** hides all of it. With **Resist past safety limits**, a slider sticks at the
  soft limit, and goes past it when you pull further.

**View**: mesh opacity; show/hide links, joints, frames, limits, collision shapes, names and
the grid; marker size; dark mode (moon button or `D`).
- **Connections:** a line from each frame to the frames attached to it, with an arrowhead pointing
  at the child.
- **Part colours:** every part gets a temporary colour of its own, and so does its `<link>` in the
  code, so you can scroll to a part by its colour. The URDF isn't changed.

- **Check collisions:** says which parts overlap, makes them see-through and shows the volume they
  share in red, live as joints move. It checks the visual or the collision shapes. Parts joined
  together usually overlap at the joint, so they're left out unless you ask for them. For the joint
  you moved, it offers the limit at which the two parts start to touch, with the other joints as they
  are, and writes it in the code when you click it.

**Edit** tab: a form for one part: its joint (type, parent, origin, axis, limits, effort, speed,
dynamics, safety controller, mimic) and its link (mass, inertia, shapes). It follows what you click in
3D, in the TF tree or in the code, and writes each change in the URDF.

**Materials** tab: every material, its colour, opacity, texture and the parts that use it, and the ones
that are used but not defined. A part's material is chosen in the **Edit** tab.

Over the 3D view:

- **Measure** (`M`): click two faces, edges, corners, round holes, shafts or frames for the distance,
  its X, Y and Z parts in the world's axes, and the angle. The second one can be a world axis or plane.
  It follows the joints as they move.
- **Align:** click two faces, edges, holes or points (or one, and a world axis or plane) and choose how
  they line up: parallel, perpendicular, or flush / in line / on it. The joints move to get there, as
  little as they can and within their limits, and keep what was lined up before. **Set as home** then
  makes it the new 0. Only joints move: parts that are fixed to each other stay as they are.
- **Section:** cuts through the robot across X, Y or Z. Click a face to put the plane on it,
  at any angle, and drag the plane: it snaps to the parts' frames. What's cut is filled in.
- **View:** what's drawn. **Masses** colours parts by weight, and points out the ones without a mass or
  with one that doesn't fit their size (under 50 or over 12,000 kg/m³). Type a new mass in the list to change it. **Inertia**
  draws a box for each part that is as heavy and as hard to turn: it should be about as big as the part.
  It points out inertias that are missing, impossible or far off. **Check collisions** also marks in red on
  the joints' sliders where parts would collide, with the other joints as they are; point at it to see which.
  **Perspective** can be switched off. **World frame** shows the origin;
  **View axes** shows the world's directions in a corner, and can be dragged anywhere.

**Sliders:** move the pointer onto one and scroll to move it (Shift: fine). One that only passes under the
pointer while you scroll the page stays as it is. A continuous joint rolls over: hold it past the end and it
keeps turning.

**Big robots:** when drawing is slow, detailed meshes are drawn simpler while something moves.

**Mouse** (bottom left): the mouse controls of FreeCAD, Onshape, Fusion 360 or SolidWorks instead.

**Set as home** (Joints tab, or for one joint in the Edit tab): where the joints are now becomes 0. The
origins, limits, soft limits and mimic offsets change so that nothing else does.

**TF tree** tab: every link under the one it's attached to, with the joint between them. Point at one
to light it up in 3D, click it to jump to its definition. Drag one onto another to attach it there,
or to the left to move it out a level at a time, with everything that hangs from it: that changes the joint's `<parent>`, and its `<origin>` so the
part stays where it is when all joints are at 0. **Undo** and **Redo** (`Ctrl+Z`, `Ctrl+Shift+Z`) go
through every change to the URDF, typed or dragged, also after the page is reloaded.
Moved joints are undone the same way, but not after a reload.
**Reset** goes back to the URDF as it was opened (or the saved file), and can be undone too.

## Running it on the robot (Raspberry Pi)

The editor server is a single Python 3 file that only uses the standard library. It serves
the editor, keeps its list of open URDFs, and reads and saves URDFs and meshes by path.

```sh
git clone https://github.com/dot-robots/urdf-editor.git && urdf-editor/install.sh
```

This installs what's missing, builds the editor and starts it at every boot, on Debian, Ubuntu and
Raspberry Pi OS. It ends with the address to open: `http://<robot>.local:8083`. Run it as yourself, not
with sudo: the editor can then open and save your files. `--local` keeps it to browsers on that device,
and `--no-service` leaves out starting at boot. To update: `git pull && ./install.sh`.

```sh
systemctl status dot-urdf-editor         # is it running?
sudo systemctl disable --now dot-urdf-editor   # stop it, also at boot
python3 server/urdf_editor_server.py     # by hand, once it's built: http://<robot>.local:8081
```

Options: `--port 8081`, `--config ~/.config/dot_urdf_editor/config.json` (the open robots),
`--web-root dist`, `--host 127.0.0.1` (this machine only), `--read-only` (no saving).

Everything stays as you left it, after a reload, a restart or in another browser: the open robots, edits
that aren't saved to their file yet, and the joints. That's in the config file on the server. Files and
meshes opened from a computer stay in the browser they were opened in. When a robot was changed in two
browsers at once, the editor asks which one to keep.

On a robot set up with [dot-robots/setup](https://github.com/dot-robots/setup), it's the **URDF
Editor** button on the robot's home page, `http://<robot>/urdf-editor/`: nginx passes that to the
server on 127.0.0.1:8083 (what [`server/dot-urdf-editor.service`](server/dot-urdf-editor.service)
runs), behind the robot's sign-in. The viewer at `/viewer/` is the page next to it: its **Edit
URDF** opens `../urdf-editor/?path=<the robot's URDF>`, plus `&joint=…` or `&link=…` for the part
that was double-clicked.

To find meshes referenced with `package://`, the server looks in the
URDF's own package, its sibling packages, `ROS_PACKAGE_PATH` / `AMENT_PREFIX_PATH`, and any
folders listed in `"packagePaths"` in the config file. `.xacro` files are expanded when `xacro`
is installed (source your ROS setup before starting the server); they open read-only.

> There is no login. Only run the server on a network you trust. It only reads files that
> are URDFs (they must contain `<robot>`) and mesh/texture files in the packages they use,
> and it only writes URDFs that are open in the editor.

### Without the server

`npm run dev` (or any static copy of `dist/`) still works on its own. The robots are kept in
the browser, and robots are opened from files instead of paths. **Download** gives back what you
opened with your edits in it: a URDF, or a zip of the folder, package or zip it came from. An edited
xacro is added as a URDF next to it.
For development against the server, run the server on port 8081 and `npm run dev`
(port 5174); `/api` is proxied to it.

Other ways to open a robot: drop it on the page, or **Open URDF → Files or a zip…** /
**Robot package folder…**. It can be a URDF or xacro on its own, or a folder or zip with its meshes,
such as a ROS 1 or ROS 2 description package or a workspace's `src`. The files are listed above the
code: click another URDF or xacro there to open it. Xacros are expanded in the browser by
[xacro-parser](https://github.com/gkjohnson/xacro-parser), which does most of xacro but not all of it
(no `load_yaml` or include namespaces, for example); the result is a URDF to download. There are also
the examples in the same menu, `?urdf=https://…/robot.urdf`
and `?sample=dot_rover`.

## On the web (GitHub Pages)

Once Pages is on (**Settings → Pages**, source **GitHub Actions**), every push to `main` is tested, built and
published by `.github/workflows/pages.yml`. There's no editor
server there: URDFs are opened from the visitor's computer and saved by downloading. The website keeps
nothing, on a server or in the browser: reloading the page starts again from the example. That's what
`npm run build:website` makes (`HOSTED` in `src/app/storage.js`).

For a subdomain: add a DNS record `CNAME <subdomain> dot-robots.github.io` where the domain's DNS is, then set
the same name under **Settings → Pages → Custom domain** and turn on **Enforce HTTPS**.

## Controls

| Action | Mouse / key |
| --- | --- |
| Orbit | left-drag on the background (or anywhere in *Inspect only* mode, or Alt-drag) |
| Pan | right-drag |
| Zoom | scroll |
| Move a joint (*Manual control*) | left-drag a link or a joint marker |
| Step a joint (*Manual control*) | scroll over its joint marker or frame axes (2° a notch, Shift: 0.2°) |
| Jump to code | click a link, joint or frame |
| Edit every part in one list | **All parts** in the drop-down of the **Edit** tab |
| Jump to a value in the code | click its field or section in the **Edit** tab |
| Clear the editor outline | click empty space |
| Fit the robot in view | **Fit** button or `F` |
| Dark / light mode | moon button or `D` |
| Save URDF to disk | **Save** or `Ctrl+S` |
| Save under another name | **Save as…** or `Ctrl+Shift+S` |

## Layout

```
server/
  urdf_editor_server.py  serves dist/, the list of open URDFs, URDF/mesh access and saving
  dot-urdf-editor.service  systemd unit
src/
  main.js               starts the app: the shared objects, tabs, boot
  app/                  the app's shell
    backend.js            talks to the server (or keeps the list in the browser without it)
    keep.js               keeps the open robots, and what other browsers changed
    storage.js            what's kept in this browser (nothing on the website), and opened files
    settings.js           this browser's settings
    add-robots.js         opening URDFs: by path, files, folders, drag and drop, samples, ?path=, ?urdf=
    files.js, xacro.js, explorer.js  files, folders, zips and ROS packages from this computer
    menus.js, theme.js, view-settings.js, toast.js, tooltip.js, dom.js
  model/
    index.js              the editor, its status and footer, the joints tab, saving
    editor.js             CodeMirror setup: URDF completion, linting, cursor → part
    joints.js             joint sliders
    tree.js               the TF tree
    params.js             the Edit tab's form
    materials.js          the Materials tab
    masses.js, tools.js   the masses, measuring, aligning and section cards
    home.js               a new home position
    collisions.js         the collisions card
  styles/               theme.css (colours, light and dark), base.css, model.css
  scene/robots.js       the open URDFs: loading, saving, file watching
  samples/              bundled sample robots
vendor/3dview/engine.js  the 3D view and the URDF parser, built from 3dview
```

Everything in 3D, and the URDF parser, is [3dview](https://github.com/dot-robots/3dview)'s. To change
it, change it there, run `npm run build` in 3dview, then `cp ../3dview/dist-engine/engine.js
vendor/3dview/` here. The server started as a copy of the viewer's; a fix in one may be wanted in the
other.

Theme: Dot Robots palette (`#FFFFFF`, `#E6E6E6`, `#C73737`, `#000000`) and the Manjari font,
from `docs/assets/branding`.
