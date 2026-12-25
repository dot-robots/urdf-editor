import assert from 'node:assert/strict';
import { test } from 'node:test';
import { xml } from '@codemirror/lang-xml';
import { EditorState } from '@codemirror/state';
import { elementChanges } from '../src/model/editor.js';

const URDF = `<robot name="r">
  <link name="a"/>
  <link name="b">
    <visual/>
  </link>
  <joint name="j1" type="revolute">
    <parent link="a"/>
    <limit lower="-1" upper="1" effort="5"/>
  </joint>
  <joint name="j2" type="revolute">
    <limit lower="-2" upper="2"/>
  </joint>
</robot>
`;
const edit = (...edits) => {
  const state = EditorState.create({ doc: URDF, extensions: [xml()] });
  return state.update({ changes: edits.flatMap((e) => elementChanges(state, e)) }).state.doc.toString();
};
const joint = (name, ...tags) => [{ tag: 'joint', name }, ...tags.map((tag) => ({ tag }))];

test('an attribute changes on that joint only', () => {
  assert.equal(edit({ path: joint('j2', 'limit'), attrs: { upper: '3' } }), URDF.replace('upper="2"', 'upper="3"'));
});

test('attributes are added and taken out', () => {
  assert.equal(edit({ path: joint('j1', 'limit'), attrs: { effort: null, velocity: '4' } }), URDF.replace(' effort="5"', ' velocity="4"'));
});

test('an element is added where it belongs, and gets lines of its own', () => {
  assert.equal(edit({ path: joint('j2', 'dynamics'), attrs: { damping: '1' } }), URDF.replace('upper="2"/>\n', 'upper="2"/>\n    <dynamics damping="1"/>\n'));
  assert.equal(edit({ path: [{ tag: 'link', name: 'a' }, { tag: 'inertial' }], attrs: {}, children: ['<mass value="1"/>'] }),
    URDF.replace('<link name="a"/>', '<link name="a">\n    <inertial>\n      <mass value="1"/>\n    </inertial>\n  </link>'));
});

test('an element goes, with its line', () => {
  assert.equal(edit({ path: joint('j1', 'limit'), attrs: null }), URDF.replace('    <limit lower="-1" upper="1" effort="5"/>\n', ''));
});

test('what is not there is left alone', () => {
  assert.equal(edit({ path: joint('nope', 'limit'), attrs: { upper: '3' } }), URDF);
});
