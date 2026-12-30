<!-- What this version can do, for the button beside the branch's name: it lists what isn't in main's copy of this file, and the other way round.
     One line for each feature, added in the same commit. Leave the old ones: lines are compared word for word. -->

## Pages and top bar
- Two pages: a Viewer to look at a robot, and an Editor to change it
- Units: choose what lengths, angles, masses and more are shown in, and how many decimals
- Branch button, to try other versions of this page, and this list of what's different
- features.yaml turns any page, tab, tool or switch off
- Dark mode switches on by itself at sunset
- The right panel can be hidden, like the left one
- Shortcuts button (H) with all keys and mouse actions

## Files
- 3D files open without a URDF, to simplify them and download them again
- Asks before a reload or closing the page would lose changes
- List of the open robots, each with a button to close it
- Meshes added later are listed with the robot's other files
- Search in the list of files, and a click on a file's name in the code or the Edit tab marks it there
- Text files can be edited, with colored code. CSV files can be shown as a table, and pictures open
- A 3D file opens in the 3D view, with its origin, size, triangles and colors
- Undo and redo for changes to 3D files
- Downloads and tabs take the robot's name from the URDF

## 3D files
- Simplify Meshes: fewer faces that look the same, for one file or the whole robot
- Remove Hidden Faces: takes out what can't be seen from outside, for one file or the whole robot
- Compare before and after while you move around, with what goes in red
- Bars for each file, and a running total of what was removed

## 3D view
- Several section cuts at once, solid parts, and cut faces colored by part
- Isolate one part, with the rest hidden or faint
- Faces with wires, only wires, or only points
- Color by triangle density
- Look from: the front, back, sides, top and bottom, or straight at a face
- Handles to move or turn an origin, with snapping
- Lift a part or the whole robot onto the ground
- Shadows can be switched off
- Detail while moving follows how quickly your computer draws, or is set by hand

## Edit and code
- Numbers can be typed with units and sums, such as 3ft or 2*0.15
- Units shown behind the numbers in the code
- File names are suggested in the code
- Colors in the code are shown in their color, with a picker that also lists the materials
- Edit all parts in one list
- Pointing at a part in 3D marks it in the side panel. A click goes to it, there and in the code

## Joints
- Home puts one joint, or all of them, back to 0
- With Part colors on, a joint has the colors of the two links it joins

## Materials
- Colors in 3D files can be changed, renamed and combined
- Pictures on materials are shown
- Click a face to see its material, or a material to outline its faces

## Check
- Ignore collisions between two parts, such as a shaft in its bearing
- Limits from collisions: sets joint limits where parts start to touch, for one joint, some or all
- Show, hide or fade each visual and collision shape
- Visual outside of collision: marks where a part sticks out of its collision shape
- Masses can be typed in the list
- 3D files: triangles, size and load time of each, with what makes it slow
- Performance: the frame rate and what's behind it
