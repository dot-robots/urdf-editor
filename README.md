# urdf-editor
Dot Robots URDF editor: write and check a robot's URDF in the browser, with the robot in 3D
next to the code and its joints on sliders. Watching robots move from MQTT, with sensor
displays, is the [viewer](https://github.com/dot-robots/viewer), a separate tool.

## Two pages
The switch at the top, or `#viewer` and `#editor` in the address. They share what's open: the robot, its edits and its pose.
- **Viewer:** look at a robot and move it. A large 3D view, joints, the TF tree, measuring and sections, and
  **Performance** (in the **Check** tab). Nothing there changes the URDF.
- **Editor:** everything that does: the code and the other files, the Edit, TF tree and Materials tabs, **Align**, **Set as home**, saving and downloading.
  Click a part in the viewer, and the editor opens at its code.

## Features

**The editor**
- **Live editing:** the robot updates as you type, and errors and warnings are underlined.
  **Save** (or `Ctrl+S`) writes the file back to disk. **Save as…**
  (`Ctrl+Shift+S`) saves under another name and leaves the original, or the example, as it was;
  it never replaces a file. If the file changes on disk, the editor
  reloads it, or asks first when you have unsaved edits.
- **Editor ↔ model:** put the cursor on a line and the 3D view outlines what you are
  editing: a `<visual>`, `<collision>` (shown even when collisions are hidden), `<inertial>`
  (center-of-mass marker), `<link>`, `<joint>` (axis + limits drawn on top, and the part it
  moves), or a top-level `<material>` (every visual using it). Click anything in 3D to
  jump to its definition.
- **Several URDFs open:** **Robots**, over the code, lists them: click one to show it, `✕` closes it (the file
  stays on disk). The viewer has a drop-down at the top. The list is saved, so they open every time anyone opens the editor.
- **Full-color 3D view** of any URDF: box / cylinder / sphere / capsule primitives and
  STL, Collada (`.dae`), OBJ, glTF, PLY and 3MF meshes, with URDF materials, textures and the meshes' own colors.

**Joints**
- A slider and number box for every joint (mimic joints follow), or
  **drag the robot with the mouse**. Grabbing a link moves the nearest movable joint above it.
  Scrolling over a joint marker (or its frame axes) steps that joint instead of zooming.
- **Position & limit markers** (off at first: **Joints** under the 3D view, and **Limits** under **More**): arcs for revolute joints, rings for continuous, tracks for
  prismatic. The hovered/dragged joint is drawn on top of the meshes. With **Part colors** on, each joint is half in the
  color of its parent link and half, where its axis points, in its child's. Its card in the **Joints** and **Edit** tabs is split the same way: parent top left, child bottom right.
- Point at a part in 3D and it's marked in the side panel's open tab, but not while you turn the view. Click it, and the panel and the code go to it. **Details card**, under **More**, shows more about it beside the pointer.
- **↺** beside a joint that isn't at 0 puts just that one back; **Home** does it for all of them.
- **Respect joint limits** checkbox. Out-of-range values turn red.
- **Safety controller:** soft limits are amber on the 3D marker and the slider, with the gains below it.
  **More → Safety limits** (under the 3D view) hides all of it. With **Resist past safety limits**, a slider sticks at the
  soft limit for a moment, then catches up with the pointer.

**Where things are:** the tools are at the top of the 3D view, one open at a time. What's shown is in the bar under it, the less
common ones under **More**. **Check** (a tab) finds what's wrong with the robot. **Look from**, under the corner axes, turns the
camera to a side; **Look at a face** turns it square to the face you click. **Settings** (`U`) has the units, the mouse controls
(as in FreeCAD, Onshape, Fusion 360 or SolidWorks) and perspective.
- **Units** (in **Settings**): shows everything in inches, millimeters, degrees, pounds and so on, in the code too. The code has the unit after each number; **Units** above it hides them, and then it's the file as it is.
  Any number box takes other units and sums, whatever is shown: `3/4 in + 2 mm`, `2 * (45 - 10)`, `60 rpm`, `pi/2 rad`. A number without a unit is in the one shown.
  **This is only what you see: saved and downloaded files are always standard URDF (m, rad, kg, N).**
  The code takes them too: type `3ft` or `90deg` and it becomes meters or radians when you press Enter or go on. There a number without a unit is in the URDF's own.
  Damping, gains, scales and multipliers aren't converted. **Show the original** over the code puts everything in the file's units, and back.
- **Connections:** a line from each frame to the frames attached to it, with an arrowhead pointing
  at the child.
  Click a line to go to the link it belongs to: the one that holds the next joint.
- **Part colors:** every part gets a temporary color of its own, and so does its `<link>` in the
  code, so you can scroll to a part by its color. The URDF isn't changed.

- **Check collisions:** says which parts overlap, makes them see-through and shows the volume they
  share in red, live as joints move. It checks the visual or the collision shapes. Parts joined
  together often overlap at the joint, so they're left out unless you ask for them. For the joint
  you moved, it offers the limit at which the two parts start to touch, with the other joints as they
  are, and writes it in the code when you click it.

**Edit** tab: a form for one part: its joint (type, parent, origin, axis, limits, effort, speed,
dynamics, safety controller, mimic) and its link (mass, inertia, shapes). It follows what you click in
3D, in the TF tree or in the code, and writes each change in the URDF.
The button right of each position and rotation puts a handle on it in the 3D view: drag an arrow or a ring, and one of its
numbers changes. **Snap to steps** goes by 15°, 45°, 90° or a step you type.

**Materials** tab: every material, its color, opacity, texture and the parts that use it, and the ones
that are used but not defined. A click on a material outlines the faces it's on in 3D, also for the colors in 3D files.
The **Material** tool goes the other way: click a face to see its material. Rename one in its **Name** box: every
part that uses it follows. That works for the materials in Collada, OBJ, glTF, GLB and 3MF files too. A part's material is chosen in the **Edit** tab. Materials with the same color can be combined into one:
you see which first, and can leave any of them out.

**Colors in the 3D files** are listed under the URDF's, for Collada, OBJ (its `.mtl`), glTF, GLB, STEP and 3MF. Changing one
changes the file. A color you set in the URDF goes over them, for the whole part. PLY's colors on every corner can't be changed,
and neither can those of a robot opened by its path. Combining the same colors in a file works for Collada, glTF and GLB.

**Opening one 3D file:** right-click its mesh in the 3D view, click it in the file list, or choose **Look at the 3D file** in the Edit tab.

**One part by itself:** right-click it and choose **Isolate**. The rest of the robot hides, or goes faint with the slider on the card, and
the side panel is only about that part's 3D file. Esc or **Show everything** brings the rest back.

**Ignore** beside a colliding pair lets those two parts overlap, wherever the joints are: for a shaft in a bearing, for example. It's for the
two whole parts, so they aren't checked against each other anywhere else either. **Ignored pairs** below brings them back. It counts for the limits too, and is
kept with the open robot, not in the URDF.

**Limits from collisions** (**Check** tab, editor page): finds how far joints can go before parts touch, with the visual or the collision
shapes, and writes that as their limits: for one joint, the ticked ones or all. Each joint is moved by itself, with the others where they are,
so two joints together can still make parts touch. You see them move while it looks. There's no margin in it. Parts that overlap at the start are left out, and listed. Limits only
get tighter, unless it may look past the ones there are. Soft limits are kept within the new ones.

**Visual and collision:** an open 3D file has a checkbox that shows the part's collision shape with it (or the visual one with a collision file), and
marks red where the visual shape is outside of it. For the whole robot it's **Visual outside of collision** in the **Check** tab.

**Simplifying a 3D file:** open one and choose **Simplify Mesh**. The 3D view shows it with fewer triangles. **Original** and **Simplified** switch
between the two, for as long as you like: turn it and look closely. The wires that go are red on the original. The slider goes from **Safest** to **Smallest**; at **Looks the same**, where it starts, the difference can hardly be found even up close. It
goes by the shape, the shading, the colors and the pictures, so flat areas lose the most triangles. Nothing changes until you choose **Use this**, and undo brings the
original back, also after a reload. Remove hidden faces first if it has them. It works for STL, Collada and OBJ.

**All 3D files at once:** the **Check** tab has **Remove Hidden Faces** and **Simplify Meshes**, for every STL, Collada and OBJ file the robot uses: do either
first, or only one. Each file has its own bar while it works, under one for all of them. The whole robot then shows the result, with how much
smaller the files are, how many triangles and points went, and a list of the files: untick what should stay, switch between **Original** and **After**,
and choose **Use these**. One undo brings them all back.
**Removed so far**, under the buttons, adds up everything done to the robot's files since you opened them, however often you run either.
Hidden means hidden inside its own part, not behind another one, as joints move. Looking for those takes a while without a graphics card.

**Removing hidden faces:** open a 3D file and choose **Remove Hidden Faces**. It looks at the part from 400 sides; what can't be
seen from any of them turns red (red wires with **Wires** on), and **Without them** shows how it looks once they're gone. **See through the rest** makes the part faint, so you can see the ones inside. Nothing changes until you choose **Delete**, and
undo brings it back. The panel then has the file size and the number of triangles beside the original's. The slider adds what can barely be seen, such as through a screw hole. It works for STL, Collada and OBJ.

**File names in the code:** in `<mesh filename="">` and `<texture filename="">` the robot's own files are suggested as you type, written the way
the URDF does it (`package://…` or relative). `Ctrl+Space` shows all of them.

**Colors in the code:** each `rgba="…"` has its color behind it. Put the cursor in one and click the button over it for a picker. Under it are
all materials with a color, of the URDF and the 3D files: search them and click one to copy its color. The opacity goes along with a URDF material's.

**Dark mode** comes on by itself at sunset and goes off at sunrise, also while the page is open. Pick light at night and it stays light until sunrise.
Pick dark by day and it stays dark. Sunset is worked out for the main city of the computer's time zone, so it can be up to an hour or so off where you are.
`dark at sunset: off` in `features.yaml` stops it.

**Hiding the panels:** the arrow at the top of the left panel hides it, and the one at the right end of the buttons over the 3D view hides the right panel.
Opening a 3D file, or a tool that needs a tab, brings the right one back.

**Finding a file:** type in **Search files** over the list: all words have to be in its path. Click a file's name in the code or in the **Edit** tab to
mark it in the list, with its folders opened.

**Other files:** click one in the list over the code. Pictures are shown there. Meshes you add later are listed there too. Text files can be edited, and a 3D file opens in the 3D view instead of the
robot: the side panel then has its origin, size, triangles, colors and the parts that use it, and **‹ Robot** or Esc goes back (also from **Look at the 3D file** in the Edit tab). The common kinds in a ROS package have colored code
(XML, YAML, Python, C++, CMake, JSON, shell, Markdown…). A CSV has a **Table** button. A URDF or xacro
opens as a robot; **text** beside a xacro edits the xacro itself. Changed files are kept with the robot and are in the download.

Over the 3D view:

- **Measure** (`M`): click two faces, edges, corners, round holes, shafts or frames for the distance,
  its X, Y and Z parts in the world's axes, and the angle. The second one can be a world axis or plane: click its button, or click it in the 3D view.
  It follows the joints as they move.
  **A click picks** says what: faces, edges, corners and holes; frames (all origins are shown, or choose one by its name); whole flat
  faces; one triangle of the mesh; or the exact spot. **Align** and **Look at a face** have it too.
- **Align:** click two faces, edges, holes or points (or one, and a world axis or plane) and choose how
  they line up: parallel, perpendicular, or flush / in line / on it. The joints move to get there, as
  little as they can and within their limits, and keep what was lined up before. **Set as home** then
  makes it the new 0. Only joints move: parts that are fixed to each other stay as they are.
  In **Align**, click a selection in the card to replace it with the next thing you click, × to unselect it, or click it again in 3D.
- **Lift onto the ground** (Edit tab): moves the part that's chosen there up, with what hangs from it, until nothing of it is under the ground.
  With the first part or **All parts** chosen that's the whole robot; the button says which. Apply it to the URDF, put it back,
  or close the card to leave it lifted on the screen only: you can go on editing, and the URDF doesn't get the lift.
- **Section:** cuts through the robot across X, Y or Z. Click a face to put the plane on it,
  at any angle, and drag the plane: it snaps to the parts' frames.
  Add as many cuts as you like: the card lists them, to switch on and off or delete. Closing the card leaves the robot cut, and the button stays
  black as long as anything is; double-click it, or press Esc, to switch all cuts off. **Show parts as solid** fills what's cut, as in a mechanical
  drawing, and **Color cut faces by part** tells the parts apart there.
- **World frame** (under **More**) shows the origin; **View axes** shows the world's directions in a corner, and can be dragged anywhere.

**Check** tab:

- **Shapes** shows, hides or fades each visual and collision shape by itself, also with the switches for the whole robot off. Right-click a part
  to hide it. It's only how the robot looks here: the URDF doesn't change.
- **Collisions** also marks in red on the joints' sliders where parts would collide, with the other joints as they are; point at
  it to see which.
- **Masses** colors parts by weight, and points out the ones without a mass or with one that doesn't fit their size (under 50 or
  over 12,000 kg/m³). Type a new mass in the list to change it.
