#!/usr/bin/env python3
"""
Publish where the robot is in the world to MQTT, so the viewer drives the robot around.

In the viewer: Robots tab -> your robot -> settings -> "Pose topic" =
hello_robot/pose (or whatever you pass as --topic).

    pip install paho-mqtt            # or: sudo apt install python3-paho-mqtt

    python3 pose_publisher.py                          # drive a figure eight
    python3 pose_publisher.py --path circle --size 1.5 --speed 0.4
    python3 pose_publisher.py --path square --link base

Each message says where one link of the robot is: --link (default: the URDF's root link,
whatever it's called). Plug in real odometry by replacing pose_at().
"""

import argparse
import json
import math
import sys
import threading
import time

import paho.mqtt.client as mqtt


def pose_at(t, path, size, speed):
    """Simulated robot pose at time t (seconds): x, y in metres, yaw in radians (facing where it drives)."""
    if path == "circle":
        r = size / 2
        a = speed / r * t
        return r * math.cos(a), r * math.sin(a), a + math.pi / 2

    if path == "eight":
        # Figure eight (lemniscate of Gerono), heading along the curve.
        a = size / 2
        th = speed / a * t
        x, y = a * math.sin(th), a * math.sin(th) * math.cos(th)
        dx, dy = math.cos(th), math.cos(2 * th)
        return x, y, math.atan2(dy, dx)

    if path == "square":
        # Drive a side, stop and turn 90 degrees on the spot, repeat.
        side, turn_rate = size, math.radians(90)  # turns at 90 deg/s
        drive_t, turn_t = side / speed, (math.pi / 2) / turn_rate
        leg_t = drive_t + turn_t
        leg, tl = divmod(t % (4 * leg_t), leg_t)
        leg = int(leg)
        corners = [(-side / 2, -side / 2), (side / 2, -side / 2), (side / 2, side / 2), (-side / 2, side / 2)]
        x0, y0 = corners[leg]
        yaw0 = leg * math.pi / 2
        if tl < drive_t:
            d = speed * tl
            return x0 + d * math.cos(yaw0), y0 + d * math.sin(yaw0), yaw0
        x1, y1 = corners[(leg + 1) % 4]
        return x1, y1, yaw0 + turn_rate * (tl - drive_t)

    raise ValueError(path)


def make_client(client_id):
    try:  # paho-mqtt 2.x
        return mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=client_id)
    except AttributeError:  # paho-mqtt 1.x
        return mqtt.Client(client_id=client_id)


def connect(args, client_id):
    client = make_client(client_id)
    if args.username:
        client.username_pw_set(args.username, args.password)
    connected = threading.Event()
    client.on_connect = lambda *a: connected.set()
    client.connect(args.host, args.port, keepalive=30)
    client.loop_start()
    if not connected.wait(5):
        sys.exit(f"Couldn't connect to the MQTT broker at {args.host}:{args.port}")
    print(f"Connected to {args.host}:{args.port}")
    return client


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--host", default="localhost", help="MQTT broker (default: localhost)")
    p.add_argument("--port", type=int, default=1883)
    p.add_argument("--username")
    p.add_argument("--password")
    p.add_argument("--topic", default="hello_robot/pose", help="pose topic (default: %(default)s)")
    p.add_argument("--link", default="", help="which robot link the pose is for (default: the root link)")
    p.add_argument("--frame", default="world", help="frame the pose is in (default: %(default)s)")
    p.add_argument("--path", choices=["eight", "circle", "square"], default="eight")
    p.add_argument("--size", type=float, default=1.2, help="size of the path in metres (default: %(default)s)")
    p.add_argument("--speed", type=float, default=0.25, help="driving speed in m/s (default: %(default)s)")
    p.add_argument("--rate", type=float, default=20.0, help="messages per second (default: %(default)s)")
    args = p.parse_args()

    client = connect(args, "pose-publisher")
    print(f"Driving a {args.path} on '{args.topic}' at {args.rate:g} Hz. Ctrl+C stops.")
    t0 = time.monotonic()
    try:
        while True:
            x, y, yaw = pose_at(time.monotonic() - t0, args.path, args.size, args.speed)
            msg = {"header": {"frame_id": args.frame}, "x": round(x, 4), "y": round(y, 4), "z": 0.0, "yaw": round(yaw, 4)}
            if args.link:
                msg["child_frame_id"] = args.link  # same meaning as in nav_msgs/Odometry
            client.publish(args.topic, json.dumps(msg))
            print(f"\r  x {x:+.2f} m  y {y:+.2f} m  yaw {math.degrees(yaw) % 360:5.1f} deg ", end="", flush=True)
            time.sleep(1.0 / args.rate)
    except KeyboardInterrupt:
        pass
    finally:
        print()
        client.loop_stop()
        client.disconnect()


if __name__ == "__main__":
    main()
