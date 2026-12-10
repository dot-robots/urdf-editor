# viewer
Dot Robots Robot Viewer: a browser-based URDF viewer and live editor in the spirit of RViz.
It shows several robots at once, moves them from MQTT, and draws sensor data
(lidar, point clouds, maps, camera images and more).

![dot robots](public/logo.png)

## Two workspaces

The switch in the top bar (or `M` / `L`, or `#model` / `#live` at the end of the address)
picks what the viewer is for right now:

- **Model** is for working on one robot's URDF. You get the editor, the joint sliders and
  view settings. Only the robot you're editing is shown, at the origin. MQTT is ignored, so
  nothing moves unless you move it.
- **Live** is the RViz side: every robot at its place in the world, moving with its MQTT
  joint states and pose, plus sensor displays, camera and value cards, and the MQTT
  connection. Nothing here edits the URDF.

Both use the same robot list, so saving a URDF in Model updates Live straight away. To jump
from Live to a robot's URDF, double-click the robot or use **Edit URDF** in its settings.
Each workspace keeps its own camera and open tab, and the address is bookmarkable:
keep one tab on `#model` and another on `#live`.

## Features

**Robots**
- **Full-colour 3D view** of any URDF: box / cylinder / sphere / capsule primitives and
  STL, Collada (`.dae`), OBJ and glTF meshes, with URDF materials, textures and Collada colours.
- **Several robots in one scene.** Add each robot by the **path of its URDF** on the robot
  computer. The list is saved, so the robots open every time anyone opens the viewer.
  The Robots tab has an eye toggle (or **Hide**, or `H` over the robot) to hide one without
  removing it, plus per-robot settings: name,
  position/rotation in the world, MQTT topics.
- **Live editor:** pick a robot in the editor's drop-down and edit its URDF. The robot
  updates as you type, and errors and warnings are underlined. **Save** (or `Ctrl+S`)
  writes the file back to disk. If the file changes on disk, the viewer reloads it, or asks
  first when you have unsaved edits.
- **Editor ↔ model:** put the cursor on a line and the 3D view outlines what you are
  editing: a `<visual>`, `<collision>` (shown even when collisions are hidden), `<inertial>`
  (centre-of-mass marker), `<link>`, `<joint>` (axis + limits drawn on top, and the part it
  moves), or a top-level `<material>` (every visual using it). Click anything in 3D to
  jump to its definition.

**Joints**
- **Manual control:** a slider and number box for every joint (mimic joints follow), or
  **drag the robot with the mouse**. Grabbing a link moves the nearest movable joint above it.
  Scrolling over a joint marker (or its frame axes) steps that joint instead of zooming.
- **Position & limit markers:** arcs for revolute joints, rings for continuous, tracks for
  prismatic. The hovered/dragged joint is drawn on top of the meshes.
- **Respect joint limits** checkbox. Out-of-range values turn red.
- **Live joint states from MQTT** (Live workspace): the robot follows them. In Model they
  are ignored, so the sliders always work and the pose you set stays put. A note says when
  a robot's joint states are arriving.