- **Inertia** draws a box for each part that is as heavy and as hard to turn: it should be about as big as the part. It points out
  inertias that are missing, impossible or far off.
- **3D files** lists each file's triangles, size, memory and load time, and points out the ones that are slow. **Color by triangle
  density** colors the parts by how close together their triangles are: red is where a mesh is too detailed. **Faces + wires** draws the edges of
  the triangles on the parts, **Wires** only the edges and **Points** only the corners, each in the parts' colors or by triangle density.
  Both are for the whole robot, and in a 3D file's panel for just that file. Drag the two lines on the color bar
  to see only the colors between them; **The rest** leaves the others faint.
  **Resolution** makes the colors finer; the colors keep meaning the same number of triangles per cm².
- **Performance** shows the frame rate and what's behind it.

**Sliders:** move the pointer onto one and scroll to move it (Shift: fine). One that only passes under the
pointer while you scroll the page stays as it is. A continuous joint rolls over: hold it past the end and it
keeps turning, bring the pointer back and the thumb is under it again.

**Big robots:** when drawing is slow, detailed meshes are drawn simpler while something moves. **Detail while moving**, under **More** in the bar
below the 3D view, sets how simple, up to full detail; it shows you as you move it.
With **Auto** on it follows how quickly your computer draws. Once you move it yourself it stays there, and a mark shows what's recommended.

