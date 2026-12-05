# viewer
Dot Robots Robot Viewer: a browser-based URDF viewer and live editor in the spirit of RViz.
It shows several robots at once, moves them from MQTT, and draws sensor data
(lidar, point clouds, maps, camera images and more).

![dot robots](public/logo.png)

## Features

**Robots**
- **Full-colour 3D view** of any URDF: box / cylinder / sphere / capsule primitives and
  STL, Collada (`.dae`), OBJ and glTF meshes, with URDF materials, textures and Collada colours.
- **Several robots in one scene.** Add each robot by the **path of its URDF** on the robot
  computer. The list is saved, so the robots open every time anyone opens the viewer.
  The Robots tab has an eye toggle to show/hide each one, plus per-robot settings: name,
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
- **Position & limit markers:** arcs for revolute joints, rings for continuous, tracks for
  prismatic. The hovered/dragged joint is drawn on top of the meshes.
- **Respect joint limits** checkbox. Out-of-range values turn red.
- **Live joint states from MQTT:** while messages arrive, the robot follows them and manual
  control pauses. It comes back as soon as the stream stops, or click *Stop following*.

**Sensors & displays** (Displays tab): laser scan, point cloud, occupancy map, camera image,
frame trail, pose/odometry, path/polygon, markers, range, IMU, axes and value read-outs.
See [Displays](#displays).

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

Options: `--port 8080`, `--broker localhost:1883` (MQTT broker for the bridge),
`--config ~/.config/dot_viewer/config.json` (robots, displays, MQTT URL),
`--web-root dist`, `--host 127.0.0.1` (this machine only), `--read-only` (no saving).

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
| Base pose | robot settings | `geometry_msgs/Pose`, `PoseStamped`, `nav_msgs/Odometry`, `TransformStamped`, `{"x", "y", "yaw"}`, `{"xyz": [...], "rpy": [...]}`, `[x, y, yaw]` |
| Laser scan | display | `sensor_msgs/LaserScan` (`ranges` as an array, `null` for no return, or base64 float32) |
| Point cloud | display | `sensor_msgs/PointCloud2` (base64 `data`, `x/y/z` + optional `rgb`/`intensity`), `{"points": [[x,y,z], …], "colors": […]}`, or raw little-endian float32 xyz bytes |
| Map | display | `nav_msgs/OccupancyGrid` (`data` as an array or base64 int8) |
| Camera | display | raw JPEG/PNG bytes, `sensor_msgs/CompressedImage` (base64), raw `sensor_msgs/Image` (`rgb8`, `bgr8`, `rgba8`, `mono8`) |
| Path / polygon | display | `nav_msgs/Path`, `geometry_msgs/PolygonStamped`, `{"points": [[x,y,z], …]}` |
| Markers | display | `visualization_msgs/Marker` / `MarkerArray` (arrow, cube, sphere, cylinder, line strip/list, cube/sphere list, points, text, triangle list) |
| Range | display | `sensor_msgs/Range` |
| IMU | display | `sensor_msgs/Imu` |
| Value | display | any JSON; pick a field like `voltage` or `ranges[0]` |

**Frames:** nothing assumes ROS names like `base_link`; links can be called anything.
- Data is drawn in `header.frame_id`, or in the frame set on the display.
- The fixed frame names (default `world`, `map`, `odom`; change them under the Displays list)
  and an empty frame mean the world.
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

## Displays

| Display | Options |
| --- | --- |
| Laser scan | colour by flat / intensity / range, point size, decay time |
| Point cloud | colour by RGB / height / intensity / flat, point size, decay time |
| Map | map / costmap / raw colours, alpha, height |
| Camera image | width (shown as a card over the 3D view) |
| Frame trail | any frame, trail length in seconds, colour, width, fade. Shortcut: hover a link and press `T` |
| Pose / odometry | arrow or axes, size, how many past poses to keep |
| Path / polygon | colour, width, closed |
| Markers | frame override |
| Range | colour, alpha |
| IMU | axes size, absolute or frame-relative orientation, acceleration arrow |
| Axes | any frame, size |
| Value | field path, label, unit, decimals, history graph |

Each display shows its message rate or what's wrong (no topic, unknown frame, bad message…).

## Controls

| Action | Mouse / key |
| --- | --- |
| Orbit | left-drag on the background (or anywhere in *Inspect only* mode, or Alt-drag) |
| Pan | right-drag |
| Zoom | scroll |
| Move a joint (*Manual control*) | left-drag a link or a joint marker |
| Jump to code | click a link, joint or frame |
| Clear the editor outline | click empty space |
| Trail for the hovered link | `T` |
| Fit robots in view | **Fit** button or `F` |
| Dark / light mode | moon button or `D` |
| Save URDF to disk | **Save** or `Ctrl+S` |

## Layout

```
server/
  dot_viewer_server.py  serves dist/, scene config, URDF/mesh access, MQTT WebSocket bridge
  dot-viewer.service    systemd unit
src/
  main.js               app wiring: robots ↔ editor ↔ 3D view ↔ panels ↔ MQTT
  backend.js            talks to the server (or keeps the scene in the browser without it)
  urdf/parser.js        URDF → model + editor diagnostics (lenient: keeps rendering while you type)
  scene/robots.js       the robot list: loading, live MQTT joints/pose, saving, file watching
  scene/frames.js       frame names (world, robot/link) → transforms
  mqtt/hub.js           one shared MQTT connection, topic matching, message rates
  mqtt/messages.js      parsers for ROS-style JSON and binary payloads
  displays/             sensor displays (scan, cloud, map, image, trail, markers, …)
  viewer/viewer.js      renderer, camera, lights, grid, picking, joint dragging, editor outline
  viewer/robot.js       three.js scene graph for one robot: kinematics, mimic, opacity, highlight
  viewer/markers.js     frame triads, joint axes, position/limit markers
  viewer/meshes.js      mesh path resolution, loaders and cache
  ui/                   editor (CodeMirror), panels, forms, joint sliders, tooltip, file helpers
  samples/              bundled sample robots
```

Theme: Dot Robots palette (`#FFFFFF`, `#E6E6E6`, `#C73737`, `#000000`) and the Manjari font,
from `docs/assets/branding`.
