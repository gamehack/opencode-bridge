import test from 'node:test';
import assert from 'node:assert/strict';
import { freeModel } from '../src/execution.ts';
test('model reference is parameterized but production default remains exact',()=>{
 assert.equal(freeModel({providerID:'opencode',modelID:'hy4-flash-free'}),true);
 assert.equal(freeModel({providerID:'bridge-ci',modelID:'hy4-flash-free'}),false);
 assert.equal(freeModel({providerID:'bridge-ci',modelID:'hy4-flash-free'},'bridge-ci/hy4-flash-free'),true);
 assert.equal(freeModel({providerID:'bridge-ci',modelID:'paid'},'bridge-ci/hy4-flash-free'),false);
});