**Set as home** (Joints tab, or for one joint in the Edit tab): where the joints are now becomes 0. The
origins, limits, soft limits and mimic offsets change so that nothing else does.

**TF tree** tab: every link under the one it's attached to, with the joint between them. Point at one
to light it up in 3D and see it in the code (names in the other tabs do that too), click it to put the cursor there. Drag one onto another to attach it there,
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

### Turning features off

`features.yaml` has a line for every page, tab, tool, switch and row of the hover card, to turn off what someone doesn't need, such
as a student who only has to look at a simple URDF. It also sets how many decimals each kind of number is shown with. Change it and
reload the page. With the server it's `~/.config/dot_urdf_editor/features.yaml` (next to `--config`), made at the first start and
never changed by an update. Without it, and on the website, it's [`public/features.yaml`](public/features.yaml). For only a viewer:

```yaml
pages:
  editor: off
tabs:
  check: off
hover card:
  link:
    mass: off
    center of mass: off
    inertia: off
```

It keeps things simple, it isn't a lock: someone who knows how can still reach the rest.

### Without the server

`npm run dev` (or any static copy of `dist/`) still works on its own. The robots are kept in
the browser, and robots are opened from files instead of paths. **Download** gives back what you
opened with your edits in it: a URDF, or a zip of the folder, package or zip it came from, with the robot's name (`<robot name="…">`) as its file name.
The files in a zip keep their names. An edited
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