**Sensors & displays** (Displays tab): laser scan, point cloud, occupancy map, camera image,
frame trail, pose/odometry, path/polygon, markers, range, IMU, axes, value read-outs and
AprilTags (a camera on the ceiling places tagged robots in the world). See [Displays](#displays)
and [AprilTags](#apriltags-a-camera-on-the-ceiling).

**View**: mesh opacity; show/hide links, joints, frames, limits, collision shapes, names and
the grid; marker size; **dark mode** (moon button or `D`, following the system setting
until you choose).

## Running it on the robot (Raspberry Pi)

The viewer server is a single Python 3 file that only uses the standard library. It serves
the viewer, keeps the shared scene, reads URDFs/meshes by path, and bridges MQTT to the
browser.

```sh
# once, on any machine with Node 20+ (or on the Pi itself)
npm install
npm run build                          # -> dist/

# on the robot
python3 server/dot_viewer_server.py    # http://<robot>.local:8080
```

Options: `--port 8080`, `--broker localhost:1883` (MQTT broker for the bridge; `none`: no
bridge, browsers connect to `ws://<this host>:9001`), `--config ~/.config/dot_viewer/config.json`
(robots, displays, MQTT URL), `--web-root dist`, `--host 127.0.0.1` (this machine only),
`--read-only` (no saving).

On a Spotter, use `--broker none`. Spotter asks the teacher about each new device, and through
the bridge every browser would look like the Spotter itself; without it, browsers connect to
Spotter's own WebSocket port, so each one is asked about.

To start it at boot, use [`server/dot-viewer.service`](server/dot-viewer.service) (instructions
inside). To find meshes referenced with `package://`, the server looks in the URDF's own
package, its sibling packages, `ROS_PACKAGE_PATH` / `AMENT_PREFIX_PATH`, and any folders
listed in `"packagePaths"` in the config file. `.xacro` files are expanded when `xacro` is
installed (source your ROS setup before starting the server).

> There is no login. Only run the server on a network you trust. It only reads files that
> are URDFs (they must contain `<robot>`) and mesh/texture files in the packages they use,
> and it only writes URDFs that are already in the robot list.

### Without the server

`npm run dev` (or any static copy of `dist/`) still works on its own. The scene is kept in
the browser, robots are opened from files instead of paths, and MQTT connects straight to
your broker's WebSocket port (Mosquitto: `listener 9001` + `protocol websockets`).
For development against the server, run the server on port 8080 and `npm run dev`;
`/api` and `/mqtt` are proxied to it.

Other ways to open robots: **Add robot → URDF + mesh files…** / **Robot package folder…**
(or drop files on the page), **Samples**, `?urdf=https://…/robot.urdf` and `?sample=dot_rover`.

## MQTT

Click **MQTT** in the top bar. With the server, leave the URL empty: the browser connects to
`ws://<robot>:8080/mqtt` and the server forwards to the broker. Credentials stay in your
browser. Use **Scan** to list the topics on the broker. Topic fields autocomplete from that list.

All messages are JSON shaped like the ROS messages (what rosbridge / `mqtt_bridge` produce).
Simpler forms are accepted too:

| Use | Topic set in | Accepted payloads |
| --- | --- | --- |
| Joint states | robot settings | `{"name": ["j1", …], "position": [0.1, …]}` (sensor_msgs/JointState), `{"j1": 0.1, …}` |
| Pose | robot settings | `geometry_msgs/Pose`, `PoseStamped`, `nav_msgs/Odometry`, `TransformStamped`, `{"x", "y", "yaw"}`, `{"xyz": [...], "rpy": [...]}`, `[x, y, yaw]` |
| Laser scan | display | `sensor_msgs/LaserScan` (`ranges` as an array, `null` for no return, or base64 float32) |
| Point cloud | display | `sensor_msgs/PointCloud2` (base64 `data`, `x/y/z` + optional `rgb`/`intensity`), `{"points": [[x,y,z], …], "colors": […]}`, or raw little-endian float32 xyz bytes |
| Map | display | `nav_msgs/OccupancyGrid` (`data` as an array or base64 int8) |
| Camera | display | raw JPEG/PNG bytes, `sensor_msgs/CompressedImage` (base64), raw `sensor_msgs/Image` (`rgb8`, `bgr8`, `rgba8`, `mono8`) |
| Video stream | display | not MQTT: an MJPEG stream over HTTP. Spotter's settings topic (`ceiling_cam/config`) says where its video is, or give any MJPEG URL |
| Path / polygon | display | `nav_msgs/Path`, `geometry_msgs/PolygonStamped`, `{"points": [[x,y,z], …]}` |
| Markers | display | `visualization_msgs/Marker` / `MarkerArray` (arrow, cube, sphere, cylinder, line strip/list, cube/sphere list, points, text, triangle list) |
| Range | display | `sensor_msgs/Range` |
| IMU | display | `sensor_msgs/Imu` |
| Value | display | any JSON; pick a field like `voltage` or `ranges[0]` |
| AprilTags | display | from Spotter's `ceiling_camera.py`: `{"header": {"frame_id": "world"}, "camera": {"frame_id", "pose", "covariance"}, "tags": [{"id": 3, "size": 0.1, "pose": …, "covariance": [36 numbers], "error": {"xy", "z", "yaw"}}]}`. Poses in another frame the scene has (a robot's camera link, say) work too, and so does `apriltag_ros`'s `PoseWithCovariance`. |

**Frames:** nothing assumes ROS names like `base_link`; links can be called anything.
- Data is drawn in `header.frame_id`, or in the frame set on the display.
- The fixed frame names (default `world`, `map`, `odom`; change them under the Displays list)
  and an empty frame mean the world.
- With **Frames** on (View tab), Live draws axes at the world origin labelled with the fixed
  frame names. They're all the same place: the viewer has no transform between `map` and
  `odom`, so a pose in either is drawn relative to the world origin.
- A robot link is `robot_name/link_name` (e.g. `my_rover/chassis`), or just `link_name`. If
  several robots have a link with that name, the robot whose name or topics match the
  message's topic namespace wins (`my_rover/scan` → `my_rover`).

**Which link a pose moves:** a pose message says where one link of the robot is. By default
that's the message's `child_frame_id` (as in `nav_msgs/Odometry`), or else the URDF's root
link, whatever it's called. To pick a different link, use *Place the robot by link* in the
robot's settings. The same link is used for the static position.

Python example (paho-mqtt):

```python
import json, math, time, paho.mqtt.client as mqtt   # see examples/ for complete scripts
try:
    c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)  # paho-mqtt 2.x
except AttributeError:
    c = mqtt.Client()                                  # paho-mqtt 1.x
c.connect("localhost", 1883); c.loop_start()
t = 0
while True:
    c.publish("dot_arm/joint_states", json.dumps({"name": ["base_yaw"], "position": [math.sin(t)]}))
    c.publish("dot_rover/odom", json.dumps({"x": 0.5 * math.cos(t), "y": 0.5 * math.sin(t), "yaw": t + math.pi / 2}))
    t += 0.05; time.sleep(0.05)
```

### Examples

[`examples/`](examples/) has two small publishers (`pip install paho-mqtt`) for the
**Hello Robot** sample. Set its topics in the robot's settings:
- `head_publisher.py` publishes a head position as the `spin` joint on
  `hello_robot/joint_states`. Add `--manual` to type angles; `--joint` maps it to another joint.
- `pose_publisher.py` drives the robot in a figure eight, circle or square on `hello_robot/pose`.
  `--link` picks the link the pose is for; `--frame` sets the frame it's in.

Both take `--host` / `--port` / `--topic`. Replace the simulated values with your sensor or
odometry.

The ceiling camera's program (Spotter) is in [dot-robots/spotter](https://github.com/dot-robots/spotter): see [AprilTags](#apriltags-a-camera-on-the-ceiling).

## Displays

| Display | Options |
| --- | --- |
| Laser scan | colour by flat / intensity / range, point size, decay time |
| Point cloud | colour by RGB / height / intensity / flat, point size, decay time |
| Map | map / costmap / raw colours, alpha, height |
| Camera image | width (shown as a card over the 3D view) |
| Video stream | Spotter's topic or a URL, frame rate limit, width. Live, low-latency video in a card: decoded in a worker so a busy page doesn't slow it, reopened by itself when it stops, closed while hidden or in Model |
| Frame trail | any frame, trail length in seconds, colour, width, fade. Shortcut: hover a link and press `T` |
| Pose / odometry | arrow or axes, size, how many past poses to keep |
| Path / polygon | colour, width, closed |
| Markers | frame override |
| Range | colour, alpha |
| IMU | axes size, absolute or frame-relative orientation, acceleration arrow |
| Axes | any frame, size |
| Value | field path, label, unit, decimals, history graph |
| AprilTags | the Pi's settings (world tag and where it sits, tag size, camera lock, smoothing, flat tags, error model); camera name, tag images, error shapes (1σ/2σ/3σ), whether tags that aren't seen stay or disappear, names, fading; per tag: frame name, display name, size, robot it's on, image on/off, error shape on/off, stay or disappear |

Each display shows its message rate or what's wrong (no topic, unknown frame, bad message…).

## AprilTags: a camera on the ceiling

A Raspberry Pi with a camera on the ceiling, looking down, tells where tagged robots are. One
tag on the floor marks the world frame. The Pi does all the vision: it finds the tags, works out
where the camera is from the floor tag, and publishes every tag's pose in the world on MQTT. The
viewer only draws them, and moves each robot to where its tag is.

1. **Print tags** from the tag36h11 family ([images](https://github.com/AprilRobotics/apriltag-imgs/tree/master/tag36h11)).
   Measure the black square of each printout, in metres. Tape a big one (15–20 cm) to the
   floor where you want the world origin. Stick small ones flat on top of the robots.
2. **On the Pi**, install [Spotter](https://github.com/dot-robots/spotter):
   ```sh
   curl -fsSL https://raw.githubusercontent.com/dot-robots/spotter/main/install.sh | bash
   ```
   It sets up the camera program, an MQTT broker on the Pi (WebSockets on 9001 for the viewer),
   live video and a service that starts at boot, and prints the logins (`sudo spotter` shows them
   again). Point the viewer at the Pi's broker, `ws://spotter.local:9001`, logged in as
   `teacher` (to change Spotter's settings and calibrate) or `student`. Logged in as `teacher`,
   the viewer also asks you about new devices: the first time a robot or laptop logs in with the
   class password, a dialog (*A device wants to join Spotter*) offers **Let in** or **Turn away**,
   and **Devices…** in the MQTT menu lists the answers (Forget one to be asked again) and turns
   asking off. Options such as
   `--tag-size 0.10 --size 0=0.20` go in `/etc/default/spotter`. No camera yet? Spotter's
   `ceiling_camera.py --simulate` publishes a pretend ceiling camera, a floor tag, a robot
   driving a circle and a tag by a dock.
3. **In the viewer:** Live → Displays → **Add display → AprilTags**, topic `ceiling_cam/tags`.
   A **Video stream** display shows the camera's live video (it finds it through
   `ceiling_cam/config`; your MQTT password is its key). A **Camera image** display on
   `ceiling_cam/image` shows a picture a second, with the tags outlined.
4. **World:** the display shows the Pi's settings, and changes go straight to the Pi (which
   saves them in `~/.config/dot_viewer/ceiling_camera.json`). Set the world tag's ID and where it
   sits in the world. All zero puts the world origin at the tag's centre: x to the right of the
   printed tag, y toward its top, z up. Check **Tag size**, and give tags of another size theirs
   in the tag list.
5. **Calibrate the lens** (see below): about five minutes with a printed chessboard, and
   distances get several times more accurate.
6. Once the camera appears in the right place, tick **Lock the camera where it is**. The Pi
   keeps that pose, so tags are still placed when a robot drives over the floor tag.
7. **Put a tag on a robot:** in the tag's row pick the robot under **On robot** (or type the
   tag ID in the robot's settings, under *AprilTag on the robot*). Then, in the robot's
   settings, say which link the tag is on and where: its position on the link and its
   rotation. Tag axes are x to the right of the printed tag, y toward its top, z out of its
   face, so a tag lying face up on the robot with its top toward the robot's front is yaw
   −90°. The tag is drawn on the robot (in Model, and in Live until the camera sees it) so you
   can check. In Live the robot now goes wherever the camera sees its tag; when the tag is out
   of sight it stays where it was last seen. The badge on the robot says how the tag is doing.
8. **Frames:** every tag (and the camera) is a frame: `tag_3`, or whatever you rename it to in
   the display's list. Give it a display name for the 3D label. Frames work in other displays,
   so a **Frame trail** on `rover` draws where the rover has been. Tick **Tag image** to see
   each tag's pattern on its frame, so you can tell how the axes sit on the tag.
9. **Tags that aren't seen** stay where they were last seen (fading after a while), or
   disappear the moment a frame from the camera doesn't have them, until they're seen again.
   Pick the default in the display and override it per tag (**When it isn't seen**). A robot
   placed by a tag that disappears disappears with it; its badge says so.

**Calibrating the lens.** Until it's calibrated, the Pi guesses the lens from `--hfov` (66°, a
Camera Module 3), so distances may be off by a few percent and its barrel distortion isn't
corrected. In the AprilTags display, under the Pi's settings, the **Lens** line says which, and
**Calibrate the lens…** opens a guided calibration:
1. **Print a board.** Pick the paper and **Print a board…**: a chessboard sized to fit, with a
   100 mm line to check the print's scale. Print at 100 %, and glue it flat to something stiff.
   Any board works if you enter its inner corners (where four squares meet: 10 × 7 squares has
   9 × 6) and its square size.
2. **Start**, and hold the board up toward the camera. The dialog shows the camera's live
   picture with the board's corners drawn in, a dashed box where to put it next, and the parts of
   the picture covered so far in green. It asks for the middle, each corner and edge, the board
   tilted about 30° four ways, and close up. A view is taken by itself when you hold the board
   still somewhere it's still needed (**Take this view** takes one now; **Skip this step** if
   you can't reach). After the steps, any new still pose adds a view; 15 or more is good.
3. **Work out the lens.** The Pi fits the lens and shows how well: how far the corners are
   from the model (under 0.5 px is good), the focal length and how sure it is, the field of
   view, the optical centre and how much the distortion moves the picture's corners, compared
   with the lens it's using now, and tips if something's missing (more tilted views, the
   picture's edges). Views that fit much worse than the rest (the board moved or bent) can be
   dropped. The picture now has the lens corrected, with straight lines to compare against.
4. **Save and use.** The Pi saves it (`~/.config/dot_viewer/ceiling_camera_lens.json`, the old
   one kept as `.previous`) and uses it at once: tags are found in the corrected picture, the
   camera is measured again (a locked camera is locked again once it's settled), and the error
   estimates use the calibration's own uncertainty.

While it calibrates, the Pi doesn't look for tags (the AprilTags display says so); closing the
dialog cancels it. If the camera's hard to reach, calibrate it before mounting it, at the same
resolution. A Camera Module 3 focuses itself: fix its focus with `--focus` (in dioptres, 1 /
distance: `--focus 0.4` for a floor 2.5 m away) and calibrate at that focus, as focusing changes
the lens slightly. The Pi warns when the picture size or focus differs from the calibration's.
`--simulate`'s pretend camera has an imperfect lens too, and a pretend helper holds a board
under it, so the whole thing can be tried without a camera (it needs `opencv` and `numpy`).

**Error estimates.** The Pi works out how far off each tag (and the camera) may be and
publishes it with the pose: a covariance like ROS's `PoseWithCovariance`, plus 1σ summaries
(`xy`, `z`, `yaw`). The viewer draws, at 1σ, 2σ or 3σ:
- an **ellipsoid** where the tag's centre probably is, with its three axis circles. It's
  usually stretched along the line to the camera, as distance is the hardest part to see;
- a **fan** either side of the tag's heading (the way its top points).

Both are drawn over everything, so they show through the tag and the robot. Labels and the tag
list give the numbers ("2σ: xy ±12 · z ±30 mm · yaw ±0.8°"). Turn them on or off for all tags in
the display, or per tag (**Error estimate**).

The estimate adds up:
- how far the detector's corners stray (**Corner noise**, 0.3 px by default, or the detector's
  own fit when that's worse), carried through both the camera's pose (from the world tag) and
  the tag's own;
- the lens model (**Lens model error**: 3 % while the lens is guessed, the calibration's own
  uncertainty, 0.3–0.5 % typically, once it's calibrated), which stretches every distance from
  the world tag;
- how well the tag sizes were measured (**Tag size measured to**, 0.5 mm): a tag 1 % too big
  sits 1 % too close to the camera.

Checked against simulations, the corner-noise part matches the actual scatter to within
10–15 %. The rest are biases: they don't jitter, they're just how far off things may be.

**On MQTT** (prefix `ceiling_cam`, `--prefix` changes it):

| Topic | |
| --- | --- |
| `ceiling_cam/tags` | every frame: the camera and the tags seen, in the world frame |
| `ceiling_cam/tags/<id>` | each tag on its own: `{"header", "id", "pose", "x", "y", "yaw"}`, handy for a robot's own code (or a robot's *Pose topic*) |
| `ceiling_cam/config` | the Pi's settings (retained) |
| `ceiling_cam/config/set` | a JSON patch of settings, e.g. `{"world_tag": 4}` |
| `ceiling_cam/image` | a small JPEG with the tags outlined |
| `ceiling_cam/calibrate` | lens calibration commands: `{"cmd": "start", "cols": 9, "rows": 6, "square_mm": 25}`, then `capture`, `skip`, `undo`, `calibrate`, `drop_worst`, `back`, `save` or `cancel` |
| `ceiling_cam/calibration` | how the calibration is going (retained): the next instruction, the steps, views, coverage and the result |
| `ceiling_cam/calibration/image` | the calibration's preview picture |

Accuracy: the camera and the world tag don't move, so the Pi averages the world tag's corners
over frames (**Camera smoothing**) before working out where the camera is: far steadier than one
frame, and it can't flip between AprilTag's two tilt solutions. **Tags lie flat, face up** (on
by default) solves only each tag's position and heading, parallel to the floor, which removes
that ambiguity for the other tags too. Turn it off for tags on walls. With the lens guessed from
`--hfov`, expect a few centimetres (the error estimate says how many); a calibrated lens does
several times better (in the simulation, a tag 1 m from the world tag went from 11 mm off to
4 mm), and bigger tags help most with distance.

## Controls

| Action | Mouse / key |
| --- | --- |
| Orbit | left-drag on the background (or anywhere in *Inspect only* mode, or Alt-drag) |
| Pan | right-drag |
| Zoom | scroll |
| Model / Live workspace | header switch, `M` / `L` |
| Move a joint (Model, *Manual control*) | left-drag a link or a joint marker |
| Step a joint (Model, *Manual control*) | scroll over its joint marker or frame axes (2° a notch, Shift: 0.2°) |
| Jump to code (Model) | click a link, joint or frame |
| Clear the editor outline (Model) | click empty space |
| Select a robot (Live) | click it |
| Edit a robot's URDF (Live) | double-click it, or **Edit URDF** in its settings |
| Trail for the hovered link (Live) | `T` |
| Hide the hovered (or selected) robot (Live) | `H`, or the eye / **Hide** in the Robots tab |
| Fit robots in view | **Fit** button or `F` |
| Dark / light mode | moon button or `D` |
| Save URDF to disk | **Save** or `Ctrl+S` |

## Layout

The code is split the way the app is: what both workspaces share, then **Model** and **Live**.

```
server/
  dot_viewer_server.py  serves dist/, scene config, URDF/mesh access, MQTT WebSocket bridge
  dot-viewer.service    systemd unit
src/
  main.js               starts the app: the shared objects, the workspace switch, boot
  app/                  shared by both workspaces
    backend.js            talks to the server (or keeps the scene in the browser without it)
    settings.js           this browser's settings
    add-robots.js         adding robots: by path, files, folders, drag and drop, samples, ?urdf=
    menus.js, theme.js, view-settings.js, toast.js, tooltip.js, form.js, files.js, dom.js
  model/                the Model workspace
    index.js              the editor, its status and footer, the joints tab, saving
    editor.js             CodeMirror setup: URDF completion, linting, cursor → part
    joints.js             joint sliders
  live/                 the Live workspace
    index.js              MQTT connection, the Robots and Displays tabs, world frames
    panels.js             the robot and display lists
    devices.js            Spotter asking the teacher about new devices (dialog, Devices…)
    displays/             sensor displays (scan, cloud, map, image, value, trail, markers, …)
    apriltags/            the AprilTags display and the lens calibration dialog (for Spotter)
  styles/               theme.css (colours, light and dark), base.css, model.css, live.css, apriltags.css
  scene/robots.js       the robot list: loading, live MQTT joints/pose, saving, file watching
  scene/frames.js       frame names (world, robot/link) → transforms
  urdf/parser.js        URDF → model + editor diagnostics (lenient: keeps rendering while you type)
  viewer/               the 3D scene: renderer, camera, picking, robots, markers, meshes
  mqtt/                 one shared MQTT connection, and parsers for ROS-style JSON and binary payloads
  samples/              bundled sample robots
```

Theme: Dot Robots palette (`#FFFFFF`, `#E6E6E6`, `#C73737`, `#000000`) and the Manjari font,
from `docs/assets/branding`.
