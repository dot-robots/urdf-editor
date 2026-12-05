#!/usr/bin/env python3
"""
Publish the robot's head position to MQTT as the "spin" joint, so the viewer turns
the head to match.

In the viewer: Robots tab -> your robot -> settings -> "Joint states topic" =
hello_robot/joint_states (or whatever you pass as --topic).

    pip install paho-mqtt            # or: sudo apt install python3-paho-mqtt

    python3 head_publisher.py                    # head looks around on its own
    python3 head_publisher.py --manual           # type an angle in degrees + Enter
    python3 head_publisher.py --host dot.local --joint spin --topic hello_robot/joint_states

Plug in your real head sensor by replacing simulated_head_position().
"""

import argparse
import json
import math
import sys
import threading
import time

import paho.mqtt.client as mqtt

HEAD_MIN_DEG = -90.0  # the spin joint's limits in the URDF (-1.57 .. 1.57 rad)
HEAD_MAX_DEG = 90.0


def head_to_spin(head_deg):
    """Map a head position in degrees (0 = straight ahead, + = left) to the spin joint in radians."""
    return math.radians(max(HEAD_MIN_DEG, min(HEAD_MAX_DEG, head_deg)))


def simulated_head_position(t):
    """Head that glances left and right, holding each look for a moment. Degrees."""
    phase = (t / 6.0) % 1.0  # one look-around every 6 seconds
    targets = [0, 70, 70, -60, -60, 0]
    i = int(phase * (len(targets) - 1))
    f = phase * (len(targets) - 1) - i
    ease = f * f * (3 - 2 * f)  # smooth start/stop
    return targets[i] + (targets[i + 1] - targets[i]) * ease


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
    p.add_argument("--topic", default="hello_robot/joint_states", help="joint states topic (default: %(default)s)")
    p.add_argument("--joint", default="spin", help="URDF joint the head position drives (default: %(default)s)")
    p.add_argument("--rate", type=float, default=20.0, help="messages per second (default: %(default)s)")
    p.add_argument("--manual", action="store_true", help="type head angles in degrees instead of the simulation")
    args = p.parse_args()

    client = connect(args, "head-publisher")

    def publish(head_deg):
        # sensor_msgs/JointState as JSON: the viewer matches joints by name.
        msg = {"name": [args.joint], "position": [head_to_spin(head_deg)]}
        client.publish(args.topic, json.dumps(msg))

    try:
        if args.manual:
            print(f"Type a head angle in degrees ({HEAD_MIN_DEG:g} to {HEAD_MAX_DEG:g}), Enter to send. Ctrl+C quits.")
            head = 0.0
            publish(head)
            # Keep re-sending the last angle so the viewer shows it as live.
            stop = threading.Event()

            def repeat():
                while not stop.wait(1.0 / args.rate):
                    publish(head)

            threading.Thread(target=repeat, daemon=True).start()
            for line in sys.stdin:
                try:
                    head = float(line)
                    print(f"  head {head:+.1f} deg -> {args.joint} {head_to_spin(head):+.3f} rad")
                except ValueError:
                    print("  enter a number, e.g. 45 or -30")
            stop.set()
        else:
            print(f"Publishing the head position as joint '{args.joint}' on '{args.topic}' at {args.rate:g} Hz. Ctrl+C stops.")
            t0 = time.monotonic()
            while True:
                head = simulated_head_position(time.monotonic() - t0)
                publish(head)
                print(f"\r  head {head:+6.1f} deg -> {args.joint} {head_to_spin(head):+.3f} rad ", end="", flush=True)
                time.sleep(1.0 / args.rate)
    except KeyboardInterrupt:
        pass
    finally:
        print()
        client.loop_stop()
        client.disconnect()


if __name__ == "__main__":
    main()