**3D files without a URDF** open too, to look at them or simplify them: drop them, or **Open URDF → 3D files on their own…**. **Download**
gives the 3D file back, or a zip of several. Dropped on a robot opened from this computer, or one that uses them, they're added to that robot instead.

## On the web (GitHub Pages)

Once Pages is on (**Settings → Pages**, source **GitHub Actions**), every push to `main` is tested, built and
published by `.github/workflows/pages.yml`. There's no editor
server there: URDFs are opened from the visitor's computer and saved by downloading. The website keeps
no robots, on a server or in the browser: reloading the page starts again from the example, and asks first if there are changes you didn't download. The browser only remembers
the mouse controls, the units, and dark or light mode. That's what
`npm run build:website` makes (`HOSTED` in `src/app/storage.js`).

Every other branch is published beside it, to try before it goes to `main`: branch `dev` is at `/dev`, a branch `new-arm` at `/new-arm`.
The button with the branch's name at the top goes from one to another. On `main` it's there after you came from another branch with it, or with
**Branch button** switched on under **More**. **What's different**, beside it, lists the features that branch has and `main` doesn't, and the other way
round. It compares each version's [`public/changes.md`](public/changes.md): add a line there with each new feature. They follow each push, and go away with the branch. A branch has to come from one with this workflow in it. One that doesn't build is
left out, with a warning in the workflow's run.

