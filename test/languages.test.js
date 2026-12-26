import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EditorState } from '@codemirror/state';
import { ensureSyntaxTree } from '@codemirror/language';
import { languageOf } from '../src/model/languages.js';

/** The names of the colored pieces in a text, with what they are. */
function pieces(path, doc) {
  const state = EditorState.create({ doc, extensions: [languageOf(path, doc)] });
  const found = [];
  ensureSyntaxTree(state, doc.length, 5000)?.iterate({ enter: (n) => void (n.node.firstChild || found.push(`${n.name}:${doc.slice(n.from, n.to)}`)) });
  return found.join(' | ');
}

test('files of a ROS package get their language', () => {
  const some = {
    'config/arm.yaml': ['rate: 50 # Hz', /atom:rate/, /number:50/, /comment:# Hz/],
    'list.yaml': ['a: [1, -2.5]\nb: |\n  7\nc: v 3 d', /number:1 /, /number:-2\.5/, /^(?!.*number:[73])/],
    'arm.rviz': ['Panels: true', /atom:Panels/],
    'launch/a.launch.py': ['def f():\n  return "x"', /keyword:def/, /string:"x"/],
    'CMakeLists.txt': ['project(arm) # it', /comment:# it/],
    'src/a.cpp': ['int main() { return 0; }', /keyword:return/, /number:0/],
    'a.json': ['{"a": 1}', /number:1/],
    'p.mtl': ['# m\nKd 0.5 1e-3 0', /comment:# m/, /keyword:Kd/, /number:0\.5/, /number:1e-3/],
    'p.csv': ['a,1.5,"x, y"', /number:1\.5/, /string:"x, y"/],
    'README.md': ['# Arm\nuse `it`', /heading:# Arm/, /string:`it`/],
    'run': ['#!/bin/bash\necho hi # no', /comment:# no/],
    'a.launch': ['<launch><node pkg="a"/></launch>', /TagName:launch/],
  };
  for (const [path, [text, ...wanted]] of Object.entries(some)) for (const w of wanted) assert.match(pieces(path, text), w, path);
  assert.deepEqual(languageOf('LICENSE', 'MIT'), []);
});
