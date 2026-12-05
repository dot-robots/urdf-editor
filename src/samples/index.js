import helloRobot from './hello_robot.urdf?raw';
import dotArm from './dot_arm.urdf?raw';
import dotRover from './dot_rover.urdf?raw';

export const SAMPLES = [
  { id: 'dot_arm', title: 'Dot Arm', blurb: '5-axis arm with a mimic gripper', text: dotArm },
  { id: 'dot_rover', title: 'Dot Rover', blurb: 'Differential drive with pan/tilt camera', text: dotRover },
  { id: 'hello_robot', title: 'Hello Robot', blurb: 'A commented starter: 3 links, 2 joints', text: helloRobot },
];