For a subdomain: add a DNS record `CNAME <subdomain> dot-robots.github.io` where the domain's DNS is, then set
the same name under **Settings → Pages → Custom domain** and turn on **Enforce HTTPS**.

## Controls

| Action | Mouse / key |
| --- | --- |
| Orbit | left-drag on the background (or anywhere with Alt) |
| Pan | right-drag |
| Zoom | scroll |
| Move a joint | left-drag a link or a joint marker |
| Step a joint | scroll over its joint marker or frame axes (2° a notch, Shift: 0.2°) |
| Jump to code | click a link, joint or frame |
| Edit every part in one list | **All parts** in the drop-down of the **Edit** tab |
| Jump to a value in the code | click its field or section in the **Edit** tab |
| Clear the editor outline | click empty space |
| Fit the robot in view | **Fit** button or `F` |
| All shortcuts | **Shortcuts** button or `H` |
| Dark / light mode | `D`, or the moon at the top |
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
    package-files.js      changing those files, and undoing that
    mesh-colors.js        the colors in a 3D file, and writing one back
    pages.js, help.js     the two pages, the Shortcuts window
    features.js           what's off in features.yaml (data-feature in index.html)
    csv.js                reading a CSV
    mesh-faces.js, mesh-faces-worker.js   a 3D file without some of its triangles, or with fewer that look the same
    ../model/simplify.js, hidden-faces.js, optimize.js   the panels for that: one file, or all of the robot's
    mesh-simplify.js, mesh-work.js   choosing those (with meshoptimizer), starting the worker
    menus.js, theme.js, sun.js, time-zones.js, view-settings.js, toast.js, tooltip.js, dom.js
  model/
    index.js              the editor, its status and footer, the joints tab, saving
    editor.js             CodeMirror setup: URDF completion, linting, cursor → part
    joints.js             joint sliders
    tree.js               the TF tree
    params.js             the Edit tab's form
    materials.js, mesh-colors.js, color-fields.js  the Materials tab: the URDF's colors, the 3D files'
    languages.js          the colors of the code in other files
    text-file.js, mesh-file.js    another file as text, a 3D file in the 3D view
    masses.js, tools.js   the masses, and the measuring, aligning and section cards
    home.js               a new home position
    collisions.js         collisions in the Check tab
  styles/               theme.css (colors, light and dark), base.css, model.css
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
